// Static site. Vite writes the client to build/web and the prerender bundle
// to build/web-ssr. web/prerender.ts then writes one HTML file per page.
// BASE_PATH is for a project site (for example /redwoodsociety.org/); the
// custom domain uses /.
import react from "@vitejs/plugin-react";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, normalize, resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";

const repoRoot = resolve(import.meta.dirname, "..");
const build = resolve(repoRoot, "build");
const localMapsDir = resolve(repoRoot, "tmp", "maps");

const mapMimeTypes: Record<string, string> = {
  ".pmtiles": "application/octet-stream",
  ".pbf": "application/x-protobuf",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

/** Dev-only middleware serving gitignored tmp/maps/* with HTTP Range support (never copied to build/). */
function localMapsPlugin(): Plugin {
  return {
    name: "local-maps-range-server",
    configureServer(server) {
      server.middlewares.use("/maps", (req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") {
          next();
          return;
        }
        const rawPath = (req.url ?? "/").split("?")[0] ?? "/";
        let decoded: string;
        try {
          decoded = decodeURIComponent(rawPath);
        } catch {
          res.statusCode = 400;
          res.end();
          return;
        }
        const candidate = normalize(resolve(localMapsDir, `.${decoded}`));
        if (candidate !== localMapsDir && !candidate.startsWith(`${localMapsDir}${sep}`)) {
          res.statusCode = 403;
          res.end();
          return;
        }
        if (!existsSync(candidate)) {
          res.statusCode = 404;
          res.end();
          return;
        }
        const stat = statSync(candidate);
        if (!stat.isFile()) {
          res.statusCode = 404;
          res.end();
          return;
        }
        const contentType =
          mapMimeTypes[extname(candidate).toLowerCase()] ?? "application/octet-stream";
        res.setHeader("Content-Type", contentType);
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Cache-Control", "no-cache");

        const rangeHeader = req.headers.range;
        if (typeof rangeHeader === "string" && rangeHeader.startsWith("bytes=")) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
          if (!match) {
            res.statusCode = 416;
            res.setHeader("Content-Range", `bytes */${stat.size}`);
            res.end();
            return;
          }
          const start = match[1] ? Number.parseInt(match[1], 10) : 0;
          const end = match[2]
            ? Math.min(stat.size - 1, Number.parseInt(match[2], 10))
            : stat.size - 1;
          if (
            !Number.isFinite(start) ||
            !Number.isFinite(end) ||
            start > end ||
            start >= stat.size
          ) {
            res.statusCode = 416;
            res.setHeader("Content-Range", `bytes */${stat.size}`);
            res.end();
            return;
          }
          res.statusCode = 206;
          res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
          res.setHeader("Content-Length", String(end - start + 1));
          if (req.method === "HEAD") {
            res.end();
            return;
          }
          createReadStream(candidate, { start, end }).pipe(res);
          return;
        }

        res.statusCode = 200;
        res.setHeader("Content-Length", String(stat.size));
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        createReadStream(candidate).pipe(res);
      });
    },
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  root: import.meta.dirname,
  base: process.env.BASE_PATH ?? "/",
  plugins: [react(), localMapsPlugin()],
  optimizeDeps: {
    exclude: ["maplibre-gl"],
  },
  server: {
    // The account pages import the access rules from src/.
    fs: { allow: [repoRoot] },
    proxy: {
      "/trpc": "http://127.0.0.1:3000",
      "^/calendar/": "http://127.0.0.1:3000",
      "^/rss/": "http://127.0.0.1:3000",
      // Regex so /announcements/ and /account/ are not proxied to the backend.
      "^/a/": "http://127.0.0.1:3000",
    },
  },
  build: {
    outDir: resolve(build, isSsrBuild ? "web-ssr" : "web"),
    emptyOutDir: true,
  },
}));
