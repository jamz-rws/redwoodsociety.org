import polyline from "@mapbox/polyline";
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { inspect } from "node:util";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import {
  announcements,
  feedEntries,
  links,
  meetupCheckins,
  meetupMatches,
  meetupPlaces,
  roleChanges,
  sessions,
  users,
} from "../db/schema";
import { roles, type Role } from "./access";
import { migrate, oneAtATime, type Tx } from "./database";
import { PAGE_SIZE } from "./feed";
import { importMeetupPlaces } from "./meetups";
import { createFirstAdminLink } from "./members";
import { hashPassword, verifyPassword } from "./password";
import { codeIn, ORIGIN, outcome, PASSWORD, startApp } from "./testing/app";
import type { RoutingEngine } from "./valhalla";

// The real functions, with their calls counted.
vi.mock("./password", { spy: true });

let app: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => void (app = await startApp()));
afterAll(() => app.stop());

const NEW_PASSWORD = "another long passphrase";
const DAY = 86_400_000;
let names = 0;
const newcomer = (code: string) => ({
  code,
  username: `newcomer${++names}`,
  displayName: "New Comer",
  password: NEW_PASSWORD,
});
const past = () => new Date(Date.now() - 1000);
const roleOf = async (id: number) =>
  (await app.db.select().from(users).where(eq(users.id, id)))[0]?.role;

/** Holds the account lock until `start` is waiting for it, makes `change`, then lets go. */
async function changedMidway(start: () => Promise<unknown>, change: (tx: Tx) => Promise<unknown>) {
  const { call } = await oneAtATime(app.db, async (tx) => {
    const state = { settled: false };
    const call = outcome(start()).finally(() => (state.settled = true));
    const waiting = sql`select from pg_locks where locktype = 'advisory' and not granted
      and database = (select oid from pg_database where datname = current_database())`;
    while (!state.settled && (await tx.execute(waiting)).rowCount === 0) await sleep(5);
    await change(tx);
    return { call };
  });
  return call;
}

describe("who may do what", () => {
  const manages: Record<Role, Role[]> = {
    associate: [],
    member: [],
    leadership: ["associate", "member"],
    admin: ["associate", "member", "leadership", "admin"],
  };
  const allowed = (ok: boolean) => (ok ? "OK" : "FORBIDDEN");

  it.each(roles)("%s", async (role) => {
    const { api, user } = await app.addSignedIn(role);
    // Keeps the "last admin" rule out of this test.
    await app.addUser("admin");

    expect(await outcome(api.members.query())).toBe(allowed(role !== "associate"));
    expect(await outcome(api.setDisplayName.mutate({ displayName: "Me" }))).toBe("OK");
    expect((await api.me.query())?.displayName).toBe("Me");
    expect(await outcome(api.setTitle.mutate({ userId: user.id, title: "Treasurer" }))).toBe(
      allowed(role === "leadership" || role === "admin")
    );
    expect((await api.me.query())?.title).toBe(
      role === "leadership" || role === "admin" ? "Treasurer" : ""
    );

    for (const target of roles) {
      const ok = manages[role].includes(target);
      expect(await outcome(api.invite.mutate({ role: target }))).toBe(allowed(ok));
      const { id } = await app.addUser(target);
      expect(await outcome(api.createReset.mutate({ userId: id }))).toBe(allowed(ok));
      expect(await outcome(api.setTitle.mutate({ userId: id, title: "Secretary" }))).toBe(
        allowed(role === "leadership" || role === "admin")
      );

      for (const next of roles) {
        const { id: userId } = await app.addUser(target);
        const may = ok && manages[role].includes(next);
        expect(await outcome(api.setRole.mutate({ userId, role: next }))).toBe(allowed(may));
        expect(await roleOf(userId)).toBe(may ? next : target);
      }

      expect(await outcome(api.removeMember.mutate({ userId: id }))).toBe(
        allowed(role === "admin")
      );
      expect(await roleOf(id)).toBe(role === "admin" ? undefined : target);
    }
  });

  it("asks a signed-out visitor to sign in", async () => {
    const { api } = app.browser();
    expect(await api.me.query()).toBeNull();
    const calls = [
      api.members.query(),
      api.invite.mutate({ role: "associate" }),
      api.createReset.mutate({ userId: 1 }),
      api.setRole.mutate({ userId: 1, role: "admin" }),
      api.setTitle.mutate({ userId: 1, title: "" }),
      api.removeMember.mutate({ userId: 1 }),
      api.setDisplayName.mutate({ displayName: "x" }),
      api.changePassword.mutate({ current: PASSWORD, next: NEW_PASSWORD }),
    ];
    expect(new Set(await Promise.all(calls.map(outcome)))).toEqual(new Set(["UNAUTHORIZED"]));
  });

  type SignedIn = Awaited<ReturnType<typeof app.addSignedIn>>;
  it.each<[string, (p: SignedIn, userId: number) => Promise<unknown>]>([
    ["invite", ({ api }) => api.invite.mutate({ role: "admin" })],
    ["createReset", ({ api }, userId) => api.createReset.mutate({ userId })],
    ["setRole", ({ api }, userId) => api.setRole.mutate({ userId, role: "admin" })],
    ["setTitle", ({ api }, userId) => api.setTitle.mutate({ userId, title: "x" })],
    ["removeMember", ({ api }, userId) => api.removeMember.mutate({ userId })],
    ["setDisplayName", ({ api }) => api.setDisplayName.mutate({ displayName: "x" })],
    [
      "changePassword",
      ({ api }) => api.changePassword.mutate({ current: PASSWORD, next: NEW_PASSWORD }),
    ],
  ])("refuses %s when the session ends before it finishes", async (_name, act) => {
    const admin = await app.addSignedIn("admin");
    const { id } = await app.addUser("member");
    const result = await changedMidway(
      () => act(admin, id),
      (tx) => tx.delete(sessions).where(eq(sessions.userId, admin.user.id))
    );
    expect(result).toBe("UNAUTHORIZED");
  });

  it("never sends a password hash", async () => {
    const { api } = await app.addSignedIn("admin");
    expect(JSON.stringify([await api.members.query(), await api.me.query()])).not.toMatch(/argon2/);
  });
});

describe("signing in", () => {
  it("sets a locked-down cookie and stores only a hash of it", async () => {
    const { jar, api } = await app.addSignedIn("member");
    expect(jar.setCookie).toMatch(/^__Host-session=[\w-]{43}; /);
    for (const attribute of ["Path=/", "HttpOnly", "Secure", "SameSite=Lax"]) {
      expect(jar.setCookie).toContain(attribute);
    }
    const code = jar.cookie.split("=")[1] ?? "";
    const stored = await app.db.select().from(sessions);
    expect(stored.some((s) => s.codeHash === code)).toBe(false);

    const { cookie } = jar;
    await api.logout.mutate();
    expect(jar.setCookie).toContain("Max-Age=0");
    jar.cookie = cookie;
    expect(await api.me.query()).toBeNull();
  });

  it("ignores case and spaces around the username", async () => {
    const { username } = await app.addUser("member");
    await app.signIn(` ${username.toUpperCase()} `);
  });

  it("answers a wrong password and an unknown username the same way", async () => {
    const { username } = await app.addUser("member");
    const attempt = (name: string) =>
      app
        .browser()
        .api.login.mutate({ username: name, password: "wrong" })
        .catch((e: { message: string; data: { code: string } }) => [e.message, e.data.code]);
    const wrong = await attempt(username);
    expect(wrong).toEqual(["That username and password do not match.", "UNAUTHORIZED"]);
    vi.mocked(verifyPassword).mockClear();
    expect(await attempt("nobody")).toEqual(wrong);
    // Hashing is the slow part. Skipping it would give the answer away by its speed.
    expect(verifyPassword).toHaveBeenCalledExactlyOnceWith(
      "wrong",
      expect.stringContaining("$argon2id$v=19$m=19456,t=2,p=1$")
    );
  });

  it("refuses the old password if a reset lands while it is being checked", async () => {
    const { id, username } = await app.addUser("member");
    const passwordHash = await hashPassword(NEW_PASSWORD);
    const result = await changedMidway(
      () => app.signIn(username),
      (tx) => tx.update(users).set({ passwordHash }).where(eq(users.id, id))
    );
    expect(result).toBe("UNAUTHORIZED");
  });

  it("counts failures by the address Caddy adds, not one the visitor makes up", async () => {
    const { username } = await app.addUser("member");
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        outcome(
          app
            .browser(`192.0.2.${i}, 198.51.100.7`)
            .api.login.mutate({ username, password: "wrong" })
        )
      )
    );
    expect(results).toContain("TOO_MANY_REQUESTS");
  });

  it("slows repeated failures, even sent at once, without locking the member out", async () => {
    const { username } = await app.addUser("member");
    const stranger = app.browser();
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        outcome(stranger.api.login.mutate({ username, password: "wrong" }))
      )
    );
    expect(results.filter((r) => r === "UNAUTHORIZED")).toHaveLength(5);
    expect(results.filter((r) => r === "TOO_MANY_REQUESTS")).toHaveLength(7);
    await app.signIn(username);
  });

  it("ends an expired session", async () => {
    const { api, user } = await app.addSignedIn("member");
    await app.db.update(sessions).set({ expiresAt: past() }).where(eq(sessions.userId, user.id));
    expect(await api.me.query()).toBeNull();
  });
});

describe("cross-origin requests", () => {
  const post = (headers: Record<string, string>) =>
    fetch(`${app.base}/logout`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
    });

  it("rejects a write from another site or with no origin", async () => {
    expect((await post({ origin: "https://evil.test" })).status).toBe(403);
    expect((await post({ origin: "null" })).status).toBe(403);
    expect((await post({})).status).toBe(403);
    expect((await post({ origin: ORIGIN })).status).toBe(200);
  });

  it("does not run a write sent as a GET", async () => {
    expect((await fetch(`${app.base}/logout`)).status).toBe(405);
  });
});

describe("invites", () => {
  it("creates an account with the invited role and signs it in, once", async () => {
    const { api, user: inviter } = await app.addSignedIn("leadership");
    const { url } = await api.invite.mutate({ role: "member" });
    expect(url).toMatch(/^https:\/\/redwood\.test\/invite\/#[\w-]{43}$/);
    const code = codeIn(url);
    const stored = await app.db.select().from(links).where(eq(links.createdBy, inviter.id));
    expect(stored).toHaveLength(1);
    expect(stored[0]?.codeHash).not.toBe(code);
    expect(Math.abs(Number(stored[0]?.expiresAt) - Date.now() - 7 * DAY)).toBeLessThan(60_000);

    const visitor = app.browser();
    const input = newcomer(code);
    await visitor.api.acceptInvite.mutate(input);
    expect(await visitor.api.me.query()).toMatchObject({
      username: input.username,
      role: "member",
    });
    expect(await outcome(visitor.api.acceptInvite.mutate(newcomer(code)))).toBe("NOT_FOUND");

    const log = await app.db
      .select()
      .from(roleChanges)
      .where(eq(roleChanges.username, input.username));
    expect(log).toMatchObject([{ oldRole: null, newRole: "member", changedBy: inviter.username }]);
  });

  it("works once when used many times at the same moment", async () => {
    const { api } = await app.addSignedIn("admin");
    const code = codeIn((await api.invite.mutate({ role: "associate" })).url);
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        outcome(app.browser().api.acceptInvite.mutate(newcomer(code)))
      )
    );
    expect(results.sort()).toEqual([...Array(5).fill("NOT_FOUND"), "OK"]);
  });

  it("survives a taken username and a weak password", async () => {
    const { api, user } = await app.addSignedIn("admin");
    const code = codeIn((await api.invite.mutate({ role: "associate" })).url);
    const accept = (change: object) =>
      outcome(app.browser().api.acceptInvite.mutate({ ...newcomer(code), ...change }));
    expect(await accept({ username: user.username.toUpperCase() })).toBe("CONFLICT");
    expect(await accept({ password: "too short" })).toBe("BAD_REQUEST");
    expect(await accept({ password: "passwordpassword" })).toBe("BAD_REQUEST");
    expect(await accept({ username: "no spaces" })).toBe("BAD_REQUEST");
    expect(await accept({})).toBe("OK");
  });

  it("slows repeated tries, and does not hash a password for a taken username", async () => {
    const { api, user } = await app.addSignedIn("admin");
    const code = codeIn((await api.invite.mutate({ role: "associate" })).url);
    const holder = app.browser();
    vi.mocked(hashPassword).mockClear();
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        outcome(holder.api.acceptInvite.mutate({ ...newcomer(code), username: user.username }))
      )
    );
    expect(results.filter((r) => r === "CONFLICT")).toHaveLength(5);
    expect(results.filter((r) => r === "TOO_MANY_REQUESTS")).toHaveLength(7);
    expect(hashPassword).not.toHaveBeenCalled();
    // The link still works, and one without a link can't ask about usernames.
    expect(await outcome(app.browser().api.acceptInvite.mutate(newcomer(code)))).toBe("OK");
    expect(
      await outcome(
        app.browser().api.acceptInvite.mutate({ ...newcomer(code), username: user.username })
      )
    ).toBe("NOT_FOUND");
  });

  it("expires, and dies with its maker's role", async () => {
    const admin = await app.addSignedIn("admin");
    const { api, user } = await app.addSignedIn("admin");
    const expired = codeIn((await api.invite.mutate({ role: "associate" })).url);
    await app.db.update(links).set({ expiresAt: past() }).where(eq(links.createdBy, user.id));
    expect(await outcome(app.browser().api.acceptInvite.mutate(newcomer(expired)))).toBe(
      "NOT_FOUND"
    );

    const orphan = codeIn((await api.invite.mutate({ role: "admin" })).url);
    await admin.api.setRole.mutate({ userId: user.id, role: "member" });
    expect(await outcome(app.browser().api.acceptInvite.mutate(newcomer(orphan)))).toBe(
      "NOT_FOUND"
    );
  });

  it("does not work as a reset, or the other way round", async () => {
    const { api } = await app.addSignedIn("admin");
    const { id } = await app.addUser("member");
    const invite = codeIn((await api.invite.mutate({ role: "associate" })).url);
    const reset = codeIn((await api.createReset.mutate({ userId: id })).url);
    const visitor = app.browser().api;
    expect(
      await outcome(visitor.acceptReset.mutate({ code: invite, password: NEW_PASSWORD }))
    ).toBe("NOT_FOUND");
    expect(await outcome(visitor.acceptInvite.mutate(newcomer(reset)))).toBe("NOT_FOUND");
  });
});

describe("password resets", () => {
  it("replaces the password once and ends every session", async () => {
    const { api } = await app.addSignedIn("leadership");
    const member = await app.addSignedIn("member");
    const { url } = await api.createReset.mutate({ userId: member.user.id });
    expect(url).toMatch(/^https:\/\/redwood\.test\/reset\/#/);
    const [stored] = await app.db.select().from(links).where(eq(links.userId, member.user.id));
    expect(Math.abs(Number(stored?.expiresAt) - Date.now() - DAY)).toBeLessThan(60_000);

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        outcome(app.browser().api.acceptReset.mutate({ code: codeIn(url), password: NEW_PASSWORD }))
      )
    );
    expect(results.sort()).toEqual(["NOT_FOUND", "NOT_FOUND", "NOT_FOUND", "OK"]);
    expect(await member.api.me.query()).toBeNull();
    expect(await outcome(app.signIn(member.user.username))).toBe("UNAUTHORIZED");
    await app.signIn(member.user.username, NEW_PASSWORD);
  });

  it("expires", async () => {
    const { api } = await app.addSignedIn("admin");
    const { id } = await app.addUser("member");
    const code = codeIn((await api.createReset.mutate({ userId: id })).url);
    await app.db.update(links).set({ expiresAt: past() }).where(eq(links.userId, id));
    expect(
      await outcome(app.browser().api.acceptReset.mutate({ code, password: NEW_PASSWORD }))
    ).toBe("NOT_FOUND");
  });

  it("slows repeated tries from one address", async () => {
    const { api } = await app.addSignedIn("admin");
    const { id } = await app.addUser("member");
    const code = codeIn((await api.createReset.mutate({ userId: id })).url);
    const holder = app.browser();
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        outcome(holder.api.acceptReset.mutate({ code, password: NEW_PASSWORD }))
      )
    );
    expect(results).toContain("OK");
    expect(results).toContain("TOO_MANY_REQUESTS");
  });

  it("dies when the account's role changes", async () => {
    const leader = await app.addSignedIn("leadership");
    const admin = await app.addSignedIn("admin");
    const { id } = await app.addUser("member");
    const code = codeIn((await leader.api.createReset.mutate({ userId: id })).url);
    await admin.api.setRole.mutate({ userId: id, role: "admin" });
    expect(
      await outcome(app.browser().api.acceptReset.mutate({ code, password: NEW_PASSWORD }))
    ).toBe("NOT_FOUND");
  });
});

describe("a new password", () => {
  it.each(["reset", "change"] as const)(
    "set by a %s cancels unused links to and from the account",
    async (how) => {
      const other = await app.addSignedIn("admin");
      const { api, user } = await app.addSignedIn("admin");
      const { id } = await app.addUser("admin");
      const resetFor = async (from: typeof api, userId: number) =>
        codeIn((await from.createReset.mutate({ userId })).url);
      const used = await resetFor(other.api, user.id);
      const spare = await resetFor(other.api, user.id);
      const resetMade = await resetFor(api, id);
      const inviteMade = codeIn((await api.invite.mutate({ role: "admin" })).url);

      if (how === "reset") {
        await app.browser().api.acceptReset.mutate({ code: used, password: NEW_PASSWORD });
      } else {
        await api.changePassword.mutate({ current: PASSWORD, next: NEW_PASSWORD });
      }
      const reset = (code: string) =>
        outcome(app.browser().api.acceptReset.mutate({ code, password: NEW_PASSWORD }));
      expect({
        spare: await reset(spare),
        resetMade: await reset(resetMade),
        inviteMade: await outcome(app.browser().api.acceptInvite.mutate(newcomer(inviteMade))),
      }).toEqual({ spare: "NOT_FOUND", resetMade: "NOT_FOUND", inviteMade: "NOT_FOUND" });
    }
  );
});

describe("changing your own password", () => {
  it("fails if the password was changed while the current one was being checked", async () => {
    const { api, user } = await app.addSignedIn("member");
    const passwordHash = await hashPassword(NEW_PASSWORD);
    const result = await changedMidway(
      () => api.changePassword.mutate({ current: PASSWORD, next: "yet another passphrase" }),
      (tx) => tx.update(users).set({ passwordHash }).where(eq(users.id, user.id))
    );
    expect(result).toBe("BAD_REQUEST");
    await app.signIn(user.username, NEW_PASSWORD);
  });

  it("needs the current one, keeps this session and ends the others", async () => {
    const here = await app.addSignedIn("associate");
    const there = await app.signIn(here.user.username);
    const change = (current: string, next: string) =>
      outcome(here.api.changePassword.mutate({ current, next }));
    expect(await change("wrong", NEW_PASSWORD)).toBe("BAD_REQUEST");
    expect(await change(PASSWORD, "short")).toBe("BAD_REQUEST");
    expect(await there.api.me.query()).not.toBeNull();
    expect(await change(PASSWORD, NEW_PASSWORD)).toBe("OK");
    expect(await here.api.me.query()).not.toBeNull();
    expect(await there.api.me.query()).toBeNull();
    await app.signIn(here.user.username, NEW_PASSWORD);
  });

  it("slows guesses at the current one", async () => {
    const { api } = await app.addSignedIn("member");
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        outcome(api.changePassword.mutate({ current: "wrong", next: NEW_PASSWORD }))
      )
    );
    expect(results).toContain("TOO_MANY_REQUESTS");
  });
});

describe("role changes", () => {
  it("are logged and end the person's sessions", async () => {
    const admin = await app.addSignedIn("admin");
    const { api, user } = await app.addSignedIn("associate");
    await admin.api.setRole.mutate({ userId: user.id, role: "associate" });
    expect(await api.me.query()).not.toBeNull();
    await admin.api.setRole.mutate({ userId: user.id, role: "leadership" });
    expect(await api.me.query()).toBeNull();
    await admin.api.removeMember.mutate({ userId: user.id });

    const log = await app.db
      .select()
      .from(roleChanges)
      .where(eq(roleChanges.userId, user.id))
      .orderBy(roleChanges.id);
    const by = { username: user.username, changedBy: admin.user.username };
    expect(log).toMatchObject([
      { ...by, oldRole: "associate", newRole: "leadership" },
      { ...by, oldRole: "leadership", newRole: null },
    ]);
  });
});

describe("the first and the last admin", () => {
  let fresh: typeof app;
  beforeAll(async () => void (fresh = await startApp()));
  afterAll(() => fresh.stop());

  it("starts from a link made on the server, refused once an admin exists", async () => {
    const make = () => createFirstAdminLink({ db: fresh.db, origin: ORIGIN });
    const old = codeIn(await make());
    const code = codeIn(await make());
    const { api } = fresh.browser();
    expect(await outcome(api.acceptInvite.mutate(newcomer(old)))).toBe("NOT_FOUND");
    await api.acceptInvite.mutate(newcomer(code));
    const me = await api.me.query();
    expect(me?.role).toBe("admin");
    await expect(make()).rejects.toThrow(/already/);

    const userId = me?.id ?? 0;
    expect(await outcome(api.setRole.mutate({ userId, role: "member" }))).toBe("CONFLICT");
    expect(await outcome(api.removeMember.mutate({ userId }))).toBe("CONFLICT");
  });

  it.each(["demote", "remove"] as const)("keeps one admin when two %s each other", async (how) => {
    for (let round = 0; round < 5; round++) {
      await fresh.db.delete(users);
      const [a, b] = [await fresh.addSignedIn("admin"), await fresh.addSignedIn("admin")];
      const act = (from: typeof a, to: typeof a) =>
        how === "demote"
          ? from.api.setRole.mutate({ userId: to.user.id, role: "member" })
          : from.api.removeMember.mutate({ userId: to.user.id });
      const results = await Promise.all([outcome(act(a, b)), outcome(act(b, a))]);
      expect(results.filter((r) => r === "OK")).toHaveLength(1);
      const admins = await fresh.db.select().from(users).where(eq(users.role, "admin"));
      expect(admins).toHaveLength(1);
    }
  });

  it("keeps one admin when both step down at once", async () => {
    await fresh.db.delete(users);
    const both = [await fresh.addSignedIn("admin"), await fresh.addSignedIn("admin")];
    const results = await Promise.all(
      both.map((p) => outcome(p.api.setRole.mutate({ userId: p.user.id, role: "member" })))
    );
    expect(results.sort()).toEqual(["CONFLICT", "OK"]);
  });
});

describe("when the database fails", () => {
  it("logs the error without what the visitor typed", async () => {
    const broken = await startApp();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await broken.db.execute(sql`alter table users rename to gone`);
      const call = broken.browser().api.login.mutate({ username: "typed-name", password: "x" });
      expect(await outcome(call)).toBe("INTERNAL_SERVER_ERROR");
      const logged = inspect(log.mock.calls, { depth: null });
      expect(logged).toMatch(/relation "users" does not exist/);
      expect(logged).not.toContain("typed-name");
    } finally {
      log.mockRestore();
      await broken.stop();
    }
  });

  it("survives losing a connection in the middle of a change", async () => {
    const crash = vi.fn();
    process.on("uncaughtException", crash);
    try {
      const change = oneAtATime(app.db, async (tx) => {
        const { rows } = await tx.execute(sql`select pg_backend_pid() as pid`);
        await app.db.execute(sql`select pg_terminate_backend(${rows[0]?.pid})`);
        await sleep(200);
      });
      await expect(change).rejects.toThrow();
      expect(crash).not.toHaveBeenCalled();
      expect(await outcome(app.browser().api.me.query())).toBe("OK");
      await app.addSignedIn("member");
    } finally {
      process.off("uncaughtException", crash);
    }
  });
});

describe("announcements", () => {
  const baseInput = {
    kind: "event" as "announcement" | "event",
    title: "Monthly dinner",
    body: "Meet at 6:30 PM. https://redwoodsociety.org",
    eventDate: "2026-12-22" as string | null,
    endDate: null as string | null,
    startTime: "18:30" as string | null,
    endTime: "21:00" as string | null,
    location: "Redwood Hall",
  };

  it("refuses unauthenticated callers", async () => {
    const anon = app.browser().api;
    expect(await outcome(anon.announcements.query())).toBe("UNAUTHORIZED");
    expect(await outcome(anon.createAnnouncement.mutate({ ...baseInput, pinned: false }))).toBe(
      "UNAUTHORIZED"
    );
  });

  it.each(roles)("enforces read and write permissions for %s", async (role) => {
    const writer = await app.addSignedIn("leadership");
    const created = await writer.api.createAnnouncement.mutate({
      ...baseInput,
      title: `Seed for ${role}`,
      pinned: false,
    });
    const { api } = await app.addSignedIn(role);
    const canWrite = role !== "associate";

    expect(await outcome(api.announcements.query())).toBe("OK");
    expect(await outcome(api.announcements.query({ includeArchived: true }))).toBe(
      canWrite ? "OK" : "FORBIDDEN"
    );
    expect(await outcome(api.createAnnouncement.mutate({ ...baseInput, pinned: false }))).toBe(
      canWrite ? "OK" : "FORBIDDEN"
    );
    expect(await outcome(api.updateAnnouncement.mutate({ id: created.id, ...baseInput }))).toBe(
      canWrite ? "OK" : "FORBIDDEN"
    );
    expect(await outcome(api.setAnnouncementPinned.mutate({ id: created.id, pinned: true }))).toBe(
      canWrite ? "OK" : "FORBIDDEN"
    );
    expect(
      await outcome(api.setAnnouncementArchived.mutate({ id: created.id, archived: true }))
    ).toBe(canWrite ? "OK" : "FORBIDDEN");
  });

  it("orders pinned first then newest, edits, archives, unarchives, and keeps author name", async () => {
    const fresh = await startApp();
    try {
      const admin = await fresh.addSignedIn("admin");
      const author = await fresh.addSignedIn("leadership");
      const reader = await fresh.addSignedIn("associate");

      const first = await author.api.createAnnouncement.mutate({
        ...baseInput,
        title: "First",
        pinned: true,
      });
      const second = await author.api.createAnnouncement.mutate({
        ...baseInput,
        title: "Second",
        kind: "announcement",
        eventDate: null,
        startTime: null,
        endTime: null,
        location: "",
        pinned: false,
      });
      const third = await author.api.createAnnouncement.mutate({
        ...baseInput,
        title: "Third",
        pinned: false,
      });

      expect((await reader.api.announcements.query()).map((a) => a.title)).toEqual([
        "First",
        "Third",
        "Second",
      ]);

      // Edit updates fields and updatedAt.
      const updated = await admin.api.updateAnnouncement.mutate({
        id: second.id,
        ...baseInput,
        title: "Second edited",
        body: "Updated details.",
        endDate: "2026-12-24",
      });
      expect(updated.title).toBe("Second edited");
      expect(updated.endDate).toBe("2026-12-24");
      expect(new Date(updated.updatedAt).getTime()).toBeGreaterThanOrEqual(
        new Date(second.createdAt).getTime()
      );

      // Archiving unpins and hides from default list.
      await admin.api.setAnnouncementArchived.mutate({ id: first.id, archived: true });
      expect((await reader.api.announcements.query()).map((a) => a.id)).toEqual([
        third.id,
        second.id,
      ]);
      const withArchived = await admin.api.announcements.query({ includeArchived: true });
      const archivedRow = withArchived.find((a) => a.id === first.id);
      expect(archivedRow?.archived).toBe(true);
      expect(archivedRow?.pinned).toBe(false);

      // Cannot pin while archived; unarchiving restores it as active and unpinned.
      expect(
        await outcome(admin.api.setAnnouncementPinned.mutate({ id: first.id, pinned: true }))
      ).toBe("BAD_REQUEST");
      await admin.api.setAnnouncementArchived.mutate({ id: first.id, archived: false });
      expect((await reader.api.announcements.query()).some((a) => a.id === first.id)).toBe(true);

      // Removing author preserves the announcement with its snapshot display name.
      await admin.api.removeMember.mutate({ userId: author.user.id });
      const afterRemoval = await reader.api.announcements.query();
      expect(afterRemoval.find((a) => a.id === first.id)?.authorName).toBe(author.user.displayName);
    } finally {
      await fresh.stop();
    }
  });

  it("keeps an announcement free of schedule and location details", async () => {
    const { api } = await app.addSignedIn("member");
    const plain = await api.createAnnouncement.mutate({
      ...baseInput,
      kind: "announcement",
      pinned: false,
    });
    expect(plain).toMatchObject({
      kind: "announcement",
      eventDate: null,
      endDate: null,
      startTime: null,
      endTime: null,
      location: "",
    });

    // An announcement needs no date, but an event does.
    const bare = { ...baseInput, eventDate: null, endDate: null, startTime: null, endTime: null };
    expect(await outcome(api.createAnnouncement.mutate({ ...bare, pinned: false }))).toBe(
      "BAD_REQUEST"
    );

    // Switching an event to an announcement clears its schedule.
    const event = await api.createAnnouncement.mutate({ ...baseInput, pinned: false });
    expect(event.kind).toBe("event");
    const converted = await api.updateAnnouncement.mutate({
      id: event.id,
      ...baseInput,
      kind: "announcement",
    });
    expect(converted).toMatchObject({ kind: "announcement", eventDate: null, location: "" });
  });

  it("validates event dates and times", async () => {
    const { api } = await app.addSignedIn("leadership");
    const badSchedules = [
      { eventDate: "2027-02-30", endDate: null, startTime: null, endTime: null },
      { eventDate: "2026-12-22", endDate: "2026-12-20", startTime: null, endTime: null },
      { eventDate: null, endDate: "2026-12-22", startTime: null, endTime: null },
      { eventDate: null, endDate: null, startTime: "10:00", endTime: null },
      { eventDate: "2026-12-22", endDate: null, startTime: null, endTime: "12:00" },
      { eventDate: "2026-12-22", endDate: null, startTime: "12:00", endTime: "11:00" },
      { eventDate: "2026-12-22", endDate: "2026-12-22", startTime: "12:00", endTime: "12:00" },
    ];
    for (const schedule of badSchedules) {
      expect(
        await outcome(api.createAnnouncement.mutate({ ...baseInput, ...schedule, pinned: false }))
      ).toBe("BAD_REQUEST");
    }

    // Multi-day with endTime <= startTime on the next day is allowed.
    expect(
      await outcome(
        api.createAnnouncement.mutate({
          ...baseInput,
          eventDate: "2026-12-22",
          endDate: "2026-12-23",
          startTime: "18:00",
          endTime: "10:00",
          pinned: false,
        })
      )
    ).toBe("OK");
  });
});

describe("calendar subscription feed", () => {
  const fetchFeed = (url: string, method = "GET") => {
    const serverBase = app.base.replace(/\/trpc$/, "");
    return fetch(`${serverBase}${new URL(url).pathname}`, { method });
  };

  it("refuses unauthenticated callers for token management", async () => {
    const anon = app.browser().api;
    expect(await outcome(anon.calendarSubscription.query())).toBe("UNAUTHORIZED");
    expect(await outcome(anon.rotateCalendarSubscription.mutate())).toBe("UNAUTHORIZED");
    expect(await outcome(anon.revokeCalendarSubscription.mutate())).toBe("UNAUTHORIZED");
  });

  it("serves active scheduled events over .ics and revokes on rotate, revoke, reset, role change, and removal", async () => {
    const fresh = await startApp();
    try {
      const serverBase = fresh.base.replace(/\/trpc$/, "");
      const get = (url: string, method = "GET") =>
        fetch(`${serverBase}${new URL(url).pathname}`, { method });

      const admin = await fresh.addSignedIn("admin");
      const member = await fresh.addSignedIn("member");

      await admin.api.createAnnouncement.mutate({
        kind: "event",
        title: "Scheduled meetup",
        body: "Bring boots.",
        eventDate: "2026-12-28",
        endDate: null,
        startTime: "18:00",
        endTime: "20:00",
        location: "Redwood Grove",
        pinned: false,
      });
      await admin.api.createAnnouncement.mutate({
        kind: "announcement",
        title: "Undated note",
        body: "No date.",
        eventDate: null,
        endDate: null,
        startTime: null,
        endTime: null,
        location: "",
        pinned: false,
      });
      const archived = await admin.api.createAnnouncement.mutate({
        kind: "event",
        title: "Cancelled hike",
        body: "Skip it.",
        eventDate: "2026-12-29",
        endDate: null,
        startTime: null,
        endTime: null,
        location: "",
        pinned: false,
      });
      await admin.api.setAnnouncementArchived.mutate({ id: archived.id, archived: true });

      expect(await member.api.calendarSubscription.query()).toEqual({
        active: false,
        createdAt: null,
      });

      const first = await member.api.rotateCalendarSubscription.mutate();
      expect(first.url).toMatch(/\/calendar\/[A-Za-z0-9_-]+\.ics$/);
      expect((await member.api.calendarSubscription.query()).active).toBe(true);

      const response = await get(first.url);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex");
      const ics = await response.text();
      expect(ics).toContain("BEGIN:VCALENDAR\r\n");
      expect(ics).toContain("SUMMARY:Scheduled meetup");
      expect(ics).not.toContain("Undated note");
      expect(ics).not.toContain("Cancelled hike");

      const head = await get(first.url, "HEAD");
      expect(head.status).toBe(200);
      expect(await head.text()).toBe("");

      // Rotation invalidates the previous token.
      const second = await member.api.rotateCalendarSubscription.mutate();
      expect((await get(first.url)).status).toBe(404);
      expect((await get(second.url)).status).toBe(200);

      // Role change revokes the token.
      await admin.api.setRole.mutate({ userId: member.user.id, role: "associate" });
      expect((await get(second.url)).status).toBe(404);

      // Password reset revokes the token.
      const reSigned = await fresh.signIn(member.user.username);
      const third = await reSigned.api.rotateCalendarSubscription.mutate();
      expect((await get(third.url)).status).toBe(200);
      const reset = await admin.api.createReset.mutate({ userId: member.user.id });
      await fresh.browser().api.acceptReset.mutate({
        code: codeIn(reset.url),
        password: NEW_PASSWORD,
      });
      expect((await get(third.url)).status).toBe(404);

      // Explicit revoke invalidates the token.
      const afterReset = await fresh.signIn(member.user.username, NEW_PASSWORD);
      const fourth = await afterReset.api.rotateCalendarSubscription.mutate();
      expect((await get(fourth.url)).status).toBe(200);
      await afterReset.api.revokeCalendarSubscription.mutate();
      expect((await get(fourth.url)).status).toBe(404);
      expect(await afterReset.api.calendarSubscription.query()).toEqual({
        active: false,
        createdAt: null,
      });

      // Removing the account cascades and invalidates the token.
      const fifth = await afterReset.api.rotateCalendarSubscription.mutate();
      expect((await get(fifth.url)).status).toBe(200);
      await admin.api.removeMember.mutate({ userId: member.user.id });
      expect((await get(fifth.url)).status).toBe(404);

      // Malformed token returns 404.
      expect((await fetchFeed(`${ORIGIN}/calendar/short.ics`)).status).toBe(404);
    } finally {
      await fresh.stop();
    }
  });
});

describe("announcement share previews", () => {
  it("exposes only the title to signed-out previewers, hides archived items, redirects signed-in users, and backfills null share codes", async () => {
    const fresh = await startApp();
    try {
      const serverBase = fresh.base.replace(/\/trpc$/, "");
      const admin = await fresh.addSignedIn("admin");
      const associate = await fresh.addSignedIn("associate");
      const member = await fresh.addSignedIn("member");

      const created = await admin.api.createAnnouncement.mutate({
        kind: "event",
        title: 'Winter <Gathering> & "Feast"',
        body: "Secret body details not for chat unfurlers.",
        eventDate: "2026-12-30",
        endDate: null,
        startTime: "19:00",
        endTime: "22:00",
        location: "Secret Cabin 123",
        pinned: false,
      });
      expect(created.shareCode).toMatch(/^[A-Za-z0-9_-]{22}$/);

      // Signed-out GET returns minimal OG HTML with title only.
      const preview = await fetch(`${serverBase}/a/${created.shareCode}`);
      expect(preview.status).toBe(200);
      expect(preview.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(preview.headers.get("cache-control")).toBe("no-store");
      expect(preview.headers.get("x-robots-tag")).toBe("noindex");
      const html = await preview.text();
      expect(html).toContain(
        'property="og:title" content="Winter &lt;Gathering&gt; &amp; &quot;Feast&quot;"'
      );
      expect(html).toContain(`property="og:image" content="${ORIGIN}/redwoodsociety.jpg"`);
      expect(html).toContain(`window.location.replace("/login/?next=%2Fa%2F${created.shareCode}")`);
      expect(html).not.toContain("Secret body details");
      expect(html).not.toContain("Secret Cabin 123");
      expect(html).not.toContain("2026-12-30");
      expect(html).not.toContain(admin.user.displayName);

      // Signed-out HEAD omits body.
      const head = await fetch(`${serverBase}/a/${created.shareCode}`, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(await head.text()).toBe("");

      // Signed-in member redirects straight to the announcement card.
      const memberRes = await fetch(`${serverBase}/a/${created.shareCode}`, {
        redirect: "manual",
        headers: { cookie: member.jar.cookie },
      });
      expect(memberRes.status).toBe(302);
      expect(memberRes.headers.get("location")).toBe(`/announcements/#announcement=${created.id}`);

      // Archived announcement returns generic 404 to signed-out users and associates, redirects writers with archived=1.
      await admin.api.setAnnouncementArchived.mutate({ id: created.id, archived: true });
      const anonArchived = await fetch(`${serverBase}/a/${created.shareCode}`);
      expect(anonArchived.status).toBe(404);
      expect(await anonArchived.text()).not.toContain("Winter");

      const associateArchived = await fetch(`${serverBase}/a/${created.shareCode}`, {
        redirect: "manual",
        headers: { cookie: associate.jar.cookie },
      });
      expect(associateArchived.status).toBe(404);

      const memberArchived = await fetch(`${serverBase}/a/${created.shareCode}`, {
        redirect: "manual",
        headers: { cookie: member.jar.cookie },
      });
      expect(memberArchived.status).toBe(302);
      expect(memberArchived.headers.get("location")).toBe(
        `/announcements/?archived=1#announcement=${created.id}`
      );

      const adminArchived = await fetch(`${serverBase}/a/${created.shareCode}`, {
        redirect: "manual",
        headers: { cookie: admin.jar.cookie },
      });
      expect(adminArchived.status).toBe(302);
      expect(adminArchived.headers.get("location")).toBe(
        `/announcements/?archived=1#announcement=${created.id}`
      );

      // Unknown or malformed share code returns generic 404.
      expect((await fetch(`${serverBase}/a/short`)).status).toBe(404);
      expect((await fetch(`${serverBase}/a/nonexistent_code_123456`)).status).toBe(404);

      // migrate() backfills rows with null share_code.
      await fresh.db
        .update(announcements)
        .set({ shareCode: null })
        .where(eq(announcements.id, created.id));
      await migrate(fresh.db);
      const [backfilled] = await fresh.db
        .select({ shareCode: announcements.shareCode })
        .from(announcements)
        .where(eq(announcements.id, created.id));
      expect(backfilled?.shareCode).toMatch(/^[A-Za-z0-9_-]{22}$/);
    } finally {
      await fresh.stop();
    }
  });
});

describe("RSS feed", () => {
  it("refuses unauthenticated callers", async () => {
    const anon = app.browser().api;
    expect(await outcome(anon.feedEntries.query())).toBe("UNAUTHORIZED");
    expect(
      await outcome(anon.createFeedEntry.mutate({ url: "https://example.com/1", title: "One" }))
    ).toBe("UNAUTHORIZED");
    expect(await outcome(anon.updateFeedEntry.mutate({ id: 1, title: "Updated" }))).toBe(
      "UNAUTHORIZED"
    );
    expect(await outcome(anon.deleteFeedEntry.mutate({ id: 1 }))).toBe("UNAUTHORIZED");
    expect(await outcome(anon.rssSubscription.query())).toBe("UNAUTHORIZED");
    expect(await outcome(anon.rotateRssSubscription.mutate())).toBe("UNAUTHORIZED");
    expect(await outcome(anon.revokeRssSubscription.mutate())).toBe("UNAUTHORIZED");
  });

  it("lets associates read and subscribe while members, leadership, and admins can edit and delete any entry", async () => {
    const fresh = await startApp();
    try {
      const associate = await fresh.addSignedIn("associate");
      const memberA = await fresh.addSignedIn("member");
      const memberB = await fresh.addSignedIn("member");
      const leadership = await fresh.addSignedIn("leadership");
      const admin = await fresh.addSignedIn("admin");

      const created = await memberA.api.createFeedEntry.mutate({
        url: "https://example.com/post?v=1&utm_source=test&si=abc",
        title: "First post",
        description: "About redwoods",
      });
      expect(created.url).toBe("https://example.com/post?v=1");
      expect(created.guid).toBe("https://example.com/post?v=1");
      expect(created.guidIsPermalink).toBe(true);

      // Associate can read and manage their own RSS subscription, not write entries.
      expect((await associate.api.feedEntries.query()).entries).toHaveLength(1);
      expect(
        await outcome(
          associate.api.createFeedEntry.mutate({ url: "https://example.com/x", title: "Nope" })
        )
      ).toBe("FORBIDDEN");
      expect(
        await outcome(associate.api.updateFeedEntry.mutate({ id: created.id, title: "Nope" }))
      ).toBe("FORBIDDEN");
      expect(await outcome(associate.api.deleteFeedEntry.mutate({ id: created.id }))).toBe(
        "FORBIDDEN"
      );
      expect(await outcome(associate.api.rotateRssSubscription.mutate())).toBe("OK");

      // Another full member can edit and preserve publishedAt when omitted.
      const originalDate = created.publishedAt;
      const editedByMemberB = await memberB.api.updateFeedEntry.mutate({
        id: created.id,
        url: "https://example.com/moved?fbclid=99",
        title: "Moved post",
        publishedAt: "",
      });
      expect(editedByMemberB.url).toBe("https://example.com/moved");
      expect(editedByMemberB.guid).toBe("https://example.com/moved");
      expect(editedByMemberB.publishedAt).toBe(originalDate);

      // Leadership can also edit; admin can delete.
      expect(
        (
          await leadership.api.updateFeedEntry.mutate({
            id: created.id,
            title: "Leadership title",
          })
        ).title
      ).toBe("Leadership title");
      await admin.api.deleteFeedEntry.mutate({ id: created.id });
      expect((await memberA.api.feedEntries.query()).totalEntries).toBe(0);
    } finally {
      await fresh.stop();
    }
  });

  it("validates URLs, enclosures, custom GUIDs, and duplicate GUIDs", async () => {
    const { api } = await app.addSignedIn("member");

    expect(
      await outcome(api.createFeedEntry.mutate({ url: "javascript:alert(1)", title: "Bad" }))
    ).toBe("BAD_REQUEST");
    expect(
      await outcome(
        api.createFeedEntry.mutate({
          url: "https://example.com/partial",
          title: "Partial",
          enclosureUrl: "https://example.com/a.mp3",
        })
      )
    ).toBe("BAD_REQUEST");

    const custom = await api.createFeedEntry.mutate({
      url: "https://example.com/custom-1",
      title: "Custom GUID entry",
      guid: "entry-custom-guid-1",
      enclosureUrl: "https://example.com/audio.mp3",
      enclosureType: "audio/mpeg",
      enclosureLength: 2048,
      categories: "podcast, ecology",
      author: "Ada",
    });
    expect(custom.guidIsPermalink).toBe(false);
    expect(custom.guid).toBe("entry-custom-guid-1");

    // Updating URL keeps a custom GUID unchanged.
    const movedCustom = await api.updateFeedEntry.mutate({
      id: custom.id,
      url: "https://example.com/custom-2",
    });
    expect(movedCustom.guid).toBe("entry-custom-guid-1");
    expect(movedCustom.guidIsPermalink).toBe(false);

    // Duplicate GUID returns CONFLICT.
    expect(
      await outcome(
        api.createFeedEntry.mutate({
          url: "https://example.com/another",
          title: "Dup",
          guid: "entry-custom-guid-1",
        })
      )
    ).toBe("CONFLICT");
  });

  it("searches, paginates, serves RSS 2.0 XML over token URLs, and revokes tokens properly", async () => {
    const fresh = await startApp();
    try {
      const serverBase = fresh.base.replace(/\/trpc$/, "");
      const get = (url: string, method = "GET") =>
        fetch(`${serverBase}${new URL(url).pathname}`, { method });

      const admin = await fresh.addSignedIn("admin");
      const associate = await fresh.addSignedIn("associate");

      const total = PAGE_SIZE + 2;
      for (let i = 1; i <= total; i++) {
        await admin.api.createFeedEntry.mutate({
          url: `https://example.com/item-${i}`,
          title: i === 1 ? "Special 100%_match" : `Feed item ${i}`,
          description: i === 2 ? "Contains searchterm" : "",
          publishedAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
        });
      }

      const page1 = await associate.api.feedEntries.query({ page: 1 });
      expect(page1.totalEntries).toBe(total);
      expect(page1.totalPages).toBe(2);
      expect(page1.entries).toHaveLength(PAGE_SIZE);
      expect(page1.entries[0]?.title).toBe(`Feed item ${total}`);

      const page2 = await associate.api.feedEntries.query({ page: 2 });
      expect(page2.entries).toHaveLength(2);
      expect(page2.entries[1]?.title).toBe("Special 100%_match");

      // Escaped LIKE wildcards match literally.
      const escaped = await associate.api.feedEntries.query({ query: "100%_" });
      expect(escaped.totalEntries).toBe(1);
      expect(escaped.entries[0]?.title).toBe("Special 100%_match");

      const descMatch = await associate.api.feedEntries.query({ query: "SEARCHTERM" });
      expect(descMatch.totalEntries).toBe(1);
      expect(descMatch.entries[0]?.title).toBe("Feed item 2");

      // RSS subscription lifecycle.
      expect(await associate.api.rssSubscription.query()).toEqual({
        active: false,
        createdAt: null,
      });
      const first = await associate.api.rotateRssSubscription.mutate();
      expect(first.url).toMatch(/\/rss\/[A-Za-z0-9_-]+\.xml$/);
      expect((await associate.api.rssSubscription.query()).active).toBe(true);

      const response = await get(first.url);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex");
      const xml = await response.text();
      expect(xml).toContain('<rss version="2.0"');
      expect(xml).toContain("<title>Feed item 27</title>");
      expect(xml).toContain("<title>Special 100%_match</title>");

      const head = await get(first.url, "HEAD");
      expect(head.status).toBe(200);
      expect(await head.text()).toBe("");

      // Rotation invalidates the old URL.
      const second = await associate.api.rotateRssSubscription.mutate();
      expect((await get(first.url)).status).toBe(404);
      expect((await get(second.url)).status).toBe(200);

      // Role change revokes token.
      await admin.api.setRole.mutate({ userId: associate.user.id, role: "member" });
      expect((await get(second.url)).status).toBe(404);

      // Password reset revokes token.
      const reSigned = await fresh.signIn(associate.user.username);
      const third = await reSigned.api.rotateRssSubscription.mutate();
      expect((await get(third.url)).status).toBe(200);
      const reset = await admin.api.createReset.mutate({ userId: associate.user.id });
      await fresh.browser().api.acceptReset.mutate({
        code: codeIn(reset.url),
        password: NEW_PASSWORD,
      });
      expect((await get(third.url)).status).toBe(404);

      // Explicit revoke invalidates token.
      const afterReset = await fresh.signIn(associate.user.username, NEW_PASSWORD);
      const fourth = await afterReset.api.rotateRssSubscription.mutate();
      expect((await get(fourth.url)).status).toBe(200);
      await afterReset.api.revokeRssSubscription.mutate();
      expect((await get(fourth.url)).status).toBe(404);

      // Removing account cascades and invalidates token.
      const fifth = await afterReset.api.rotateRssSubscription.mutate();
      expect((await get(fifth.url)).status).toBe(200);
      await admin.api.removeMember.mutate({ userId: associate.user.id });
      expect((await get(fifth.url)).status).toBe(404);

      // Malformed token returns 404.
      expect((await fetch(`${serverBase}/rss/short.xml`)).status).toBe(404);
    } finally {
      await fresh.stop();
    }
  });

  it("stores, filters, searches, and emits channel, platform, and paid fields", async () => {
    const fresh = await startApp();
    try {
      const serverBase = fresh.base.replace(/\/trpc$/, "");
      const member = await fresh.addSignedIn("member");

      const first = await member.api.createFeedEntry.mutate({
        url: "https://example.com/vid-1",
        title: "First Talk",
        channel: "Example Show",
        platform: "YouTube",
        paid: false,
      });
      const second = await member.api.createFeedEntry.mutate({
        url: "https://example.com/post-1",
        title: "Members Essay",
        channel: "Example Journal",
        platform: "Substack",
        paid: true,
      });

      expect(first).toMatchObject({
        title: "First Talk",
        channel: "Example Show",
        platform: "YouTube",
        paid: false,
      });
      expect(second).toMatchObject({
        title: "Members Essay",
        channel: "Example Journal",
        platform: "Substack",
        paid: true,
      });

      const all = await member.api.feedEntries.query();
      expect(all.platforms).toEqual(["Substack", "YouTube"]);

      const byPlatform = await member.api.feedEntries.query({ platform: "Substack" });
      expect(byPlatform.entries.map((entry) => entry.id)).toEqual([second.id]);

      const byChannel = await member.api.feedEntries.query({ query: "example show" });
      expect(byChannel.entries.map((entry) => entry.id)).toEqual([first.id]);

      const sub = await member.api.rotateRssSubscription.mutate();
      const xml = await (await fetch(`${serverBase}${new URL(sub.url).pathname}`)).text();
      expect(xml).toContain("<title>First Talk | Example Show | YouTube</title>");
      expect(xml).toContain("<title>Members Essay [Paid] | Example Journal | Substack</title>");

      const updated = await member.api.updateFeedEntry.mutate({
        id: first.id,
        channel: "Renamed Show",
        paid: true,
      });
      expect(updated.channel).toBe("Renamed Show");
      expect(updated.paid).toBe(true);
    } finally {
      await fresh.stop();
    }
  });

  it("backfills structured parts and paid flag in migration 0005 without re-splitting future rows", async () => {
    const adminUrl = inject("postgresUrl");
    const dbName = `mig_${randomUUID().replaceAll("-", "")}`;
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`create database ${dbName}`);
    await admin.end();

    const url = new URL(adminUrl);
    url.pathname = `/${dbName}`;
    const client = new pg.Client({ connectionString: url.href });
    await client.connect();
    try {
      const migrationsDir = join(import.meta.dirname, "..", "db", "migrations");
      const files = readdirSync(migrationsDir)
        .filter((file) => file.endsWith(".sql"))
        .sort();
      const runSqlFile = async (file: string) => {
        const sqlText = readFileSync(join(migrationsDir, file), "utf8");
        for (const stmt of sqlText.split("--> statement-breakpoint")) {
          if (stmt.trim()) await client.query(stmt);
        }
      };

      for (const file of files.filter((f) => f < "0005_")) {
        await runSqlFile(file);
      }

      const feedRes = await client.query<{ id: number }>(
        `insert into feeds (slug, title, description) values ('the-redwood-society', 'The Redwood Society', '') returning id`
      );
      const feedId = feedRes.rows[0]!.id;

      const fixtures = [
        ["g1", "Solo Talk"],
        ["g2", "Opinion Piece | Example Journal"],
        ["g3", "Video Title | YouTube"],
        ["g4", "Episode 1  | Example Show | YouTube"],
        ["g5", "Deep Dive [PAID CONTENT] | Example Show | Substack"],
        ["g6", "Debate | Series Name | Org Name | YouTube"],
        ["g7", "Member Note [Paid]"],
      ];
      for (const [guid, title] of fixtures) {
        await client.query(
          `insert into feed_entries (feed_id, guid, url, title) values ($1, $2, $3, $4)`,
          [feedId, guid, `https://example.com/${guid}`, title]
        );
      }

      await runSqlFile("0005_feed_entry_parts.sql");

      const migrated = await client.query<{
        guid: string;
        title: string;
        channel: string;
        platform: string;
        paid: boolean;
      }>(`select guid, title, channel, platform, paid from feed_entries order by guid`);

      expect(migrated.rows).toEqual([
        { guid: "g1", title: "Solo Talk", channel: "", platform: "", paid: false },
        {
          guid: "g2",
          title: "Opinion Piece",
          channel: "Example Journal",
          platform: "",
          paid: false,
        },
        { guid: "g3", title: "Video Title", channel: "", platform: "YouTube", paid: false },
        {
          guid: "g4",
          title: "Episode 1",
          channel: "Example Show",
          platform: "YouTube",
          paid: false,
        },
        {
          guid: "g5",
          title: "Deep Dive",
          channel: "Example Show",
          platform: "Substack",
          paid: true,
        },
        {
          guid: "g6",
          title: "Debate | Series Name",
          channel: "Org Name",
          platform: "YouTube",
          paid: false,
        },
        { guid: "g7", title: "Member Note", channel: "", platform: "", paid: true },
      ]);
    } finally {
      await client.end();
    }

    // Confirm repeated migrate() on an already-migrated DB never re-splits new titles containing " | ".
    const fresh = await startApp();
    try {
      const member = await fresh.addSignedIn("member");
      const kept = await member.api.createFeedEntry.mutate({
        url: "https://example.com/keep-pipes",
        title: "Keep | This | Title",
      });
      await migrate(fresh.db);
      const [row] = await fresh.db.select().from(feedEntries).where(eq(feedEntries.id, kept.id));
      expect(row).toMatchObject({
        title: "Keep | This | Title",
        channel: "",
        platform: "",
        paid: false,
      });
    } finally {
      await fresh.stop();
    }
  });
});

describe("meetups", () => {
  it("refuses unauthenticated callers and lets all four account roles create and confirm meetups", async () => {
    const guest = app.browser().api;
    expect(await outcome(guest.meetupState.query())).toBe("UNAUTHORIZED");
    expect(await outcome(guest.meetupPendingSummary.query())).toBe("UNAUTHORIZED");
    expect(
      await outcome(
        guest.nearbyMeetupPlaces.query({
          lat: 37.77,
          lon: -122.42,
          category: "all",
          radiusMiles: 10,
        })
      )
    ).toBe("UNAUTHORIZED");
    expect(
      await outcome(
        guest.joinMeetupPool.mutate({
          lat: 37.77,
          lon: -122.42,
          windowKind: "this_week",
          maxDriveMinutes: 75,
        })
      )
    ).toBe("UNAUTHORIZED");

    const rolesApp = await startApp({ routing: null });
    try {
      for (const role of ["associate", "member", "leadership", "admin"] as const) {
        const user = await rolesApp.addSignedIn(role);
        expect((await user.api.meetupState.query()).myCheckins).toEqual([]);
        expect(
          await user.api.nearbyMeetupPlaces.query({
            lat: 37.77,
            lon: -122.42,
            category: "all",
            radiusMiles: 10,
          })
        ).toBeInstanceOf(Array);
        const joined = await user.api.joinMeetupPool.mutate({
          lat: 37.77,
          lon: -122.42,
          windowKind: "this_week",
          maxDriveMinutes: 75,
        });
        expect(joined.matched).toBe(false);
        await user.api.leaveMeetupPool.mutate();
      }

      const assoc = await rolesApp.addSignedIn("associate");
      const member = await rolesApp.addSignedIn("member");
      await assoc.api.joinMeetupPool.mutate({
        lat: 37.77,
        lon: -122.42,
        areaLabel: "San Francisco",
        windowKind: "this_week",
        maxDriveMinutes: 75,
        customPlace: { name: "Civic Cafe", category: "cafe", lat: 37.78, lon: -122.41 },
      });
      const matched = await member.api.joinMeetupPool.mutate({
        lat: 37.8,
        lon: -122.27,
        areaLabel: "Oakland",
        windowKind: "this_week",
        maxDriveMinutes: 75,
      });
      expect(matched.matched).toBe(true);
      const match = (await assoc.api.meetupState.query()).activeMatches[0]!;
      const slot = match.slots[0]!;
      await member.api.toggleMeetupSlot.mutate({ matchId: match.id, slotId: slot.id, ok: true });
      await assoc.api.toggleMeetupSlot.mutate({ matchId: match.id, slotId: slot.id, ok: true });
      const promoted = await assoc.api.promoteMeetupSuggestion.mutate({
        matchId: match.id,
        suggestionId: match.suggestions[0]!.id,
      });
      expect(promoted.confirmed).toBe(true);
      expect(promoted.announcementId).not.toBeNull();
    } finally {
      await rolesApp.stop();
    }
  });

  it("matches two members with mocked Valhalla routing, isolates routes, and auto-posts to announcements", async () => {
    const shapeA = polyline.encode(
      [
        [37.77, -122.42],
        [38.25, -122.04],
      ],
      6
    );
    const shapeB = polyline.encode(
      [
        [38.58, -121.49],
        [38.25, -122.04],
      ],
      6
    );
    const directShape = polyline.encode(
      [
        [37.77, -122.42],
        [38.25, -122.04],
        [38.58, -121.49],
      ],
      6
    );
    const mockRouting: RoutingEngine = {
      route: async (from) => {
        if (Math.abs(from.lat - 37.77) < 0.05 && Math.abs(from.lon + 122.42) < 0.05) {
          return { durationMinutes: 46, distanceKm: 70, shape: shapeA || directShape };
        }
        return { durationMinutes: 44, distanceKm: 66, shape: shapeB };
      },
      matrix: async (sources, targets) => sources.map(() => targets.map((_, idx) => 40 + idx * 3)),
      isochrone: async () => null,
    };

    const routedApp = await startApp({ routing: mockRouting });
    try {
      const a = await routedApp.addSignedIn("member");
      const b = await routedApp.addSignedIn("member");

      // A joins near SF; exact decimals are rounded to 2 places before saving.
      const joinA = await a.api.joinMeetupPool.mutate({
        lat: 37.774929,
        lon: -122.419416,
        areaLabel: "San Francisco",
        note: "Coffee works!",
        windowKind: "this_week",
        maxDriveMinutes: 90,
      });
      expect(joinA.matched).toBe(false);
      const [checkinA] = await routedApp.db
        .select()
        .from(meetupCheckins)
        .where(eq(meetupCheckins.userId, a.user.id));
      expect(checkinA).toMatchObject({ lat: 37.77, lon: -122.42 });

      // B joins near Sacramento and immediately matches A.
      const joinB = await b.api.joinMeetupPool.mutate({
        lat: 38.5816,
        lon: -121.4944,
        areaLabel: "Sacramento",
        note: "Afternoon preferred",
        windowKind: "this_week",
        maxDriveMinutes: 90,
      });
      expect(joinB.matched).toBe(true);

      // Both check-ins are purged immediately upon matching.
      expect(await routedApp.db.select().from(meetupCheckins)).toHaveLength(0);

      const stateA = await a.api.meetupState.query();
      const stateB = await b.api.meetupState.query();
      expect(stateA.activeMatches).toHaveLength(1);
      expect(stateB.activeMatches).toHaveLength(1);
      const matchA = stateA.activeMatches[0]!;
      const matchB = stateB.activeMatches[0]!;
      expect(joinB.matchId).toBe(matchA.id);
      expect(matchA.routingMode).toBe("valhalla");
      expect(matchB.routingMode).toBe("valhalla");
      // Initially no venue is forced — both users pick from places near the common midpoint.
      expect(matchA.placeSelected).toBe(false);
      expect(matchA.midpointLabel.length).toBeGreaterThan(0);
      // Privacy check: each participant sees ONLY their own route polyline.
      expect(matchA.myRouteCoords[0]?.[1]).toBeCloseTo(37.77, 1);
      expect(matchB.myRouteCoords[0]?.[1]).toBeCloseTo(38.58, 1);
      expect(matchA.myRouteCoords).not.toEqual(matchB.myRouteCoords);

      const matchId = matchA.id;
      const slot = matchA.slots[0]!;

      // Test order (b): overlapping times alone stay pending until a venue is selected.
      const pickA = await a.api.toggleMeetupSlot.mutate({ matchId, slotId: slot.id, ok: true });
      expect(pickA).toEqual({ confirmed: false, announcementId: null });
      expect(await b.api.meetupPendingSummary.query()).toMatchObject([
        {
          matchId,
          partnerName: a.user.displayName,
          placeSelected: false,
          myPickedCount: 0,
          partnerPickedCount: 1,
        },
      ]);

      const pickB = await b.api.toggleMeetupSlot.mutate({ matchId, slotId: slot.id, ok: true });
      expect(pickB).toEqual({ confirmed: false, announcementId: null });

      // Suggesting a spot alone does NOT confirm even when times overlap; promoting it does.
      const suggestion = await a.api.suggestMeetupPlace.mutate({
        matchId,
        customPlace: {
          name: "Midpoint Cafe",
          category: "cafe",
          lat: 38.25,
          lon: -122.04,
        },
      });
      expect((await b.api.meetupState.query()).activeMatches[0]?.placeSelected).toBe(false);
      const confirm = await b.api.promoteMeetupSuggestion.mutate({
        matchId,
        suggestionId: suggestion.suggestionId,
      });
      expect(confirm.confirmed).toBe(true);
      expect(confirm.announcementId).not.toBeNull();

      // Routes are cleared upon confirmation and an announcement is created automatically.
      const [matchRow] = await routedApp.db
        .select()
        .from(meetupMatches)
        .where(eq(meetupMatches.id, matchId));
      expect(matchRow).toMatchObject({
        status: "confirmed",
        placeName: "Midpoint Cafe",
        routeShapeA: "",
        routeShapeB: "",
        announcementId: confirm.announcementId,
      });

      const [ann] = await routedApp.db
        .select()
        .from(announcements)
        .where(eq(announcements.id, confirm.announcementId!));
      expect(ann).toMatchObject({
        eventDate: slot.eventDate,
        startTime: slot.startTime,
        endTime: slot.endTime,
      });
      expect(ann?.shareCode).toBeTruthy();
      expect(await a.api.meetupPendingSummary.query()).toEqual([]);
    } finally {
      await routedApp.stop();
    }
  });

  it("falls back to straight-line estimates, filters stray OSM tags, and confirms on time overlap after picking a venue", async () => {
    const estApp = await startApp({ routing: null });
    try {
      const imported = await importMeetupPlaces(estApp.db, [
        {
          osmKey: "node:999999",
          name: "Test Park",
          category: "park",
          city: "Fairfield",
          lat: 38.25,
          lon: -122.04,
        },
        {
          osmKey: "node:stray",
          name: "Park Restroom",
          category: "toilets",
          city: "Fairfield",
          lat: 38.25,
          lon: -122.04,
        },
        {
          osmKey: "node:bad",
          name: "Outside CA",
          category: "park",
          lat: 47.6,
          lon: -122.3,
        },
      ]);
      expect(imported).toBe(2);
      const rows = await estApp.db
        .select()
        .from(meetupPlaces)
        .where(eq(meetupPlaces.osmKey, "node:999999"));
      expect(rows).toHaveLength(1);

      const a = await estApp.addSignedIn("member");
      const b = await estApp.addSignedIn("member");
      await a.api.joinMeetupPool.mutate({
        lat: 37.77,
        lon: -122.42,
        windowKind: "today",
        maxDriveMinutes: 90,
      });
      const res = await b.api.joinMeetupPool.mutate({
        lat: 38.58,
        lon: -121.49,
        windowKind: "this_week",
        maxDriveMinutes: 90,
      });
      expect(res.matched).toBe(true);
      const state = await a.api.meetupState.query();
      const activeMatch = state.activeMatches[0]!;
      expect(activeMatch.routingMode).toBe("estimated");
      expect(activeMatch.placeSelected).toBe(false);

      // Nearby venue search filters by category/query, excludes stray tags, and uses miles.

      await importMeetupPlaces(estApp.db, [
        {
          osmKey: "node:888888",
          name: "Midpoint Roasters",
          category: "cafe",
          city: "123 Texas St, Fairfield",
          lat: 38.251,
          lon: -122.039,
        },
      ]);
      const allNearby = await a.api.nearbyMeetupPlaces.query({
        lat: 38.25,
        lon: -122.04,
        category: "all",
        radiusMiles: 10,
      });
      expect(allNearby.map((p) => p.name)).not.toContain("Park Restroom");
      expect(allNearby.every((p) => typeof p.distanceMiles === "number")).toBe(true);

      const cafes = await a.api.nearbyMeetupPlaces.query({
        lat: 38.25,
        lon: -122.04,
        category: "cafe",
        query: "roasters",
        radiusMiles: 10,
      });
      expect(cafes).toHaveLength(1);
      expect(cafes[0]?.name).toBe("Midpoint Roasters");

      // Test order (a): suggest venue, promote it first, then overlap times to confirm.
      const sugRes = await a.api.suggestMeetupPlace.mutate({
        matchId: activeMatch.id,
        placeId: cafes[0]!.id,
      });
      expect((await b.api.meetupState.query()).activeMatches[0]?.placeSelected).toBe(false);
      const promoteRes = await b.api.promoteMeetupSuggestion.mutate({
        matchId: activeMatch.id,
        suggestionId: sugRes.suggestionId,
      });
      expect(promoteRes).toEqual({ confirmed: false, announcementId: null });
      expect((await b.api.meetupState.query()).activeMatches[0]).toMatchObject({
        placeSelected: true,
        placeName: "Midpoint Roasters",
      });

      const slot = activeMatch.slots[0]!;
      await a.api.toggleMeetupSlot.mutate({
        matchId: activeMatch.id,
        slotId: slot.id,
        ok: true,
      });
      const confirmed = await b.api.toggleMeetupSlot.mutate({
        matchId: activeMatch.id,
        slotId: slot.id,
        ok: true,
      });
      expect(confirmed.confirmed).toBe(true);
      expect(confirmed.announcementId).not.toBeNull();
    } finally {
      await estApp.stop();
    }
  });

  it("supports multiple concurrent matches, multiple check-ins, partner preference, and check-in caps", async () => {
    const multiApp = await startApp({ routing: null });
    try {
      const alice = await multiApp.addSignedIn("member");
      const bob = await multiApp.addSignedIn("member");
      const carol = await multiApp.addSignedIn("member");

      // Alice posts two check-ins; when Bob matches the SF check-in, Redding remains open.
      const sfJoin = await alice.api.joinMeetupPool.mutate({
        lat: 37.77,
        lon: -122.42,
        areaLabel: "San Francisco",
        windowKind: "today",
        maxDriveMinutes: 60,
      });
      expect(sfJoin).toEqual({ matched: false, matchId: null });
      const reddingJoin = await alice.api.joinMeetupPool.mutate({
        lat: 40.59,
        lon: -122.39,
        areaLabel: "Redding",
        windowKind: "this_weekend",
        maxDriveMinutes: 60,
      });
      expect(reddingJoin).toEqual({ matched: false, matchId: null });
      expect((await alice.api.meetupState.query()).myCheckins).toHaveLength(2);

      const bobMatch = await bob.api.joinMeetupPool.mutate({
        lat: 37.8,
        lon: -122.27,
        areaLabel: "Oakland",
        windowKind: "today",
        maxDriveMinutes: 60,
      });
      expect(bobMatch.matched).toBe(true);
      expect(bobMatch.matchId).not.toBeNull();

      const aliceAfterBob = await alice.api.meetupState.query();
      expect(aliceAfterBob.activeMatches.map((m) => m.id)).toEqual([bobMatch.matchId!]);
      expect(aliceAfterBob.myCheckins.map((c) => c.areaLabel)).toEqual(["Redding"]);

      // Leaving by specific checkinId removes only that check-in.
      const reddingId = aliceAfterBob.myCheckins[0]!.id;
      const keepJoin = await alice.api.joinMeetupPool.mutate({
        lat: 34.05,
        lon: -118.24,
        areaLabel: "Los Angeles",
        windowKind: "this_week",
        maxDriveMinutes: 60,
      });
      expect(keepJoin.matched).toBe(false);
      await alice.api.leaveMeetupPool.mutate({ checkinId: reddingId });
      expect((await alice.api.meetupState.query()).myCheckins.map((c) => c.areaLabel)).toEqual([
        "Los Angeles",
      ]);

      // Partner preference: Bob waits first (already matched with Alice), Carol waits second.
      // Place Bob and Carol on opposite sides of Alice so they don't match each other first.
      const bobWait = await bob.api.joinMeetupPool.mutate({
        lat: 38.0,
        lon: -122.5,
        areaLabel: "West",
        windowKind: "this_week",
        maxDriveMinutes: 30,
      });
      expect(bobWait.matched).toBe(false);
      const carolWait = await carol.api.joinMeetupPool.mutate({
        lat: 38.0,
        lon: -121.5,
        areaLabel: "East",
        windowKind: "this_week",
        maxDriveMinutes: 30,
      });
      expect(carolWait.matched).toBe(false);
      const carolMatch = await alice.api.joinMeetupPool.mutate({
        lat: 38.0,
        lon: -122.0,
        areaLabel: "Center",
        windowKind: "this_week",
        maxDriveMinutes: 30,
      });
      expect(carolMatch.matched).toBe(true);

      const aliceBoth = await alice.api.meetupState.query();
      expect(aliceBoth.activeMatches).toHaveLength(2);
      const carolMatchRow = aliceBoth.activeMatches.find((m) => m.id === carolMatch.matchId);
      expect(carolMatchRow?.partnerName).toBe(carol.user.displayName);
      expect(await alice.api.meetupPendingSummary.query()).toHaveLength(2);

      // Confirming one match leaves the other active.
      const bobSug = await alice.api.suggestMeetupPlace.mutate({
        matchId: bobMatch.matchId!,
        customPlace: { name: "Bay Cafe", category: "cafe", lat: 37.78, lon: -122.35 },
      });
      await alice.api.promoteMeetupSuggestion.mutate({
        matchId: bobMatch.matchId!,
        suggestionId: bobSug.suggestionId,
      });
      const bobSlot = aliceBoth.activeMatches.find((m) => m.id === bobMatch.matchId)!.slots[0]!;
      await alice.api.toggleMeetupSlot.mutate({
        matchId: bobMatch.matchId!,
        slotId: bobSlot.id,
        ok: true,
      });
      const confirmedBob = await bob.api.toggleMeetupSlot.mutate({
        matchId: bobMatch.matchId!,
        slotId: bobSlot.id,
        ok: true,
      });
      expect(confirmedBob.confirmed).toBe(true);
      expect((await alice.api.meetupState.query()).activeMatches.map((m) => m.id)).toEqual([
        carolMatch.matchId!,
      ]);

      // Cancelling the second leaves confirmedMeetups intact and clears activeMatches.
      await alice.api.cancelMeetupMatch.mutate({ matchId: carolMatch.matchId! });
      const afterCancel = await alice.api.meetupState.query();
      expect(afterCancel.activeMatches).toHaveLength(0);
      expect(afterCancel.confirmedMeetups).toHaveLength(1);

      // Clear Bob's leftover SF check-in and Alice's LA check-in, then test the 5-open-check-in cap.
      // Space locations > 3 km apart (0.05 deg lat ≈ 5.5 km) so the duplicate guard doesn't fire first.
      await bob.api.leaveMeetupPool.mutate();
      await alice.api.leaveMeetupPool.mutate();
      for (let i = 0; i < 5; i++) {
        const res = await alice.api.joinMeetupPool.mutate({
          lat: 37.77 + i * 0.05,
          lon: -122.42,
          areaLabel: `Spot ${i + 1}`,
          windowKind: "this_week",
          maxDriveMinutes: 60,
        });
        expect(res.matched).toBe(false);
      }
      expect(
        await outcome(
          alice.api.joinMeetupPool.mutate({
            lat: 38.1,
            lon: -122.42,
            areaLabel: "Spot 6",
            windowKind: "this_week",
            maxDriveMinutes: 60,
          })
        )
      ).toBe("CONFLICT");
    } finally {
      await multiApp.stop();
    }
  });

  it("supports picking a preferred place when joining alone and blocks duplicate open check-ins", async () => {
    const soloApp = await startApp({ routing: null });
    try {
      await importMeetupPlaces(soloApp.db, [
        {
          osmKey: "node:solo-1",
          name: "Redwood Coffee",
          category: "cafe",
          city: "Oakland",
          lat: 37.804,
          lon: -122.271,
        },
        {
          osmKey: "node:solo-2",
          name: "Lakeside Tavern",
          category: "pub",
          city: "Oakland",
          lat: 37.806,
          lon: -122.256,
        },
      ]);
      const [coffee] = await soloApp.db
        .select()
        .from(meetupPlaces)
        .where(eq(meetupPlaces.osmKey, "node:solo-1"));
      const [tavern] = await soloApp.db
        .select()
        .from(meetupPlaces)
        .where(eq(meetupPlaces.osmKey, "node:solo-2"));

      const alice = await soloApp.addSignedIn("member");
      const bob = await soloApp.addSignedIn("member");

      // Joining with an area (no spot) blocks a second check-in in the same area & window.
      const areaJoin = await alice.api.joinMeetupPool.mutate({
        lat: 37.77,
        lon: -122.42,
        areaLabel: "San Francisco",
        windowKind: "this_week",
        maxDriveMinutes: 60,
      });
      expect(areaJoin.matched).toBe(false);
      expect(
        await outcome(
          alice.api.joinMeetupPool.mutate({
            lat: 37.77,
            lon: -122.42,
            areaLabel: "San Francisco",
            windowKind: "this_week",
            maxDriveMinutes: 60,
          })
        )
      ).toBe("CONFLICT");

      // Same area with a different window succeeds.
      expect(
        (
          await alice.api.joinMeetupPool.mutate({
            lat: 37.77,
            lon: -122.42,
            areaLabel: "San Francisco",
            windowKind: "today",
            maxDriveMinutes: 60,
          })
        ).matched
      ).toBe(false);

      // Joining with a specific place saves it on myCheckins and blocks duplicating the same place & window.
      const coffeeJoin = await alice.api.joinMeetupPool.mutate({
        lat: 37.8,
        lon: -122.27,
        areaLabel: "Oakland",
        windowKind: "this_weekend",
        maxDriveMinutes: 60,
        placeId: coffee!.id,
      });
      expect(coffeeJoin.matched).toBe(false);
      expect(
        await outcome(
          alice.api.joinMeetupPool.mutate({
            lat: 37.8,
            lon: -122.27,
            areaLabel: "Oakland",
            windowKind: "this_weekend",
            maxDriveMinutes: 60,
            placeId: coffee!.id,
          })
        )
      ).toBe("CONFLICT");

      // A different place in the same town & window succeeds.
      expect(
        (
          await alice.api.joinMeetupPool.mutate({
            lat: 37.8,
            lon: -122.27,
            areaLabel: "Oakland",
            windowKind: "this_weekend",
            maxDriveMinutes: 60,
            placeId: tavern!.id,
          })
        ).matched
      ).toBe(false);

      const savedCoffee = (await alice.api.meetupState.query()).myCheckins.find(
        (c) => c.placeId === coffee!.id
      );
      expect(savedCoffee).toMatchObject({
        placeName: "Redwood Coffee",
        placeCity: "Oakland",
        placeCategory: "cafe",
      });

      // Clear earlier check-ins so Bob matches Alice's Redwood Coffee check-in.
      // Only Alice proposed a spot, so it lands in suggestions awaiting explicit promotion.
      await alice.api.leaveMeetupPool.mutate();
      await alice.api.joinMeetupPool.mutate({
        lat: 37.8,
        lon: -122.27,
        areaLabel: "Oakland",
        windowKind: "this_weekend",
        maxDriveMinutes: 60,
        placeId: coffee!.id,
      });
      const matched = await bob.api.joinMeetupPool.mutate({
        lat: 37.82,
        lon: -122.25,
        areaLabel: "Piedmont",
        windowKind: "this_weekend",
        maxDriveMinutes: 60,
      });
      expect(matched.matched).toBe(true);
      const bobMatch = (await bob.api.meetupState.query()).activeMatches[0]!;
      expect(bobMatch.placeSelected).toBe(false);
      expect(bobMatch.suggestions).toHaveLength(1);
      expect(bobMatch.suggestions[0]).toMatchObject({
        byMe: false,
        placeId: coffee!.id,
        placeName: "Redwood Coffee",
        placeCity: "Oakland",
        placeCategory: "cafe",
      });

      // Bob adds his own suggestion without overwriting Alice's, then Alice promotes Bob's suggestion.
      const bobOwn = await bob.api.suggestMeetupPlace.mutate({
        matchId: bobMatch.id,
        placeId: tavern!.id,
      });
      const aliceView = (await alice.api.meetupState.query()).activeMatches.find(
        (m) => m.id === bobMatch.id
      )!;
      expect(aliceView.suggestions).toHaveLength(2);
      expect(aliceView.suggestions.find((s) => s.byMe)?.placeName).toBe("Redwood Coffee");
      expect(aliceView.suggestions.find((s) => !s.byMe)?.placeName).toBe("Lakeside Tavern");

      const promoted = await alice.api.promoteMeetupSuggestion.mutate({
        matchId: bobMatch.id,
        suggestionId: bobOwn.suggestionId,
      });
      expect(promoted).toEqual({ confirmed: false, announcementId: null });
      expect(
        (await bob.api.meetupState.query()).activeMatches.find((m) => m.id === bobMatch.id)
      ).toMatchObject({
        placeSelected: true,
        placeId: tavern!.id,
        placeName: "Lakeside Tavern",
      });

      // When both members pre-pick the exact same spot, it auto-promotes and keeps both suggestions.
      await alice.api.joinMeetupPool.mutate({
        lat: 37.8,
        lon: -122.27,
        areaLabel: "Oakland",
        windowKind: "today",
        maxDriveMinutes: 60,
        placeId: coffee!.id,
      });
      const sameSpotMatch = await bob.api.joinMeetupPool.mutate({
        lat: 37.82,
        lon: -122.25,
        areaLabel: "Piedmont",
        windowKind: "today",
        maxDriveMinutes: 60,
        placeId: coffee!.id,
      });
      expect(sameSpotMatch.matched).toBe(true);
      const bothSame = (await alice.api.meetupState.query()).activeMatches.find(
        (m) => m.id === sameSpotMatch.matchId
      )!;
      expect(bothSame).toMatchObject({
        placeSelected: true,
        placeId: coffee!.id,
        placeName: "Redwood Coffee",
      });
      expect(bothSame.suggestions).toHaveLength(2);
    } finally {
      await soloApp.stop();
    }
  });

  it("supports editing check-ins, triggering a match on edit, and editing match notes", async () => {
    const editApp = await startApp({ routing: null });
    try {
      await importMeetupPlaces(editApp.db, [
        {
          osmKey: "node:edit-1",
          name: "Harbor Bakery",
          category: "cafe",
          city: "Oakland",
          lat: 37.804,
          lon: -122.271,
        },
      ]);
      const [bakery] = await editApp.db
        .select()
        .from(meetupPlaces)
        .where(eq(meetupPlaces.osmKey, "node:edit-1"));

      const alice = await editApp.addSignedIn("member");
      const bob = await editApp.addSignedIn("member");
      const carol = await editApp.addSignedIn("member");

      // Fill Alice up to 5 open check-ins spaced > 3 km apart.
      for (let i = 0; i < 5; i++) {
        const res = await alice.api.joinMeetupPool.mutate({
          lat: 37.77 + i * 0.05,
          lon: -122.42,
          areaLabel: `Area ${i + 1}`,
          windowKind: "this_week",
          maxDriveMinutes: 45,
        });
        expect(res.matched).toBe(false);
      }
      const aliceCheckins = (await alice.api.meetupState.query()).myCheckins;
      expect(aliceCheckins).toHaveLength(5);
      const first = aliceCheckins[0]!;
      const second = aliceCheckins[1]!;

      // Editing an existing check-in works even while at the 5-check-in cap and allows adding & clearing a spot.
      const editAddSpot = await alice.api.updateMeetupCheckin.mutate({
        checkinId: first.id,
        lat: first.lat,
        lon: first.lon,
        areaLabel: "SF Updated",
        note: "Updated note",
        windowKind: "this_weekend",
        maxDriveMinutes: 60,
        placeId: bakery!.id,
      });
      expect(editAddSpot).toEqual({ matched: false, matchId: null });
      const updatedFirst = (await alice.api.meetupState.query()).myCheckins.find(
        (c) => c.id === first.id
      )!;
      expect(updatedFirst).toMatchObject({
        areaLabel: "SF Updated",
        note: "Updated note",
        windowKind: "this_weekend",
        maxDriveMinutes: 60,
        placeId: bakery!.id,
        placeName: "Harbor Bakery",
      });

      // Editing to duplicate another open check-in returns CONFLICT.
      expect(
        await outcome(
          alice.api.updateMeetupCheckin.mutate({
            checkinId: first.id,
            lat: second.lat,
            lon: second.lon,
            areaLabel: second.areaLabel,
            windowKind: second.windowKind,
            maxDriveMinutes: 45,
          })
        )
      ).toBe("CONFLICT");

      // Clear spot back to halfway meeting.
      await alice.api.updateMeetupCheckin.mutate({
        checkinId: first.id,
        lat: first.lat,
        lon: first.lon,
        areaLabel: "SF Halfway",
        note: "Flexible",
        windowKind: "this_weekend",
        maxDriveMinutes: 60,
      });
      const cleared = (await alice.api.meetupState.query()).myCheckins.find(
        (c) => c.id === first.id
      )!;
      expect(cleared.placeName).toBe("");
      expect(cleared.placeId).toBeNull();

      // Bob waits far north (Redding, 45 min); editing Alice's first check-in into range triggers a match and deletes both check-in rows.
      const bobWait = await bob.api.joinMeetupPool.mutate({
        lat: 40.59,
        lon: -122.39,
        areaLabel: "Redding",
        note: "Lunch up north",
        windowKind: "today",
        maxDriveMinutes: 45,
      });
      expect(bobWait.matched).toBe(false);
      const editMatch = await alice.api.updateMeetupCheckin.mutate({
        checkinId: first.id,
        lat: 40.55,
        lon: -122.35,
        areaLabel: "Redding South",
        note: "Headed north",
        windowKind: "today",
        maxDriveMinutes: 45,
      });
      expect(editMatch.matched).toBe(true);
      expect(editMatch.matchId).not.toBeNull();

      const aliceAfterMatch = await alice.api.meetupState.query();
      expect(aliceAfterMatch.myCheckins).toHaveLength(4);
      expect(aliceAfterMatch.myCheckins.some((c) => c.id === first.id)).toBe(false);
      expect((await bob.api.meetupState.query()).myCheckins).toHaveLength(0);

      // updateMeetupMatchNote updates only caller's note and rejects non-participants.
      await alice.api.updateMeetupMatchNote.mutate({
        matchId: editMatch.matchId!,
        note: "Running 10 min late",
      });
      const bobMatchView = (await bob.api.meetupState.query()).activeMatches[0]!;
      expect(bobMatchView.partnerNote).toBe("Running 10 min late");
      expect(bobMatchView.myNote).toBe("Lunch up north");
      expect(
        await outcome(
          carol.api.updateMeetupMatchNote.mutate({
            matchId: editMatch.matchId!,
            note: "Intruders note",
          })
        )
      ).toBe("NOT_FOUND");
    } finally {
      await editApp.stop();
    }
  });

  it("supports joining, leaving, editing, and archiving confirmed meetups with two-way announcement sync", async () => {
    const syncApp = await startApp({ routing: null });
    try {
      await importMeetupPlaces(syncApp.db, [
        {
          osmKey: "node:sync-1",
          name: "Harbor Cafe",
          category: "cafe",
          city: "Oakland",
          lat: 37.804,
          lon: -122.271,
        },
        {
          osmKey: "node:sync-2",
          name: "Parkside Pub",
          category: "pub",
          city: "Berkeley",
          lat: 37.871,
          lon: -122.273,
        },
      ]);
      const [cafe] = await syncApp.db
        .select()
        .from(meetupPlaces)
        .where(eq(meetupPlaces.osmKey, "node:sync-1"));
      const [pub] = await syncApp.db
        .select()
        .from(meetupPlaces)
        .where(eq(meetupPlaces.osmKey, "node:sync-2"));

      const alice = await syncApp.addSignedIn("member");
      const bob = await syncApp.addSignedIn("member");
      const carol = await syncApp.addSignedIn("associate");
      const dave = await syncApp.addSignedIn("member");

      // Alice and Bob match and confirm a meetup at Harbor Cafe.
      await alice.api.joinMeetupPool.mutate({
        lat: 37.8,
        lon: -122.27,
        areaLabel: "Oakland",
        note: "See you there",
        windowKind: "this_week",
        maxDriveMinutes: 60,
        placeId: cafe!.id,
      });
      await bob.api.joinMeetupPool.mutate({
        lat: 37.82,
        lon: -122.25,
        areaLabel: "Piedmont",
        windowKind: "this_week",
        maxDriveMinutes: 60,
        placeId: cafe!.id,
      });
      const match = (await alice.api.meetupState.query()).activeMatches[0]!;
      const slot = match.slots[0]!;
      await alice.api.toggleMeetupSlot.mutate({ matchId: match.id, slotId: slot.id, ok: true });
      const confirmed = await bob.api.toggleMeetupSlot.mutate({
        matchId: match.id,
        slotId: slot.id,
        ok: true,
      });
      expect(confirmed.confirmed).toBe(true);
      const annId = confirmed.announcementId!;

      // Carol (associate) sees the confirmed meetup, joins it, and syncs into the announcement.
      const carolBefore = (await carol.api.meetupState.query()).confirmedMeetups.find(
        (m) => m.id === match.id
      )!;
      expect(carolBefore.iAmAttending).toBe(false);
      await carol.api.joinConfirmedMeetup.mutate({
        matchId: match.id,
        note: "Bringing board games",
      });
      const [annAfterJoin] = await syncApp.db
        .select()
        .from(announcements)
        .where(eq(announcements.id, annId));
      expect(annAfterJoin?.body).toContain(alice.user.displayName);
      expect(annAfterJoin?.body).toContain(bob.user.displayName);
      expect(annAfterJoin?.body).toContain(carol.user.displayName);
      expect(annAfterJoin?.body).toContain("Bringing board games");

      // Dave (non-attending member) cannot edit or archive the meetup.
      expect(
        await outcome(
          dave.api.updateConfirmedMeetup.mutate({
            matchId: match.id,
            eventDate: "2026-12-30",
            startTime: "18:00",
            endTime: "20:00",
          })
        )
      ).toBe("FORBIDDEN");
      expect(
        await outcome(dave.api.setMeetupArchived.mutate({ matchId: match.id, archived: true }))
      ).toBe("FORBIDDEN");

      // Carol (attending associate) edits location, schedule, and note -> announcement updates automatically.
      await carol.api.updateConfirmedMeetup.mutate({
        matchId: match.id,
        eventDate: "2026-12-30",
        startTime: "19:00",
        endTime: "21:00",
        note: "Bringing Catan",
        placeId: pub!.id,
      });
      const updatedView = (await carol.api.meetupState.query()).confirmedMeetups.find(
        (m) => m.id === match.id
      )!;
      expect(updatedView).toMatchObject({
        placeId: pub!.id,
        placeName: "Parkside Pub",
        eventDate: "2026-12-30",
        startTime: "19:00",
        endTime: "21:00",
        myNote: "Bringing Catan",
      });
      const [annAfterEdit] = await syncApp.db
        .select()
        .from(announcements)
        .where(eq(announcements.id, annId));
      expect(annAfterEdit).toMatchObject({
        title: "Meetup: Parkside Pub",
        location: "Parkside Pub, Berkeley",
        eventDate: "2026-12-30",
        startTime: "19:00",
        endTime: "21:00",
      });
      expect(annAfterEdit?.body).toContain("Bringing Catan");

      // Carol leaves -> announcement drops Carol.
      await carol.api.leaveConfirmedMeetup.mutate({ matchId: match.id });
      const [annAfterLeave] = await syncApp.db
        .select()
        .from(announcements)
        .where(eq(announcements.id, annId));
      expect(annAfterLeave?.body).not.toContain(carol.user.displayName);
      expect(annAfterLeave?.body).not.toContain("Bringing Catan");

      // Alice archives meetup -> hidden by default, shown with includeArchived, and announcement is archived.
      await alice.api.setMeetupArchived.mutate({ matchId: match.id, archived: true });
      expect((await alice.api.meetupState.query()).confirmedMeetups).toHaveLength(0);
      expect(
        (await alice.api.meetupState.query({ includeArchived: true })).confirmedMeetups[0]?.archived
      ).toBe(true);
      const [annArchived] = await syncApp.db
        .select()
        .from(announcements)
        .where(eq(announcements.id, annId));
      expect(annArchived?.archived).toBe(true);

      // Alice unarchives meetup -> both active again.
      await alice.api.setMeetupArchived.mutate({ matchId: match.id, archived: false });
      expect((await alice.api.meetupState.query()).confirmedMeetups).toHaveLength(1);
      const [annRestored] = await syncApp.db
        .select()
        .from(announcements)
        .where(eq(announcements.id, annId));
      expect(annRestored?.archived).toBe(false);

      // Two-way sync: archiving the linked announcement also archives the meetup.
      await alice.api.setAnnouncementArchived.mutate({ id: annId, archived: true });
      expect((await alice.api.meetupState.query()).confirmedMeetups).toHaveLength(0);
      expect(
        (await alice.api.meetupState.query({ includeArchived: true })).confirmedMeetups[0]?.archived
      ).toBe(true);
    } finally {
      await syncApp.stop();
    }
  });
});
