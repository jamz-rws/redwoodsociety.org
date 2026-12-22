// Signing in and out, and what people do to their own account.
import { TRPCError } from "@trpc/server";
import { and, eq, gt, isNotNull, lt, ne } from "drizzle-orm";
import { links, roleChanges, sessions, users } from "../db/schema";
import { hashCode, inDays, newCode, oneAtATime, type Db, type Tx } from "./database";
import { hashPassword, passwordProblem, verifyPassword } from "./password";
import type { Throttle } from "./throttle";

export const SESSION_DAYS = 30;

/** What the account's owner and other members may see. Never the password hash. */
export const publicColumns = {
  id: users.id,
  username: users.username,
  displayName: users.displayName,
  title: users.title,
  role: users.role,
};

const badRequest = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });
const deadLink = () =>
  new TRPCError({
    code: "NOT_FOUND",
    message: "This link has expired or was already used. Ask for a new one.",
  });

async function startSession(tx: Tx, userId: number): Promise<string> {
  const code = newCode();
  await tx.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  await tx
    .insert(sessions)
    .values({ codeHash: hashCode(code), userId, expiresAt: inDays(SESSION_DAYS) });
  return code;
}

export async function userForSession(db: Db, code: string) {
  const [user] = await db
    .select(publicColumns)
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.codeHash, hashCode(code)), gt(sessions.expiresAt, new Date())));
  return user ?? null;
}

/** Checks a password, slowing repeated failures from one address. */
async function checkPassword(
  throttle: Throttle,
  address: string,
  username: string,
  password: string,
  hash: string
): Promise<boolean> {
  const wait = throttle.take(address, username);
  if (wait > 0) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `Too many attempts. Try again in ${wait} ${wait === 1 ? "second" : "seconds"}.`,
    });
  }
  const ok = await verifyPassword(password, hash);
  if (ok) throttle.succeeded(address, username);
  return ok;
}

/** Checked when the username is unknown, so that takes as long as a wrong password. */
const decoyHash = hashPassword(newCode());

/** Returns the new session's code. */
export async function login(
  { db, throttle, address }: { db: Db; throttle: Throttle; address: string },
  { username, password }: { username: string; password: string }
): Promise<string> {
  const mismatch = new TRPCError({
    code: "UNAUTHORIZED",
    message: "That username and password do not match.",
  });
  const [user] = await db.select().from(users).where(eq(users.username, username));
  const hash = user?.passwordHash ?? (await decoyHash);
  if (!(await checkPassword(throttle, address, username, password, hash)) || !user) throw mismatch;

  return oneAtATime(db, async (tx) => {
    // The password may have been reset while it was being checked.
    const same = and(eq(users.id, user.id), eq(users.passwordHash, hash));
    if ((await tx.select().from(users).where(same)).length === 0) throw mismatch;
    return startSession(tx, user.id);
  });
}

export async function logout(db: Db, code: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.codeHash, hashCode(code)));
}

/** Creates the invited account and returns its session's code. */
export async function acceptInvite(
  db: Db,
  input: { code: string; username: string; displayName: string; password: string }
): Promise<string> {
  const { code, username, displayName, password } = input;
  const problem = passwordProblem(password, [username, displayName]);
  if (problem !== null) throw badRequest(problem);

  const invite = and(
    eq(links.codeHash, hashCode(code)),
    isNotNull(links.role),
    gt(links.expiresAt, new Date())
  );
  // Look before hashing, so junk codes cost nothing.
  if ((await db.select().from(links).where(invite)).length === 0) throw deadLink();
  const passwordHash = await hashPassword(password);

  return oneAtATime(db, async (tx) => {
    const [link] = await tx.delete(links).where(invite).returning();
    if (!link?.role) throw deadLink();
    const [user] = await tx
      .insert(users)
      .values({ username, displayName, role: link.role, passwordHash })
      .onConflictDoNothing()
      .returning();
    // Throwing also undoes the delete, so the link still works.
    if (!user) throw new TRPCError({ code: "CONFLICT", message: "That username is taken." });

    const [inviter] =
      link.createdBy === null
        ? []
        : await tx.select().from(users).where(eq(users.id, link.createdBy));
    await tx.insert(roleChanges).values({
      userId: user.id,
      username,
      newRole: user.role,
      changedBy: inviter?.username ?? null,
    });
    return startSession(tx, user.id);
  });
}

/** Sets a new password, signs the account out everywhere, and returns a new session's code. */
export async function acceptReset(
  db: Db,
  { code, password }: { code: string; password: string }
): Promise<string> {
  const reset = and(eq(links.codeHash, hashCode(code)), gt(links.expiresAt, new Date()));
  const [owner] = await db
    .select(publicColumns)
    .from(links)
    .innerJoin(users, eq(users.id, links.userId))
    .where(reset);
  if (!owner) throw deadLink();
  const problem = passwordProblem(password, [owner.username, owner.displayName]);
  if (problem !== null) throw badRequest(problem);
  const passwordHash = await hashPassword(password);

  return oneAtATime(db, async (tx) => {
    if ((await tx.delete(links).where(reset).returning()).length === 0) throw deadLink();
    await tx.update(users).set({ passwordHash }).where(eq(users.id, owner.id));
    await tx.delete(links).where(eq(links.userId, owner.id));
    await tx.delete(sessions).where(eq(sessions.userId, owner.id));
    return startSession(tx, owner.id);
  });
}

export async function setDisplayName(db: Db, userId: number, displayName: string): Promise<void> {
  await db.update(users).set({ displayName }).where(eq(users.id, userId));
}

/** Keeps the session that made the change and ends the others. */
export async function changePassword(
  { db, throttle, address }: { db: Db; throttle: Throttle; address: string },
  session: { userId: number; code: string },
  { current, next }: { current: string; next: string }
): Promise<void> {
  const [user] = await db.select().from(users).where(eq(users.id, session.userId));
  if (!user) throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in first." });
  const problem = passwordProblem(next, [user.username, user.displayName]);
  if (problem !== null) throw badRequest(problem);
  if (!(await checkPassword(throttle, address, user.username, current, user.passwordHash))) {
    throw badRequest("Your current password is not right.");
  }
  const passwordHash = await hashPassword(next);

  await oneAtATime(db, async (tx) => {
    const changed = await tx
      .update(users)
      .set({ passwordHash })
      .where(and(eq(users.id, user.id), eq(users.passwordHash, user.passwordHash)))
      .returning();
    if (changed.length === 0) throw badRequest("Your password was just changed. Sign in again.");
    await tx.delete(links).where(eq(links.userId, user.id));
    await tx
      .delete(sessions)
      .where(and(eq(sessions.userId, user.id), ne(sessions.codeHash, hashCode(session.code))));
  });
}
