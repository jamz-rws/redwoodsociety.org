export type PageKind = "home" | "not-found";

export type Page = { kind: PageKind };

/** Vite's base, always with a trailing slash. `/` on the custom domain. */
export function siteBase(): string {
  const raw = import.meta.env?.BASE_URL;
  if (typeof raw !== "string" || raw.length === 0) return "/";
  return raw.endsWith("/") ? raw : `${raw}/`;
}

/** A site path with the Vite base prefixed. */
export function href(path: string): string {
  const tail = path.replace(/^\//, "");
  return `${siteBase()}${tail}`;
}

/** The page for a browser pathname, including a project-site base. */
export function pageForPath(pathname: string): Page {
  const base = siteBase();
  const prefix = base === "/" ? "" : base.slice(0, -1);
  let path = pathname;
  if (prefix && (path === prefix || path.startsWith(`${prefix}/`))) {
    path = path.slice(prefix.length) || "/";
  }
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  if (path === "/" || path === "") return { kind: "home" };
  return { kind: "not-found" };
}

export function head(page: Page): { title: string; description: string } {
  const site = "The Redwood Society";
  switch (page.kind) {
    case "home":
      return {
        title: site,
        description:
          "The Redwood Society is a Northern California affiliate of the Old Glory Club, dedicated to preserving the culture, traditions, and ecology of the Golden State.",
      };
    case "not-found":
      return {
        title: `Page not found: ${site}`,
        description: "That page is not on the Redwood Society site.",
      };
  }
}

/** Files written under build/web, and the page each one renders. */
export const prerenderPages: { file: string; page: Page }[] = [
  { file: "index.html", page: { kind: "home" } },
];
