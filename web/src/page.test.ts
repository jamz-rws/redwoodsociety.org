import { describe, expect, it } from "vitest";
import { pageHtml } from "./entry-server";
import { accountPages, head, href, pageForPath, prerenderPages } from "./page";

describe("pageForPath", () => {
  it("maps the public routes", () => {
    expect(pageForPath("/").kind).toBe("home");
    expect(pageForPath("/about").kind).toBe("not-found");
    expect(pageForPath("/about/").kind).toBe("not-found");
    for (const kind of accountPages) expect(pageForPath(`/${kind}/`).kind).toBe(kind);
  });

  it("uses the not-found page for anything else", () => {
    expect(pageForPath("/read").kind).toBe("not-found");
  });
});

describe("href", () => {
  it("keeps a leading slash on the custom domain", () => {
    expect(href("/")).toBe("/");
    expect(href("/missing/")).toBe("/missing/");
  });
});

describe("head", () => {
  it("names the site on every page", () => {
    for (const kind of ["home", "not-found", ...accountPages] as const) {
      const { title, description } = head({ kind });
      expect(title).toContain("The Redwood Society");
      expect(description.length).toBeGreaterThan(0);
    }
  });
});

describe("the prerendered pages", () => {
  const template = "<title></title><head></head><!--app-html--><!--app-data-->";
  const html = (kind: Parameters<typeof pageHtml>[1]["kind"]) => pageHtml(template, { kind });

  it("have a file each", () => {
    expect(prerenderPages.map(({ file }) => file)).toEqual([
      "index.html",
      ...accountPages.map((kind) => `${kind}/index.html`),
    ]);
  });

  it.each(accountPages)("give %s one heading and keep it out of search results", (kind) => {
    expect(html(kind).match(/<h1/g)).toHaveLength(1);
    expect(html(kind)).toContain('<meta name="robots" content="noindex" />');
  });

  it("do not mention accounts on the home page", () => {
    expect(html("home")).not.toContain("noindex");
    for (const kind of accountPages) expect(html("home")).not.toContain(`/${kind}`);
  });
});
