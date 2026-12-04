import { describe, expect, it } from "vitest";
import { head, href, pageForPath } from "./page";

describe("pageForPath", () => {
  it("maps the public routes", () => {
    expect(pageForPath("/").kind).toBe("home");
    expect(pageForPath("/about").kind).toBe("not-found");
    expect(pageForPath("/about/").kind).toBe("not-found");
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
    for (const kind of ["home", "not-found"] as const) {
      const { title, description } = head({ kind });
      expect(title).toContain("The Redwood Society");
      expect(description.length).toBeGreaterThan(0);
    }
  });
});
