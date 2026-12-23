import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { roles } from "../src/access";

export const role = pgEnum("role", roles);

const id = () => integer().primaryKey().generatedAlwaysAsIdentity();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const expiresAt = () => timestamp("expires_at", { withTimezone: true }).notNull();

export const users = pgTable("users", {
  id: id(),
  /** Always lowercase; the API's validation sees to it. */
  username: text().notNull().unique(),
  displayName: text("display_name").notNull(),
  /** A label such as "Treasurer". It grants nothing. */
  title: text().notNull().default(""),
  role: role().notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: createdAt(),
});

export const sessions = pgTable("sessions", {
  codeHash: text("code_hash").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: expiresAt(),
});

/** One-time links. An invite carries the new account's role, a reset carries the account. */
export const links = pgTable(
  "links",
  {
    codeHash: text("code_hash").primaryKey(),
    role: role(),
    userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** Null for the first admin's invite, which is made on the server. */
    createdBy: integer("created_by").references(() => users.id, { onDelete: "cascade" }),
    expiresAt: expiresAt(),
  },
  (t) => [check("links_invite_or_reset", sql`num_nonnulls(${t.role}, ${t.userId}) = 1`)]
);

/** A log. It copies names and has no foreign keys, so it outlives the accounts in it. */
export const roleChanges = pgTable("role_changes", {
  id: id(),
  userId: integer("user_id").notNull(),
  username: text().notNull(),
  /** Null when the account was created. */
  oldRole: role("old_role"),
  /** Null when the account was removed. */
  newRole: role("new_role"),
  /** Null for the first admin. */
  changedBy: text("changed_by"),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Announcements and optional scheduled events (civil dates/times in America/Los_Angeles). */
export const announcements = pgTable(
  "announcements",
  {
    id: id(),
    title: text().notNull(),
    body: text().notNull(),
    /** Unguessable public-facing share token for /a/<code> Open Graph previews. */
    shareCode: text("share_code").unique(),
    eventDate: text("event_date"),
    endDate: text("end_date"),
    startTime: text("start_time"),
    endTime: text("end_time"),
    location: text().notNull().default(""),
    pinned: boolean().notNull().default(false),
    archived: boolean().notNull().default(false),
    /** Preserves the post if the author's account is removed. */
    authorId: integer("author_id").references(() => users.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("announcements_end_needs_start", sql`${t.endDate} is null or ${t.eventDate} is not null`),
    check(
      "announcements_time_needs_date",
      sql`${t.startTime} is null or ${t.eventDate} is not null`
    ),
    check(
      "announcements_end_time_needs_start",
      sql`${t.endTime} is null or ${t.startTime} is not null`
    ),
    check("announcements_date_order", sql`${t.endDate} is null or ${t.endDate} >= ${t.eventDate}`),
  ]
);

/** One active SHA-256-hashed capability token per user for read-only .ics calendar feeds. */
export const calendarTokens = pgTable("calendar_tokens", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: createdAt(),
});

/** RSS feeds. Only the default Redwood Society feed is exposed in the UI today. */
export const feeds = pgTable("feeds", {
  id: id(),
  slug: text().notNull().unique(),
  title: text().notNull(),
  description: text().notNull().default(""),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Entries belonging to an RSS feed. Uniqueness is scoped to `(feed_id, guid)`. */
export const feedEntries = pgTable(
  "feed_entries",
  {
    id: id(),
    feedId: integer("feed_id")
      .notNull()
      .references(() => feeds.id, { onDelete: "cascade" }),
    guid: text().notNull(),
    guidIsPermalink: boolean("guid_is_permalink").notNull().default(true),
    url: text().notNull(),
    title: text().notNull(),
    channel: text().notNull().default(""),
    platform: text().notNull().default(""),
    paid: boolean().notNull().default(false),
    description: text().notNull().default(""),
    author: text().notNull().default(""),
    categories: text().notNull().default(""),
    enclosureUrl: text("enclosure_url"),
    enclosureType: text("enclosure_type"),
    enclosureLength: integer("enclosure_length"),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("feed_entries_feed_id_guid_idx").on(t.feedId, t.guid),
    index("feed_entries_feed_id_published_at_idx").on(t.feedId, t.publishedAt),
    check(
      "feed_entries_enclosure_complete",
      sql`num_nonnulls(${t.enclosureUrl}, ${t.enclosureType}, ${t.enclosureLength}) in (0, 3)`
    ),
  ]
);

/** One active SHA-256-hashed capability token per user for read-only RSS feeds. */
export const rssTokens = pgTable("rss_tokens", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: createdAt(),
});
