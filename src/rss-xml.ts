// Minimal dependency-free RSS 2.0 XML renderer.

const ATOM_NAMESPACE = "http://www.w3.org/2005/Atom";

export type RssEnclosure = {
  url: string;
  length: number;
  type: string;
};

export type RssItem = {
  title: string;
  link: string;
  guid: string;
  guidIsPermalink: boolean;
  pubDate: Date;
  description?: string;
  author?: string;
  categories?: string[];
  enclosure?: RssEnclosure;
};

export type RssChannel = {
  title: string;
  link: string;
  description: string;
  selfLink: string;
  items: RssItem[];
};

// Strip control characters that are illegal in XML 1.0.
function stripIllegalXmlChars(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      code === 0x9 ||
      code === 0xa ||
      code === 0xd ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      code >= 0x10000
    ) {
      out += ch;
    }
  }
  return out;
}

function escapeXml(value: string): string {
  return stripIllegalXmlChars(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function tag(name: string, text: string, attrs: Record<string, string | number> = {}): string {
  const attrText = Object.entries(attrs)
    .map(([key, value]) => ` ${key}="${escapeXml(String(value))}"`)
    .join("");
  return `<${name}${attrText}>${escapeXml(text)}</${name}>`;
}

export function splitCategories(raw: string): string[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** Renders an RSS 2.0 XML document. */
export function renderRssFeed(channel: RssChannel): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<rss version="2.0" xmlns:atom="${ATOM_NAMESPACE}">`,
    "  <channel>",
    `    ${tag("title", channel.title)}`,
    `    ${tag("link", channel.link)}`,
    `    ${tag("description", channel.description)}`,
    `    <atom:link href="${escapeXml(channel.selfLink)}" rel="self" type="application/rss+xml" />`,
  ];

  const latest = channel.items.reduce<Date | null>(
    (best, item) => (best === null || item.pubDate > best ? item.pubDate : best),
    null
  );
  if (latest !== null) {
    lines.push(`    ${tag("lastBuildDate", latest.toUTCString())}`);
  }

  for (const item of channel.items) {
    lines.push("    <item>");
    lines.push(`      ${tag("title", item.title)}`);
    lines.push(`      ${tag("link", item.link)}`);
    if (item.description) {
      lines.push(`      ${tag("description", item.description)}`);
    }
    if (item.author) {
      lines.push(`      ${tag("author", item.author)}`);
    }
    for (const category of item.categories ?? []) {
      lines.push(`      ${tag("category", category)}`);
    }
    if (item.enclosure) {
      lines.push(
        `      <enclosure url="${escapeXml(item.enclosure.url)}" length="${item.enclosure.length}" type="${escapeXml(item.enclosure.type)}" />`
      );
    }
    lines.push(
      `      ${tag("guid", item.guid, { isPermaLink: item.guidIsPermalink ? "true" : "false" })}`
    );
    lines.push(`      ${tag("pubDate", item.pubDate.toUTCString())}`);
    lines.push("    </item>");
  }

  lines.push("  </channel>", "</rss>");
  return `${lines.join("\n")}\n`;
}
