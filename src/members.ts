// What people do to other accounts. Every change looks up who is asking, by their
// session, inside the lock, so someone who was just demoted or signed out can't
// finish what they started.
import { TRPCError } from "@trpc/server";
import { asc, eq, isNull, lt, or } from "drizzle-orm";
import { calendarTokens, links, roleChanges, rssTokens, sessions, users } from "../db/schema";
import { areaForRole, can, type Action, type Resource, type Role } from "./access";
import { publicColumns, requireUser } from "./auth";
import { hashCode, inDays, newCode, oneAtATime, type Db, type Tx } from "./database";

type Links = { db: Db; origin: string };
type User = { id: number; username: string; role: Role };

const INVITE_DAYS = 7;
const RESET_DAYS = 1;

function authorize(actor: { id: number; role: Role }, action: Action, resource: Resource): void {
  if (!can(actor, action, resource)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Your account can't do that." });
  }
}

async function findUser(tx: Tx, id: number): Promise<User> {
  const [user] = await tx.select(publicColumns).from(users).where(eq(users.id, id));
  if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "That account does not exist." });
  return user;
}

async function keepOneAdmin(tx: Tx, leaving: User): Promise<void> {
  if (leaving.role !== "admin") return;
  const admins = await tx.select().from(users).where(eq(users.role, "admin"));
  if (admins.length < 2) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "This is the only admin. Make someone else an admin first.",
    });
  }
}

export async function listMembers(db: Db, actor: { id: number; role: Role }) {
  authorize(actor, "read", { type: "profiles" });
  return db.select(publicColumns).from(users).orderBy(asc(users.displayName), asc(users.id));
}

export const createInvite = ({ db, origin }: Links, session: string, role: Role) =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: areaForRole(role) });
    await tx.delete(links).where(lt(links.expiresAt, new Date()));
    const code = newCode();
    await tx.insert(links).values({
      codeHash: hashCode(code),
      role,
      createdBy: actor.id,
      expiresAt: inDays(INVITE_DAYS),
    });
    // After #, so the code never reaches a server log.
    return { url: `${origin}/invite/#${code}` };
  });

export const createReset = ({ db, origin }: Links, session: string, userId: number) =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "membership" });
    authorize(actor, "write", { type: areaForRole((await findUser(tx, userId)).role) });
    const code = newCode();
    await tx.insert(links).values({
      codeHash: hashCode(code),
      userId,
      createdBy: actor.id,
      expiresAt: inDays(RESET_DAYS),
    });
    return { url: `${origin}/reset/#${code}` };
  });

export const setRole = (db: Db, session: string, userId: number, role: Role) =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "membership" });
    const target = await findUser(tx, userId);
    authorize(actor, "write", { type: areaForRole(target.role) });
    authorize(actor, "write", { type: areaForRole(role) });
    if (target.role === role) return;
    await keepOneAdmin(tx, target);

    await tx.update(users).set({ role }).where(eq(users.id, userId));
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await tx.delete(calendarTokens).where(eq(calendarTokens.userId, userId));
    await tx.delete(rssTokens).where(eq(rssTokens.userId, userId));
    // Links to or from this account were allowed for its old role.
    await tx.delete(links).where(or(eq(links.userId, userId), eq(links.createdBy, userId)));
    await log(tx, actor, target, role);
  });

export const removeMember = (db: Db, session: string, userId: number) =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "admin" });
    const target = await findUser(tx, userId);
    await keepOneAdmin(tx, target);
    // Its sessions and links go with it.
    await tx.delete(users).where(eq(users.id, userId));
    await log(tx, actor, target, null);
  });

export const setTitle = (db: Db, session: string, userId: number, title: string) =>
  oneAtATime(db, async (tx) => {
    // No id: your own profile is yours to edit, but not your title.
    authorize(await requireUser(tx, session), "write", { type: "profiles" });
    await findUser(tx, userId);
    await tx.update(users).set({ title }).where(eq(users.id, userId));
  });

/** For a new server. Replaces any earlier first-admin link. */
export const createFirstAdminLink = ({ db, origin }: Links): Promise<string> =>
  oneAtATime(db, async (tx) => {
    const admins = await tx.select().from(users).where(eq(users.role, "admin"));
    if (admins.length > 0) {
      throw new Error("There is already an admin. Ask them for an invite from the members page.");
    }
    await tx.delete(links).where(isNull(links.createdBy));
    const code = newCode();
    await tx
      .insert(links)
      .values({ codeHash: hashCode(code), role: "admin", expiresAt: inDays(INVITE_DAYS) });
    return `${origin}/invite/#${code}`;
  });

async function log(tx: Tx, actor: User, target: User, newRole: Role | null): Promise<void> {
  await tx.insert(roleChanges).values({
    userId: target.id,
    username: target.username,
    oldRole: target.role,
    newRole,
    changedBy: actor.username,
  });
}
