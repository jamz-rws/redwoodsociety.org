import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { FeedEntry, FeedPageData, Member } from "./api";
import { Feed, pagerItems } from "./Feed";

const associate: Member = {
  id: 1,
  username: "assoc",
  displayName: "Ada Associate",
  title: "",
  role: "associate",
};

const member: Member = {
  id: 2,
  username: "mem",
  displayName: "Mo Member",
  title: "",
  role: "member",
};

const sampleEntry: FeedEntry = {
  id: 10,
  feedId: 1,
  guid: "https://example.com/post",
  guidIsPermalink: true,
  url: "https://example.com/post",
  title: "Redwood notes",
  channel: "Example Channel",
  platform: "YouTube",
  paid: false,
  description: "Summary text",
  author: "Ada",
  categories: "news, ecology",
  enclosureUrl: "https://example.com/ep.mp3",
  enclosureType: "audio/mpeg",
  enclosureLength: 4096,
  publishedAt: "2026-12-20T18:00:00.000Z",
  createdAt: "2026-12-20T18:00:00.000Z",
  updatedAt: "2026-12-20T18:00:00.000Z",
};

function makeData(overrides: Partial<FeedPageData> = {}): FeedPageData {
  return {
    feed: { id: 1, slug: "the-redwood-society", title: "The Redwood Society", description: "" },
    entries: [sampleEntry],
    totalEntries: 1,
    page: 1,
    pageSize: 25,
    totalPages: 1,
    query: "",
    platform: "",
    platforms: ["Substack", "YouTube"],
    ...overrides,
  };
}

describe("Feed", () => {
  const noop = () => {};
  const noopReload = async () => {};

  it("lets associates read entries and subscribe without add, edit, or delete controls", () => {
    const html = renderToStaticMarkup(
      <Feed
        me={associate}
        data={makeData()}
        onQueryChange={noop}
        onPlatformChange={noop}
        onPageChange={noop}
        reload={noopReload}
      />
    );
    expect(html).toContain("Subscribe in an RSS reader");
    expect(html).toContain('href="https://example.com/post"');
    expect(html).toContain("Redwood notes");
    expect(html).toContain("Example Channel");
    expect(html).toContain(">YouTube</span>");
    expect(html).not.toContain("Paid content");
    expect(html).toContain("Summary text");
    expect(html).toContain("news");
    expect(html).toContain("Attachment (audio/mpeg, 4096 bytes)");
    expect(html).toContain('aria-label="Filter by platform"');
    expect(html).toContain(">All platforms</option>");
    expect(html).toContain(">Substack</option>");
    expect(html).toContain(">YouTube</option>");
    expect(html).not.toContain("Add entry");
    expect(html).not.toContain(">Edit</button>");
    expect(html).not.toContain(">Delete</button>");
  });

  it("shows a Paid content badge only for paid entries", () => {
    const html = renderToStaticMarkup(
      <Feed
        me={associate}
        data={makeData({ entries: [{ ...sampleEntry, paid: true }] })}
        onQueryChange={noop}
        onPlatformChange={noop}
        onPageChange={noop}
        reload={noopReload}
      />
    );
    expect(html).toContain('class="badge badge-paid">Paid content</span>');
  });

  it("shows add, edit, and delete controls for full members", () => {
    const html = renderToStaticMarkup(
      <Feed
        me={member}
        data={makeData()}
        onQueryChange={noop}
        onPlatformChange={noop}
        onPageChange={noop}
        reload={noopReload}
      />
    );
    expect(html).toContain("<summary>Add entry</summary>");
    expect(html).toContain('name="channel"');
    expect(html).toContain('name="platform"');
    expect(html).toContain('name="paid"');
    expect(html).toContain(">Paid content</label>");
    expect(html).toContain(">Edit</button>");
    expect(html).toContain(">Delete</button>");
  });

  it("hides unsafe URLs instead of rendering clickable links", () => {
    const html = renderToStaticMarkup(
      <Feed
        me={associate}
        data={makeData({
          entries: [
            { ...sampleEntry, url: "javascript:alert(1)", enclosureUrl: "data:text/html,x" },
          ],
        })}
        onQueryChange={noop}
        onPlatformChange={noop}
        onPageChange={noop}
        reload={noopReload}
      />
    );
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('href="data:');
    expect(html).toContain("(unsafe link hidden)");
  });

  it("renders empty and no-match states and pagination controls", () => {
    const empty = renderToStaticMarkup(
      <Feed
        me={associate}
        data={makeData({ entries: [], totalEntries: 0 })}
        onQueryChange={noop}
        onPlatformChange={noop}
        onPageChange={noop}
        reload={noopReload}
      />
    );
    expect(empty).toContain("No entries yet.");

    const noMatch = renderToStaticMarkup(
      <Feed
        me={associate}
        data={makeData({ entries: [], totalEntries: 0, query: "oak" })}
        onQueryChange={noop}
        onPlatformChange={noop}
        onPageChange={noop}
        reload={noopReload}
      />
    );
    expect(noMatch).toContain("No entries match &quot;oak&quot;.");
    expect(noMatch).toContain(">Clear</button>");

    const paged = renderToStaticMarkup(
      <Feed
        me={associate}
        data={makeData({ totalEntries: 250, page: 5, totalPages: 10 })}
        onQueryChange={noop}
        onPlatformChange={noop}
        onPageChange={noop}
        reload={noopReload}
      />
    );
    expect(paged).toContain('aria-label="Pagination"');
    expect(paged).toContain('aria-current="page">5</button>');
    expect(paged).toContain("…");
  });
});

describe("pagerItems", () => {
  it("lists all pages up to 7 and adds gaps above 7", () => {
    expect(pagerItems(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pagerItems(5, 10)).toEqual([1, "gap", 4, 5, 6, "gap", 10]);
  });
});
