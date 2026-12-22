import { eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate as applyMigrations } from "drizzle-orm/node-postgres/migrator";
import { createHash, randomBytes } from "node:crypto";
import { userInfo } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { announcements, feeds } from "../db/schema";
import { newShareCode } from "./share";

// Do what psql does for a URL with no host, postgresql:///redwood: use the local
// socket as the current Linux user. pg would try TCP to localhost.
pg.defaults.host = "/run/postgresql";
pg.defaults.user = userInfo().username;

export function connect(connectionString: string) {
  const pool = new pg.Pool({ connectionString });
  // An idle connection drops when Postgres restarts. The pool opens a new one.
  pool.on("error", (error) => console.error("database connection lost:", error.message));
  // One in the middle of a change fails that change. Unhandled, it would also end the process.
  pool.on("connect", (client) => client.on("error", () => {}));
  return drizzle({ client: pool });
}

export type Db = ReturnType<typeof connect>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The path is the same from src/ and from the bundle in build/server/src/. */
export async function migrate(db: Db): Promise<void> {
  await applyMigrations(db, {
    migrationsFolder: join(import.meta.dirname, "..", "db", "migrations"),
  });
  const missing = await db
    .select({ id: announcements.id })
    .from(announcements)
    .where(isNull(announcements.shareCode));
  for (const row of missing) {
    await db
      .update(announcements)
      .set({ shareCode: newShareCode() })
      .where(eq(announcements.id, row.id));
  }
  await db
    .insert(feeds)
    .values({ slug: "the-redwood-society", title: "The Redwood Society", description: "" })
    .onConflictDoNothing({ target: feeds.slug });
}

/**
 * Runs account changes one at a time, so checks like "is this the last admin?"
 * and "is this link unused?" still hold when the change is made.
 *
 * ponytail: one lock for everything. Lock single rows if sign-ins ever queue.
 */
export const oneAtATime = <T>(db: Db, work: (tx: Tx) => Promise<T>): Promise<T> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(1)`);
    return work(tx);
  });

/** A random code for a cookie or a link. Only its hash is stored. */
export const newCode = () => randomBytes(32).toString("base64url");
export const hashCode = (code: string) => createHash("sha256").update(code).digest("hex");
export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
