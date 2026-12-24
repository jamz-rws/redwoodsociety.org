import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { homeTopActions } from "./App";
import { pageHtml } from "./entry-server";
import { Layout } from "./Layout";
import { accountPages, head, href, pageForPath, prerenderPages, safeNextPath } from "./page";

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

  it("shows the wordmark and sign-in link on the home page without listing other account routes", () => {
    const home = html("home");
    expect(home).not.toContain("noindex");
    expect(home).toContain('class="wordmark"');
    expect(home).toContain('href="/login/"');
    for (const kind of accountPages) {
      if (kind !== "login") expect(home).not.toContain(`/${kind}`);
    }
  });

  it.each(["login", "announcements", "feed", "meetups", "members", "account"] as const)(
    "shows the wordmark without the homepage sign-in link on %s",
    (kind) => {
      const page = html(kind);
      expect(page).toContain('class="wordmark"');
      expect(page).not.toContain('aria-label="Site"');
    }
  );

  it("renders custom top action links and closed account menu in Layout", () => {
    const markup = renderToStaticMarkup(
      createElement(Layout, {
        topActions: [
          { label: "Announcements", to: "/announcements/", current: true },
          { label: "Feed", to: "/feed/" },
        ],
        accountMenu: { current: true, onSignOut: () => {} },
        children: createElement("p", null, "Home"),
      })
    );
    expect(markup).toContain('href="/announcements/" aria-current="page">Announcements</a>');
    expect(markup).toContain('href="/feed/">Feed</a>');
    expect(markup).toContain('class="button button-icon"');
    expect(markup).toContain('aria-label="Account menu"');
    expect(markup).toContain('aria-haspopup="menu"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('aria-current="page"');
    expect(markup).toContain("<svg");
    expect(markup).not.toContain('role="menu"');
  });

  it("renders Account and Sign out items when accountMenu is open", () => {
    const markup = renderToStaticMarkup(
      createElement(Layout, {
        accountMenu: { defaultOpen: true, onSignOut: () => {} },
        children: createElement("p", null, "Home"),
      })
    );
    expect(markup).toContain('role="menu"');
    expect(markup).toContain('href="/account/"');
    expect(markup).toContain(">Account</a>");
    expect(markup).toContain(">Sign out</button>");
  });

  it("allows /feed/ and /meetups/ post-login destinations with search and page queries", () => {
    expect(safeNextPath("/feed/")).toBe("/feed/");
    expect(safeNextPath("/feed/?q=test&page=2")).toBe("/feed/?q=test&page=2");
    expect(safeNextPath("/meetups/")).toBe("/meetups/");
    expect(safeNextPath("https://evil.example/feed/")).toBe("/announcements/");
  });
});

describe("homeTopActions", () => {
  it("shows only Sign in when signed out", () => {
    expect(homeTopActions(null)).toEqual([{ label: "Sign in", to: "/login/" }]);
  });

  it("shows Meetups and hides Members for associates", () => {
    expect(homeTopActions({ id: 1, role: "associate" })).toEqual([
      { label: "Announcements", to: "/announcements/", current: false },
      { label: "Feed", to: "/feed/", current: false },
      { label: "Meetups", to: "/meetups/", current: false },
    ]);
  });

  it.each(["member", "leadership", "admin"] as const)(
    "shows Meetups and Members for %s",
    (role) => {
      expect(homeTopActions({ id: 1, role })).toEqual([
        { label: "Announcements", to: "/announcements/", current: false },
        { label: "Feed", to: "/feed/", current: false },
        { label: "Meetups", to: "/meetups/", current: false },
        { label: "Members", to: "/members/", current: false },
      ]);
    }
  );
});
