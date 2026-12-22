import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  newShareCode,
  renderShareNotFoundHtml,
  renderSharePreviewHtml,
  safeNextPath,
} from "./share";

describe("newShareCode", () => {
  it("produces unique base64url strings of at least 20 characters", () => {
    const codes = new Set(Array.from({ length: 50 }, () => newShareCode()));
    expect(codes.size).toBe(50);
    for (const code of codes) {
      expect(code.length).toBeGreaterThanOrEqual(20);
      expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });
});

describe("escapeHtml", () => {
  it("escapes HTML special characters", () => {
    expect(escapeHtml(`<script>"a" & 'b'</script>`)).toBe(
      "&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;"
    );
  });
});

describe("safeNextPath", () => {
  it.each([
    "/a/abcdefghijklmnop",
    `/a/${"A0-_".repeat(16)}`,
    "/announcements/",
    "/announcements/#announcement=1",
    "/announcements/?archived=1#announcement=2",
    "/members/",
    "/account/",
  ])("accepts %s", (path) => {
    expect(safeNextPath(path)).toBe(path);
  });

  it.each([
    null,
    undefined,
    "",
    "//evil.com",
    "https://evil.com/announcements/",
    "javascript:alert(1)",
    "/login/",
    "/announcements/\\evil",
    "/a/short",
  ])("rejects %s", (path) => {
    expect(safeNextPath(path)).toBe("/announcements/");
  });
});

describe("renderSharePreviewHtml", () => {
  it("renders noindex, Open Graph, Twitter card tags, and a login redirect", () => {
    const origin = "https://redwoodsociety.org";
    const shareCode = "AbCdEfGhIjKlMnOpQrStUv";
    const title = "Spring Meeting";
    const html = renderSharePreviewHtml({ origin, shareCode, title });
    const loginPath = `/login/?next=${encodeURIComponent(`/a/${shareCode}`)}`;

    expect(html).toContain('<meta name="robots" content="noindex" />');
    expect(html).toContain(`<title>${title}: The Redwood Society</title>`);
    expect(html).toContain('<meta property="og:type" content="article" />');
    expect(html).toContain('<meta property="og:site_name" content="The Redwood Society" />');
    expect(html).toContain(`<meta property="og:title" content="${title}" />`);
    expect(html).toContain(
      '<meta property="og:description" content="Sign in to view this announcement on The Redwood Society." />'
    );
    expect(html).toContain(`<meta property="og:url" content="${origin}/a/${shareCode}" />`);
    expect(html).toContain(`<meta property="og:image" content="${origin}/redwoodsociety.jpg" />`);
    expect(html).toContain('<meta property="og:image:type" content="image/jpeg" />');
    expect(html).toContain('<meta property="og:image:width" content="1800" />');
    expect(html).toContain('<meta property="og:image:height" content="1200" />');
    expect(html).toContain('<meta property="og:image:alt" content="The Redwood Society" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).toContain(`<meta name="twitter:title" content="${title}" />`);
    expect(html).toContain(
      '<meta name="twitter:description" content="Sign in to view this announcement on The Redwood Society." />'
    );
    expect(html).toContain(`<meta name="twitter:image" content="${origin}/redwoodsociety.jpg" />`);
    expect(html).toContain(`<h1>${title}</h1>`);
    expect(html).toContain("<p>Sign in to view this announcement.</p>");
    expect(html).toContain(`<a href="${escapeHtml(loginPath)}">Sign in to view</a>`);
    expect(html).toContain(
      `<script>window.location.replace(${JSON.stringify(loginPath)});</script>`
    );
  });

  it("HTML-escapes titles and prevents raw script injection in HTML and inline JSON", () => {
    const shareCode = "code</script><script>alert(1)";
    const title = `<script>alert("x" & 'y')</script>`;
    const html = renderSharePreviewHtml({
      origin: "https://redwoodsociety.org",
      shareCode,
      title,
    });
    const escapedTitle = "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;";
    const expectedLoginPath = `/login/?next=${encodeURIComponent(`/a/${shareCode}`)}`;

    expect(html).not.toContain("<script>alert");
    expect(html).toContain(`<title>${escapedTitle}: The Redwood Society</title>`);
    expect(html).toContain(`<meta property="og:title" content="${escapedTitle}" />`);
    expect(html).toContain(`<meta name="twitter:title" content="${escapedTitle}" />`);
    expect(html).toContain(`<h1>${escapedTitle}</h1>`);

    const scriptMatch = html.match(/<script>window\.location\.replace\((.*)\);<\/script>/);
    expect(scriptMatch).not.toBeNull();
    const inlineJson = scriptMatch?.[1] ?? "";
    expect(inlineJson).not.toContain("<");
    expect(JSON.parse(inlineJson)).toBe(expectedLoginPath);
  });
});

describe("renderShareNotFoundHtml", () => {
  it("renders a generic noindex 404 page with a link home", () => {
    const html = renderShareNotFoundHtml();

    expect(html).toContain('<meta name="robots" content="noindex" />');
    expect(html).toContain("<title>Not found: The Redwood Society</title>");
    expect(html).toContain("That announcement link is not available.");
    expect(html).toContain('href="/"');
    expect(html).not.toContain("og:");
    expect(html).not.toContain("twitter:");
    expect(html).not.toContain("<script>");
  });
});
