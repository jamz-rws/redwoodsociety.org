import { createHTTPHandler } from "@trpc/server/adapters/standalone";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { SESSION_DAYS } from "./auth";
import type { Db } from "./database";
import { appRouter } from "./router";
import { Throttle } from "./throttle";

/** The __Host- prefix makes browsers insist on Secure, Path=/ and this exact host. */
const COOKIE = "__Host-session";

function sessionCode(req: IncomingMessage): string | null {
  for (const cookie of (req.headers.cookie ?? "").split(";")) {
    const [name, value] = cookie.trim().split("=");
    if (name === COOKIE && value) return value;
  }
  return null;
}

/**
 * Caddy is the only thing that can reach this server, and it puts the visitor's
 * address at the end of X-Forwarded-For.
 */
function clientAddress(req: IncomingMessage): string {
  const forwarded = String(req.headers["x-forwarded-for"] ?? "");
  return forwarded.split(",").at(-1)?.trim() || (req.socket.remoteAddress ?? "");
}

/** `origin` is the site's own, like https://redwoodsociety.org, with no slash. */
export function createAppServer({ db, origin }: { db: Db; origin: string }): Server {
  const throttle = new Throttle();

  const handle = createHTTPHandler({
    router: appRouter,
    basePath: "/trpc/",
    allowBatching: false,
    maxBodySize: 16_384,
    createContext: ({ req, res }) => ({
      db,
      origin,
      throttle,
      address: clientAddress(req),
      sessionCode: sessionCode(req),
      setSession: (code: string | null) => {
        const age = code === null ? 0 : SESSION_DAYS * 86_400;
        res.setHeader(
          "Set-Cookie",
          `${COOKIE}=${code ?? ""}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`
        );
      },
    }),
    onError: ({ error, path }) => {
      if (error.code !== "INTERNAL_SERVER_ERROR") return;
      // Drizzle's own message lists the query's values, so log what is under it.
      const cause = error.cause?.cause ?? error.cause ?? error;
      console.error(`${path ?? "request"} failed:`, cause);
    },
  });

  return createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const reads = req.method === "GET" || req.method === "HEAD";
    if (!reads && req.headers.origin !== origin) {
      res.writeHead(403).end("Cross-origin request refused.\n");
      return;
    }
    if (!req.url?.startsWith("/trpc/")) {
      res.writeHead(404).end();
      return;
    }
    handle(req, res);
  });
}
