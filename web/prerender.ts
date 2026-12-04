// Writes one HTML file per page after `vite build`. Each file is complete
// without JavaScript; the browser bundle hydrates it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { prerenderPages, type Page } from "./src/page";

const root = join(import.meta.dirname, "..");
const out = join(root, "build", "web");
const ssr = join(root, "build", "web-ssr", "entry-server.js");

const { pageHtml } = (await import(pathToFileURL(ssr).href)) as {
  pageHtml: (template: string, page: Page) => string;
};

const template = readFileSync(join(out, "index.html"), "utf8");

for (const { file, page } of prerenderPages) {
  const dest = join(out, file);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, pageHtml(template, page));
}

// GitHub Pages serves this file for an unknown path. It cannot send a real
// HTTP redirect, so the page moves the browser to the home URL.
const base =
  process.env.BASE_PATH && process.env.BASE_PATH.length > 0 ? process.env.BASE_PATH : "/";
const home = base.endsWith("/") ? base : `${base}/`;
writeFileSync(
  join(out, "404.html"),
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>The Redwood Society</title>
    <link rel="canonical" href="${home}" />
    <meta http-equiv="refresh" content="0; url=${home}" />
    <script>location.replace(${JSON.stringify(home)})</script>
  </head>
  <body>
    <p><a href="${home}">The Redwood Society</a></p>
  </body>
</html>
`
);

console.log(`prerendered ${prerenderPages.length} pages into ${relative(root, out)}/`);
