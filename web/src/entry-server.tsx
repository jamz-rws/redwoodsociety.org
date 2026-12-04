import { renderToString } from "react-dom/server";
import { App } from "./App";
import { head, type Page } from "./page";

export function render(page: Page): string {
  return renderToString(<App page={page} />);
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The built index.html with this page's title, body, and embedded data. */
export function pageHtml(template: string, page: Page): string {
  const { title, description } = head(page);
  const json = JSON.stringify(page).replace(/</g, "\\u003c");
  const titled = (attr: string) => new RegExp(`(<meta\\s+${attr}\\s+content=")[^"]*"`);

  return template
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`)
    .replace(
      titled('name="description"'),
      (_, open: string) => `${open}${escapeHtml(description)}"`
    )
    .replace(titled('property="og:title"'), (_, open: string) => `${open}${escapeHtml(title)}"`)
    .replace(
      titled('property="og:description"'),
      (_, open: string) => `${open}${escapeHtml(description)}"`
    )
    .replace(titled('name="twitter:title"'), (_, open: string) => `${open}${escapeHtml(title)}"`)
    .replace(
      titled('name="twitter:description"'),
      (_, open: string) => `${open}${escapeHtml(description)}"`
    )
    .replace("<!--app-html-->", () => render(page))
    .replace("<!--app-data-->", () => `<script>window.__PAGE__ = ${json};</script>`);
}
