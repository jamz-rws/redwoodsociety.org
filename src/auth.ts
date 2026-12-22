// Signing in and out, and what people do to their own account.
import { TRPCError } from "@trpc/server";
import { and, eq, gt, isNotNull, lt, ne, or } from "drizzle-orm";
import { calendarTokens, links, roleChanges, rssTokens, sessions, users } from "../db/schema";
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

export async function userForSession(db: Pick<Db, "select">, code: string) {
  const [user] = await db
    .select(publicColumns)
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.codeHash, hashCode(code)), gt(sessions.expiresAt, new Date())));
  return user ?? null;
}

/**
 * Who is asking. Every change calls this inside the lock, so a request that was
 * already on its way does nothing once its session has ended.
 */
export async function requireUser(db: Pick<Db, "select">, code: string | null) {
  const user = code === null ? null : await userForSession(db, code);
  if (user === null) throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in first." });
  return user;
}

/** Links to the account, and links it made: whoever knew the old password may have those. */
const linksOf = (userId: number) => or(eq(links.userId, userId), eq(links.createdBy, userId));

type Visitor = { db: Db; throttle: Throttle; address: string };

/** Slows repeated tries from one address. Call `throttle.succeeded` if this one works. */
function takeTurn({ throttle, address }: Visitor, name: string): void {
  const wait = throttle.take(address, name);
  if (wait > 0) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `Too many attempts. Try again in ${wait} ${wait === 1 ? "second" : "seconds"}.`,
    });
  }
}

/** What `takeTurn` counts tries at an invite or reset link under. */
const LINK = "one-time link";

async function checkPassword(
  visitor: Visitor,
  username: string,
  password: string,
  hash: string
): Promise<boolean> {
  takeTurn(visitor, username);
  const ok = await verifyPassword(password, hash);
  if (ok) visitor.throttle.succeeded(visitor.address, username);
  return ok;
}

/** Checked when the username is unknown, so that takes as long as a wrong password. */
const decoyHash = hashPassword(newCode());

/** Returns the new session's code. */
export async function login(
  visitor: Visitor,
  { username, password }: { username: string; password: string }
): Promise<string> {
  const { db } = visitor;
  const mismatch = new TRPCError({
    code: "UNAUTHORIZED",
    message: "That username and password do not match.",
  });
  const [user] = await db.select().from(users).where(eq(users.username, username));
  const hash = user?.passwordHash ?? (await decoyHash);
  if (!(await checkPassword(visitor, username, password, hash)) || !user) throw mismatch;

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
  visitor: Visitor,
  input: { code: string; username: string; displayName: string; password: string }
): Promise<string> {
  const { db, throttle, address } = visitor;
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
  takeTurn(visitor, LINK);
  // Only after the link, so strangers can't ask which usernames exist.
  const taken = () => new TRPCError({ code: "CONFLICT", message: "That username is taken." });
  const sameName = db.select().from(users).where(eq(users.username, username));
  if ((await sameName).length > 0) throw taken();
  const passwordHash = await hashPassword(password);

  const session = await oneAtATime(db, async (tx) => {
    const [link] = await tx.delete(links).where(invite).returning();
    if (!link?.role) throw deadLink();
    const [user] = await tx
      .insert(users)
      .values({ username, displayName, role: link.role, passwordHash })
      .onConflictDoNothing()
      .returning();
    // Throwing also undoes the delete, so the link still works.
    if (!user) throw taken();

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
  throttle.succeeded(address, LINK);
  return session;
}

/** Sets a new password, signs the account out everywhere, and returns a new session's code. */
export async function acceptReset(
  visitor: Visitor,
  { code, password }: { code: string; password: string }
): Promise<string> {
  const { db, throttle, address } = visitor;
  const reset = and(eq(links.codeHash, hashCode(code)), gt(links.expiresAt, new Date()));
  const [owner] = await db
    .select(publicColumns)
    .from(links)
    .innerJoin(users, eq(users.id, links.userId))
    .where(reset);
  if (!owner) throw deadLink();
  const problem = passwordProblem(password, [owner.username, owner.displayName]);
  if (problem !== null) throw badRequest(problem);
  takeTurn(visitor, LINK);
  const passwordHash = await hashPassword(password);

  const session = await oneAtATime(db, async (tx) => {
    if ((await tx.delete(links).where(reset).returning()).length === 0) throw deadLink();
    await tx.update(users).set({ passwordHash }).where(eq(users.id, owner.id));
    await tx.delete(links).where(linksOf(owner.id));
    await tx.delete(sessions).where(eq(sessions.userId, owner.id));
    await tx.delete(calendarTokens).where(eq(calendarTokens.userId, owner.id));
    await tx.delete(rssTokens).where(eq(rssTokens.userId, owner.id));
    return startSession(tx, owner.id);
  });
  throttle.succeeded(address, LINK);
  return session;
}

export const setDisplayName = (db: Db, session: string, displayName: string): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const { id } = await requireUser(tx, session);
    await tx.update(users).set({ displayName }).where(eq(users.id, id));
  });

/** Keeps the session that made the change and ends the others. */
export async function changePassword(
  visitor: Visitor,
  session: string,
  { current, next }: { current: string; next: string }
): Promise<void> {
  const { db } = visitor;
  const user = await requireUser(db, session);
  const [stored] = await db.select().from(users).where(eq(users.id, user.id));
  if (!stored) throw badRequest("That account does not exist.");
  const problem = passwordProblem(next, [user.username, user.displayName]);
  if (problem !== null) throw badRequest(problem);
  if (!(await checkPassword(visitor, user.username, current, stored.passwordHash))) {
    throw badRequest("Your current password is not right.");
  }
  const passwordHash = await hashPassword(next);

  await oneAtATime(db, async (tx) => {
    await requireUser(tx, session);
    const changed = await tx
      .update(users)
      .set({ passwordHash })
      .where(and(eq(users.id, user.id), eq(users.passwordHash, stored.passwordHash)))
      .returning();
    if (changed.length === 0) throw badRequest("Your password was just changed. Sign in again.");
    await tx.delete(links).where(linksOf(user.id));
    await tx
      .delete(sessions)
      .where(and(eq(sessions.userId, user.id), ne(sessions.codeHash, hashCode(session))));
  });
}
