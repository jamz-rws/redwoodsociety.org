// Static site. Vite writes the client to build/web and the prerender bundle
// to build/web-ssr. web/prerender.ts then writes one HTML file per page.
// BASE_PATH is for a project site (for example /redwoodsociety.org/); the
// custom domain uses /.
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const build = resolve(import.meta.dirname, "..", "build");

export default defineConfig(({ isSsrBuild }) => ({
  root: import.meta.dirname,
  base: process.env.BASE_PATH ?? "/",
  plugins: [react()],
  server: {
    // The account pages import the access rules from src/.
    fs: { allow: [resolve(import.meta.dirname, "..")] },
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
