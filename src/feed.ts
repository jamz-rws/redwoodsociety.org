// RSS feed entries and per-user subscription capability tokens.
import { TRPCError } from "@trpc/server";
import { and, asc, count, desc, eq, ne, sql } from "drizzle-orm";
import { feedEntries, feeds, rssTokens, users } from "../db/schema";
import { can, type Action, type Resource, type Role } from "./access";
import { publicColumns, requireUser } from "./auth";
import { hashCode, newCode, oneAtATime, type Db, type Tx } from "./database";
import { isSafeHttpUrl, stripTrackingParams } from "./rss-url";
import { renderRssFeed, splitCategories, type RssEnclosure } from "./rss-xml";

export const DEFAULT_FEED_SLUG = "the-redwood-society";
export const DEFAULT_FEED_TITLE = "The Redwood Society";
export const PAGE_SIZE = 25;

export const TITLE_MAX = 500;
export const CHANNEL_MAX = 200;
export const PLATFORM_MAX = 100;
export const URL_MAX = 2000;
export const GUID_MAX = 500;
export const DESCRIPTION_MAX = 20_000;
export const AUTHOR_MAX = 200;
export const CATEGORIES_MAX = 500;

type Actor = { id: number; role: Role };
type FeedRow = typeof feeds.$inferSelect;
type EntryRow = typeof feedEntries.$inferSelect;

export type FeedEntryView = {
  id: number;
  feedId: number;
  guid: string;
  guidIsPermalink: boolean;
  url: string;
  title: string;
  channel: string;
  platform: string;
  paid: boolean;
  description: string;
  author: string;
  categories: string;
  enclosureUrl: string | null;
  enclosureType: string | null;
  enclosureLength: number | null;
  publishedAt: string;
  createdAt: string;
  updatedAt: string;
};

export type FeedPageResult = {
  feed: {
    id: number;
    slug: string;
    title: string;
    description: string;
  };
  entries: FeedEntryView[];
  totalEntries: number;
  page: number;
  pageSize: number;
  totalPages: number;
  query: string;
  platform: string;
  platforms: string[];
};

export type FeedEntryCreateInput = {
  url: string;
  title: string;
  channel?: string | null;
  platform?: string | null;
  paid?: boolean;
  description?: string | null;
  author?: string | null;
  categories?: string | null;
  guid?: string | null;
  publishedAt?: string | null;
  enclosureUrl?: string | null;
  enclosureType?: string | null;
  enclosureLength?: number | null;
};

export type FeedEntryUpdateInput = Partial<FeedEntryCreateInput>;

function authorize(actor: Actor, action: Action, resource: Resource): void {
  if (!can(actor, action, resource)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Your account can't do that." });
  }
}

function badRequest(message: string): TRPCError {
  return new TRPCError({ code: "BAD_REQUEST", message });
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    if ("code" in current && (current as { code?: unknown }).code === "23505") {
      return true;
    }
    current = "cause" in current ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}

function serializeEntry(row: EntryRow): FeedEntryView {
  return {
    id: row.id,
    feedId: row.feedId,
    guid: row.guid,
    guidIsPermalink: row.guidIsPermalink,
    url: row.url,
    title: row.title,
    channel: row.channel,
    platform: row.platform,
    paid: row.paid,
    description: row.description,
    author: row.author,
    categories: row.categories,
    enclosureUrl: row.enclosureUrl,
    enclosureType: row.enclosureType,
    enclosureLength: row.enclosureLength,
    publishedAt: row.publishedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function validateMaxLength(label: string, value: string, max: number): string {
  if (value.length > max) {
    throw badRequest(`${label} must be ${max} characters or fewer.`);
  }
  return value;
}

function validateEntryUrl(raw: string): string {
  const url = stripTrackingParams(raw.trim());
  if (url.length === 0) throw badRequest("Enter a URL.");
  validateMaxLength("URL", url, URL_MAX);
  if (!isSafeHttpUrl(url)) {
    throw badRequest("URL must start with http:// or https://.");
  }
  return url;
}

function validateEntryTitle(raw: string): string {
  const title = raw.trim();
  if (title.length === 0) throw badRequest("Enter a title.");
  return validateMaxLength("Title", title, TITLE_MAX);
}

function validatePublishedAt(raw: string | null | undefined): Date | undefined {
  const trimmed = raw?.trim() ?? "";
  if (trimmed.length === 0) return undefined;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw badRequest("Enter a valid publication date.");
  }
  return parsed;
}

function validateEnclosure(input: {
  enclosureUrl?: string | null;
  enclosureType?: string | null;
  enclosureLength?: number | null;
}): {
  enclosureUrl: string | null;
  enclosureType: string | null;
  enclosureLength: number | null;
} {
  const url = input.enclosureUrl?.trim() ?? "";
  const type = input.enclosureType?.trim() ?? "";
  const length = input.enclosureLength ?? null;
  const hasLength = length !== null;
  const providedCount = Number(url.length > 0) + Number(type.length > 0) + Number(hasLength);

  if (providedCount === 0) {
    return { enclosureUrl: null, enclosureType: null, enclosureLength: null };
  }
  if (providedCount < 3) {
    throw badRequest("Media enclosure needs a URL, MIME type, and byte length together, or none.");
  }
  validateMaxLength("Enclosure URL", url, URL_MAX);
  if (!isSafeHttpUrl(url)) {
    throw badRequest("Enclosure URL must start with http:// or https://.");
  }
  if (!Number.isSafeInteger(length) || (length ?? 0) <= 0) {
    throw badRequest("Enclosure byte length must be a positive whole number.");
  }
  return { enclosureUrl: url, enclosureType: type, enclosureLength: length };
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function ensureDefaultFeed(db: Db | Tx): Promise<FeedRow> {
  await db
    .insert(feeds)
    .values({ slug: DEFAULT_FEED_SLUG, title: DEFAULT_FEED_TITLE, description: "" })
    .onConflictDoNothing({ target: feeds.slug });
  const [feed] = await db.select().from(feeds).where(eq(feeds.slug, DEFAULT_FEED_SLUG));
  if (!feed) throw new Error("Default RSS feed could not be created.");
  return feed;
}

export function formatRssTitle({
  title,
  channel,
  platform,
  paid,
}: {
  title: string;
  channel: string;
  platform: string;
  paid: boolean;
}): string {
  const head = paid ? `${title} [Paid]` : title;
  return [head, channel, platform].filter((part) => part.length > 0).join(" | ");
}

export async function listFeedEntries(
  db: Db,
  actor: Actor,
  options: { page?: number; query?: string; platform?: string } = {}
): Promise<FeedPageResult> {
  authorize(actor, "read", { type: "feed" });
  const feed = await ensureDefaultFeed(db);
  const query = (options.query ?? "").trim().slice(0, TITLE_MAX);
  const platform = (options.platform ?? "").trim().slice(0, PLATFORM_MAX);
  const conditions = [eq(feedEntries.feedId, feed.id)];
  if (platform.length > 0) {
    conditions.push(eq(feedEntries.platform, platform));
  }
  if (query.length > 0) {
    const pattern = `%${escapeLikePattern(query)}%`;
    conditions.push(
      sql`(${feedEntries.title} ilike ${pattern} escape '\\' or ${feedEntries.channel} ilike ${pattern} escape '\\' or ${feedEntries.platform} ilike ${pattern} escape '\\' or ${feedEntries.description} ilike ${pattern} escape '\\')`
    );
  }
  const where = and(...conditions);

  const [counted, platformRows] = await Promise.all([
    db.select({ total: count() }).from(feedEntries).where(where),
    db
      .selectDistinct({ platform: feedEntries.platform })
      .from(feedEntries)
      .where(and(eq(feedEntries.feedId, feed.id), ne(feedEntries.platform, "")))
      .orderBy(asc(feedEntries.platform)),
  ]);
  const totalEntries = Number(counted[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalEntries / PAGE_SIZE));
  const requestedPage = options.page ?? 1;
  const page = Math.min(totalPages, Math.max(1, Math.trunc(requestedPage)));
  const offset = (page - 1) * PAGE_SIZE;

  const rows = await db
    .select()
    .from(feedEntries)
    .where(where)
    .orderBy(desc(feedEntries.publishedAt), desc(feedEntries.id))
    .limit(PAGE_SIZE)
    .offset(offset);

  return {
    feed: {
      id: feed.id,
      slug: feed.slug,
      title: feed.title,
      description: feed.description,
    },
    entries: rows.map(serializeEntry),
    totalEntries,
    page,
    pageSize: PAGE_SIZE,
    totalPages,
    query,
    platform,
    platforms: platformRows.map((row) => row.platform),
  };
}

export const createFeedEntry = (
  db: Db,
  session: string,
  input: FeedEntryCreateInput
): Promise<FeedEntryView> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "feed" });
    const feed = await ensureDefaultFeed(tx);

    const url = validateEntryUrl(input.url);
    const title = validateEntryTitle(input.title);
    const channel = validateMaxLength("Channel", input.channel?.trim() ?? "", CHANNEL_MAX);
    const platform = validateMaxLength("Platform", input.platform?.trim() ?? "", PLATFORM_MAX);
    const paid = input.paid ?? false;
    const description = validateMaxLength(
      "Description",
      input.description?.trim() ?? "",
      DESCRIPTION_MAX
    );
    const author = validateMaxLength("Author", input.author?.trim() ?? "", AUTHOR_MAX);
    const categories = validateMaxLength(
      "Categories",
      input.categories?.trim() ?? "",
      CATEGORIES_MAX
    );
    const customGuid = input.guid?.trim() ?? "";
    const guid = validateMaxLength("GUID", customGuid || url, GUID_MAX);
    const guidIsPermalink = customGuid.length === 0;
    const publishedAt = validatePublishedAt(input.publishedAt) ?? new Date();
    const enclosure = validateEnclosure(input);
    const now = new Date();

    try {
      const [created] = await tx
        .insert(feedEntries)
        .values({
          feedId: feed.id,
          guid,
          guidIsPermalink,
          url,
          title,
          channel,
          platform,
          paid,
          description,
          author,
          categories,
          ...enclosure,
          publishedAt,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!created) throw new Error("Failed to create RSS entry.");
      return serializeEntry(created);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "That link or GUID is already in the feed.",
        });
      }
      throw error;
    }
  });

export const updateFeedEntry = (
  db: Db,
  session: string,
  id: number,
  input: FeedEntryUpdateInput
): Promise<FeedEntryView> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "feed" });
    const feed = await ensureDefaultFeed(tx);

    const [existing] = await tx
      .select()
      .from(feedEntries)
      .where(and(eq(feedEntries.id, id), eq(feedEntries.feedId, feed.id)));
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "That entry does not exist." });
    }

    const patch: Partial<typeof feedEntries.$inferInsert> = { updatedAt: new Date() };

    if (input.url !== undefined) {
      const url = validateEntryUrl(input.url);
      patch.url = url;
      if (existing.guidIsPermalink) {
        patch.guid = validateMaxLength("GUID", url, GUID_MAX);
      }
    }
    if (input.title !== undefined) {
      patch.title = validateEntryTitle(input.title);
    }
    if (input.channel !== undefined) {
      patch.channel = validateMaxLength("Channel", input.channel?.trim() ?? "", CHANNEL_MAX);
    }
    if (input.platform !== undefined) {
      patch.platform = validateMaxLength("Platform", input.platform?.trim() ?? "", PLATFORM_MAX);
    }
    if (input.paid !== undefined) {
      patch.paid = input.paid;
    }
    if (input.description !== undefined) {
      patch.description = validateMaxLength(
        "Description",
        input.description?.trim() ?? "",
        DESCRIPTION_MAX
      );
    }
    if (input.author !== undefined) {
      patch.author = validateMaxLength("Author", input.author?.trim() ?? "", AUTHOR_MAX);
    }
    if (input.categories !== undefined) {
      patch.categories = validateMaxLength(
        "Categories",
        input.categories?.trim() ?? "",
        CATEGORIES_MAX
      );
    }
    if (input.publishedAt !== undefined) {
      const parsed = validatePublishedAt(input.publishedAt);
      if (parsed !== undefined) patch.publishedAt = parsed;
    }
    if (
      input.enclosureUrl !== undefined ||
      input.enclosureType !== undefined ||
      input.enclosureLength !== undefined
    ) {
      const enclosure = validateEnclosure({
        enclosureUrl: input.enclosureUrl,
        enclosureType: input.enclosureType,
        enclosureLength: input.enclosureLength,
      });
      patch.enclosureUrl = enclosure.enclosureUrl;
      patch.enclosureType = enclosure.enclosureType;
      patch.enclosureLength = enclosure.enclosureLength;
    }

    try {
      const [updated] = await tx
        .update(feedEntries)
        .set(patch)
        .where(and(eq(feedEntries.id, id), eq(feedEntries.feedId, feed.id)))
        .returning();
      if (!updated) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That entry does not exist." });
      }
      return serializeEntry(updated);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "That link or GUID is already in the feed.",
        });
      }
      throw error;
    }
  });

export const deleteFeedEntry = (db: Db, session: string, id: number): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "feed" });
    const feed = await ensureDefaultFeed(tx);
    const deleted = await tx
      .delete(feedEntries)
      .where(and(eq(feedEntries.id, id), eq(feedEntries.feedId, feed.id)))
      .returning({ id: feedEntries.id });
    if (deleted.length === 0) {
      throw new TRPCError({ code: "NOT_FOUND", message: "That entry does not exist." });
    }
  });

export const rssUrl = (origin: string, token: string) => `${origin}/rss/${token}.xml`;

export async function getRssSubscription(
  db: Db,
  userId: number
): Promise<{ active: boolean; createdAt: string | null }> {
  const [row] = await db
    .select({ createdAt: rssTokens.createdAt })
    .from(rssTokens)
    .where(eq(rssTokens.userId, userId));
  return row
    ? { active: true, createdAt: row.createdAt.toISOString() }
    : { active: false, createdAt: null };
}

export const rotateRssSubscription = (
  db: Db,
  origin: string,
  session: string
): Promise<{ url: string; createdAt: string }> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "read", { type: "feed" });
    const token = newCode();
    const tokenHash = hashCode(token);
    const createdAt = new Date();
    await tx
      .insert(rssTokens)
      .values({ userId: actor.id, tokenHash, createdAt })
      .onConflictDoUpdate({
        target: rssTokens.userId,
        set: { tokenHash, createdAt },
      });
    return { url: rssUrl(origin, token), createdAt: createdAt.toISOString() };
  });

export const revokeRssSubscription = (db: Db, session: string): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    await tx.delete(rssTokens).where(eq(rssTokens.userId, actor.id));
  });

export async function rssFeedForToken(
  db: Db,
  origin: string,
  token: string
): Promise<string | null> {
  const [owner] = await db
    .select(publicColumns)
    .from(rssTokens)
    .innerJoin(users, eq(users.id, rssTokens.userId))
    .where(eq(rssTokens.tokenHash, hashCode(token)));
  if (!owner || !can(owner, "read", { type: "feed" })) return null;

  const feed = await ensureDefaultFeed(db);
  const rows = await db
    .select()
    .from(feedEntries)
    .where(eq(feedEntries.feedId, feed.id))
    .orderBy(desc(feedEntries.publishedAt), desc(feedEntries.id));

  const items = rows
    .filter((row) => can(owner, "read", { type: "feed", id: row.id }))
    .map((row) => {
      const categories = splitCategories(row.categories);
      const enclosure: RssEnclosure | undefined =
        row.enclosureUrl !== null && row.enclosureType !== null && row.enclosureLength !== null
          ? { url: row.enclosureUrl, type: row.enclosureType, length: row.enclosureLength }
          : undefined;
      return {
        title: formatRssTitle(row),
        link: row.url,
        guid: row.guid,
        guidIsPermalink: row.guidIsPermalink,
        pubDate: row.publishedAt,
        description: row.description || undefined,
        author: row.author || undefined,
        categories: categories.length > 0 ? categories : undefined,
        enclosure,
      };
    });

  return renderRssFeed({
    title: feed.title,
    link: `${origin}/feed/`,
    description: feed.description,
    selfLink: rssUrl(origin, token),
    items,
  });
}
