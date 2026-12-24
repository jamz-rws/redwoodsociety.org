import { createHTTPHandler } from "@trpc/server/adapters/standalone";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { can } from "./access";
import { findAnnouncementByShareCode } from "./announcements";
import { SESSION_DAYS, userForSession } from "./auth";
import { calendarFeedForToken } from "./calendar-feed";
import type { Db } from "./database";
import { rssFeedForToken } from "./feed";
import { appRouter } from "./router";
import { renderShareNotFoundHtml, renderSharePreviewHtml } from "./share";
import { Throttle } from "./throttle";
import { createValhallaClient, type RoutingEngine } from "./valhalla";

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

const CALENDAR_PATH = /^\/calendar\/([A-Za-z0-9_-]{32,100})\.ics$/;
const RSS_PATH = /^\/rss\/([A-Za-z0-9_-]{32,100})\.xml$/;
const SHARE_PATH = /^\/a\/([A-Za-z0-9_-]{16,64})\/?$/;

/** `origin` is the site's own, like https://redwoodsociety.org, with no slash. */
export function createAppServer({
  db,
  origin,
  routing = createValhallaClient(process.env.VALHALLA_URL),
}: {
  db: Db;
  origin: string;
  routing?: RoutingEngine | null;
}): Server {
  const throttle = new Throttle();

  const handle = createHTTPHandler({
    router: appRouter,
    basePath: "/trpc/",
    allowBatching: false,
    maxBodySize: 65_536,
    createContext: ({ req, res }) => ({
      db,
      origin,
      routing,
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
    if (reads && req.url?.startsWith("/calendar/")) {
      const match = CALENDAR_PATH.exec(req.url.split("?")[0] ?? "");
      const token = match?.[1];
      res.setHeader("X-Robots-Tag", "noindex");
      if (!token) {
        res.writeHead(404).end();
        return;
      }
      calendarFeedForToken(db, origin, token)
        .then((ics) => {
          if (ics === null) {
            res.writeHead(404).end();
            return;
          }
          res.writeHead(200, {
            "Content-Type": "text/calendar; charset=utf-8",
            "Content-Disposition": 'inline; filename="redwood-society.ics"',
          });
          res.end(req.method === "HEAD" ? undefined : ics);
        })
        .catch((error: unknown) => {
          console.error("calendar feed failed:", error);
          res.writeHead(500).end();
        });
      return;
    }
    if (reads && req.url?.startsWith("/rss/")) {
      const match = RSS_PATH.exec(req.url.split("?")[0] ?? "");
      const token = match?.[1];
      res.setHeader("X-Robots-Tag", "noindex");
      if (!token) {
        res.writeHead(404).end();
        return;
      }
      rssFeedForToken(db, origin, token)
        .then((xml) => {
          if (xml === null) {
            res.writeHead(404).end();
            return;
          }
          res.writeHead(200, {
            "Content-Type": "application/rss+xml; charset=utf-8",
          });
          res.end(req.method === "HEAD" ? undefined : xml);
        })
        .catch((error: unknown) => {
          console.error("rss feed failed:", error);
          res.writeHead(500).end();
        });
      return;
    }
    if (reads && req.url?.startsWith("/a/")) {
      const match = SHARE_PATH.exec(req.url.split("?")[0] ?? "");
      const code = match?.[1];
      res.setHeader("X-Robots-Tag", "noindex");
      const sendHtml = (status: number, html: string) => {
        res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
        res.end(req.method === "HEAD" ? undefined : html);
      };
      if (!code) {
        sendHtml(404, renderShareNotFoundHtml());
        return;
      }
      const visitorSession = sessionCode(req);
      Promise.all([
        findAnnouncementByShareCode(db, code),
        visitorSession === null ? null : userForSession(db, visitorSession),
      ])
        .then(([row, user]) => {
          if (user !== null) {
            if (!row) {
              sendHtml(404, renderShareNotFoundHtml());
              return;
            }
            if (row.archived) {
              if (!can(user, "write", { type: "announcements", id: row.id })) {
                sendHtml(404, renderShareNotFoundHtml());
                return;
              }
              res.writeHead(302, { Location: `/announcements/?archived=1#announcement=${row.id}` });
              res.end();
              return;
            }
            if (!can(user, "read", { type: "announcements", id: row.id })) {
              sendHtml(403, renderShareNotFoundHtml());
              return;
            }
            res.writeHead(302, { Location: `/announcements/#announcement=${row.id}` });
            res.end();
            return;
          }
          if (!row || row.archived) {
            sendHtml(404, renderShareNotFoundHtml());
            return;
          }
          sendHtml(200, renderSharePreviewHtml({ origin, shareCode: code, title: row.title }));
        })
        .catch((error: unknown) => {
          console.error("share preview failed:", error);
          res.writeHead(500).end();
        });
      return;
    }
    if (!req.url?.startsWith("/trpc/")) {
      res.writeHead(404).end();
      return;
    }
    handle(req, res);
  });
}
