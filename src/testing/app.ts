import { createTRPCClient, httpLink } from "@trpc/client";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { inject } from "vitest";
import { users } from "../../db/schema";
import type { Role } from "../access";
import { connect, migrate } from "../database";
import { hashPassword } from "../password";
import type { AppRouter } from "../router";
import { createAppServer } from "../server";
import type { RoutingEngine } from "../valhalla";

export const ORIGIN = "https://redwood.test";
export const PASSWORD = "a long enough passphrase";
const passwordHash = await hashPassword(PASSWORD);

/** The real server on a free port, with its own empty database. */
export async function startApp({ routing = null }: { routing?: RoutingEngine | null } = {}) {
  const adminUrl = inject("postgresUrl");
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const db = connect(url.href);
  await migrate(db);

  const server = createAppServer({ db, origin: ORIGIN, routing });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/trpc`;

  let ips = 0;
  /** A browser with its own cookie jar and, unless told otherwise, its own address. */
  const browser = (ip = `10.0.${ips >> 8}.${ips++ & 255}`) => {
    const jar = { cookie: "", setCookie: "" };
    const api = createTRPCClient<AppRouter>({
      links: [
        httpLink({
          url: base,
          headers: () => ({ origin: ORIGIN, cookie: jar.cookie, "x-forwarded-for": ip }),
          fetch: async (input, init) => {
            const response = await fetch(input, init as RequestInit);
            const set = response.headers.get("set-cookie");
            if (set !== null) {
              jar.setCookie = set;
              jar.cookie = set.split(";")[0] ?? "";
            }
            return response;
          },
        }),
      ],
    });
    return { api, jar };
  };

  let people = 0;
  const addUser = async (role: Role) => {
    const username = `${role}${++people}`;
    const [user] = await db
      .insert(users)
      .values({ username, displayName: `The ${username}`, role, passwordHash })
      .returning();
    if (!user) throw new Error("no user");
    return user;
  };
  const signIn = async (username: string, password = PASSWORD) => {
    const it = browser();
    await it.api.login.mutate({ username, password });
    return it;
  };
  const addSignedIn = async (role: Role) => {
    const user = await addUser(role);
    return { user, ...(await signIn(user.username)) };
  };

  const stop = async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await db.$client.end();
  };
  return { db, base, browser, addUser, signIn, addSignedIn, stop };
}

export const codeIn = (url: string) => new URL(url).hash.slice(1);

/** The tRPC error code a call fails with, or "OK". */
export const outcome = (call: Promise<unknown>): Promise<string> =>
  call.then(
    () => "OK",
    (error: { data?: { code?: string } }) => error.data?.code ?? String(error)
  );
