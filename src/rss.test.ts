import { describe, expect, it } from "vitest";
import { formatRssTitle } from "./feed";
import { isSafeHttpUrl, stripTrackingParams } from "./rss-url";
import { renderRssFeed, splitCategories } from "./rss-xml";

describe("isSafeHttpUrl", () => {
  it("accepts http and https URLs", () => {
    expect(isSafeHttpUrl("https://example.com/post")).toBe(true);
    expect(isSafeHttpUrl("http://example.com:8080/a?b=1#top")).toBe(true);
  });

  it.each(["javascript:alert(1)", "data:text/html,hi", "ftp://example.com", "not a url", ""])(
    "rejects %s",
    (raw) => {
      expect(isSafeHttpUrl(raw)).toBe(false);
    }
  );
});

describe("stripTrackingParams", () => {
  it("removes tracking parameters while keeping functional params, encoding, and fragments", () => {
    expect(
      stripTrackingParams(
        "https://www.youtube.com/watch?v=abc123&si=shareid&utm_source=x&t=90#section"
      )
    ).toBe("https://www.youtube.com/watch?v=abc123&t=90#section");
    expect(
      stripTrackingParams("https://example.com/post?fbclid=123&UTM_CAMPAIGN=fall&q=hello%20world")
    ).toBe("https://example.com/post?q=hello%20world");
  });

  it("drops the question mark when only tracking parameters existed", () => {
    expect(stripTrackingParams("https://example.com/post?utm_source=a&si=b")).toBe(
      "https://example.com/post"
    );
    expect(stripTrackingParams("https://example.com/post?si=b#top")).toBe(
      "https://example.com/post#top"
    );
  });

  it("returns unparseable input untouched for validation to reject", () => {
    expect(stripTrackingParams("not a url?utm_source=1")).toBe("not a url?utm_source=1");
  });
});

describe("splitCategories", () => {
  it("splits comma-separated values and drops blanks", () => {
    expect(splitCategories(" news, , podcasts , ecology ")).toEqual([
      "news",
      "podcasts",
      "ecology",
    ]);
    expect(splitCategories("   ")).toEqual([]);
  });
});

describe("renderRssFeed", () => {
  it("renders valid escaped RSS 2.0 XML with atom self link, metadata, and enclosures", () => {
    const older = new Date("2026-12-01T10:00:00Z");
    const newer = new Date("2026-12-20T18:30:00Z");
    const xml = renderRssFeed({
      title: 'Redwood & "Friends"',
      link: "https://redwood.test/feed/",
      description: "Updates <members>",
      selfLink: "https://redwood.test/rss/tok.xml?a=1&b=2",
      items: [
        {
          title: "Item\u0000 One & Two",
          link: "https://example.com/one?x=1&y=2",
          guid: "custom-guid-1",
          guidIsPermalink: false,
          pubDate: newer,
          description: "Notes <here>",
          author: "Ada",
          categories: ["news", "audio"],
          enclosure: { url: "https://example.com/a.mp3", length: 1234, type: "audio/mpeg" },
        },
        {
          title: "Item Two",
          link: "https://example.com/two",
          guid: "https://example.com/two",
          guidIsPermalink: true,
          pubDate: older,
        },
      ],
    });

    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">');
    expect(xml).toContain("<title>Redwood &amp; &quot;Friends&quot;</title>");
    expect(xml).toContain(
      '<atom:link href="https://redwood.test/rss/tok.xml?a=1&amp;b=2" rel="self" type="application/rss+xml" />'
    );
    expect(xml).toContain(`<lastBuildDate>${newer.toUTCString()}</lastBuildDate>`);
    expect(xml).toContain("<title>Item One &amp; Two</title>");
    expect(xml).not.toContain("\u0000");
    expect(xml).toContain("<category>news</category>");
    expect(xml).toContain("<category>audio</category>");
    expect(xml).toContain(
      '<enclosure url="https://example.com/a.mp3" length="1234" type="audio/mpeg" />'
    );
    expect(xml).toContain('<guid isPermaLink="false">custom-guid-1</guid>');
    expect(xml).toContain('<guid isPermaLink="true">https://example.com/two</guid>');
  });
});

describe("formatRssTitle", () => {
  it("joins title, optional paid tag, channel, and platform cleanly", () => {
    expect(
      formatRssTitle({
        title: "Episode 1",
        channel: "Example Show",
        platform: "YouTube",
        paid: false,
      })
    ).toBe("Episode 1 | Example Show | YouTube");
    expect(
      formatRssTitle({
        title: "Episode 2",
        channel: "Example Show",
        platform: "Substack",
        paid: true,
      })
    ).toBe("Episode 2 [Paid] | Example Show | Substack");
    expect(
      formatRssTitle({
        title: "Essay",
        channel: "Example Journal",
        platform: "",
        paid: false,
      })
    ).toBe("Essay | Example Journal");
    expect(
      formatRssTitle({
        title: "Solo Note",
        channel: "",
        platform: "",
        paid: true,
      })
    ).toBe("Solo Note [Paid]");
    expect(
      formatRssTitle({
        title: "Plain Title",
        channel: "",
        platform: "",
        paid: false,
      })
    ).toBe("Plain Title");
  });
});
