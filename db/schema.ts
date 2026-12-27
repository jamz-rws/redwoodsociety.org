import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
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
export const announcementKinds = ["announcement", "event"] as const;
export const announcementKind = pgEnum("announcement_kind", announcementKinds);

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

/**
 * Announcements and events (civil dates/times in America/Los_Angeles). Only an event has a
 * schedule and a location; an announcement leaves them empty.
 */
export const announcements = pgTable(
  "announcements",
  {
    id: id(),
    kind: announcementKind().notNull().default("announcement"),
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
    check(
      "announcements_event_needs_date",
      sql`${t.kind} <> 'event' or ${t.eventDate} is not null`
    ),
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

/** Local Northern California hangout hubs and OSM points of interest for meetup matching. */
export const meetupPlaces = pgTable(
  "meetup_places",
  {
    id: id(),
    osmKey: text("osm_key").notNull().unique(),
    name: text().notNull(),
    category: text().notNull().default("town"),
    city: text().notNull().default(""),
    lat: doublePrecision().notNull(),
    lon: doublePrecision().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("meetup_places_lat_lon_idx").on(t.lat, t.lon)]
);

/** Ephemeral check-ins for the 2-person hangout pool. Coordinates are rounded and purged on match/expiry. */
export const meetupCheckins = pgTable(
  "meetup_checkins",
  {
    id: id(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lat: doublePrecision().notNull(),
    lon: doublePrecision().notNull(),
    areaLabel: text("area_label").notNull().default(""),
    note: text().notNull().default(""),
    placeId: integer("place_id").references(() => meetupPlaces.id, { onDelete: "set null" }),
    placeName: text("place_name").notNull().default(""),
    placeCity: text("place_city").notNull().default(""),
    placeCategory: text("place_category").notNull().default(""),
    placeLat: doublePrecision("place_lat"),
    placeLon: doublePrecision("place_lon"),
    windowKind: text("window_kind").notNull(),
    maxDriveMinutes: integer("max_drive_minutes").notNull().default(75),
    createdAt: createdAt(),
    expiresAt: expiresAt(),
  },
  (t) => [
    check(
      "meetup_checkins_window_kind",
      sql`${t.windowKind} in ('today', 'this_weekend', 'this_week')`
    ),
    check("meetup_checkins_max_drive_minutes", sql`${t.maxDriveMinutes} between 15 and 180`),
    index("meetup_checkins_user_id_idx").on(t.userId),
  ]
);

/** Two-person ad-hoc meetup matches. Route shapes are cleared once confirmed, cancelled, or expired. */
export const meetupMatches = pgTable(
  "meetup_matches",
  {
    id: id(),
    userAId: integer("user_a_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    userBId: integer("user_b_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text().notNull().default("picking_times"),
    midpointLat: doublePrecision("midpoint_lat"),
    midpointLon: doublePrecision("midpoint_lon"),
    midpointLabel: text("midpoint_label").notNull().default(""),
    placeId: integer("place_id").references(() => meetupPlaces.id, { onDelete: "set null" }),
    placeName: text("place_name").notNull(),
    placeCity: text("place_city").notNull().default(""),
    placeCategory: text("place_category").notNull().default(""),
    placeLat: doublePrecision("place_lat").notNull(),
    placeLon: doublePrecision("place_lon").notNull(),
    driveMinutesA: integer("drive_minutes_a").notNull(),
    driveMinutesB: integer("drive_minutes_b").notNull(),
    routingMode: text("routing_mode").notNull().default("estimated"),
    routeShapeA: text("route_shape_a").notNull().default(""),
    routeShapeB: text("route_shape_b").notNull().default(""),
    overlapGeojson: text("overlap_geojson").notNull().default(""),
    candidatePlacesJson: text("candidate_places_json").notNull().default("[]"),
    noteA: text("note_a").notNull().default(""),
    noteB: text("note_b").notNull().default(""),
    selectedSlotId: integer("selected_slot_id"),
    eventDate: text("event_date"),
    startTime: text("start_time"),
    endTime: text("end_time"),
    archived: boolean().notNull().default(false),
    announcementId: integer("announcement_id").references(() => announcements.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    expiresAt: expiresAt(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  },
  (t) => [
    check("meetup_matches_distinct_users", sql`${t.userAId} <> ${t.userBId}`),
    check(
      "meetup_matches_status",
      sql`${t.status} in ('picking_times', 'confirmed', 'cancelled', 'expired')`
    ),
    check("meetup_matches_routing_mode", sql`${t.routingMode} in ('valhalla', 'estimated')`),
    index("meetup_matches_user_a_id_idx").on(t.userAId),
    index("meetup_matches_user_b_id_idx").on(t.userBId),
    index("meetup_matches_status_idx").on(t.status),
  ]
);

/** Candidate Pacific-time slots offered for a 2-person meetup match. */
export const meetupMatchSlots = pgTable(
  "meetup_match_slots",
  {
    id: id(),
    matchId: integer("match_id")
      .notNull()
      .references(() => meetupMatches.id, { onDelete: "cascade" }),
    eventDate: text("event_date").notNull(),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    userAOk: boolean("user_a_ok").notNull().default(false),
    userBOk: boolean("user_b_ok").notNull().default(false),
  },
  (t) => [
    uniqueIndex("meetup_match_slots_match_date_time_idx").on(t.matchId, t.eventDate, t.startTime),
  ]
);

/** One place suggestion per participant on an active match; either participant can promote a suggestion to the final meetup location. */
export const meetupMatchSuggestions = pgTable(
  "meetup_match_suggestions",
  {
    id: id(),
    matchId: integer("match_id")
      .notNull()
      .references(() => meetupMatches.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    placeId: integer("place_id").references(() => meetupPlaces.id, { onDelete: "set null" }),
    placeName: text("place_name").notNull(),
    placeCity: text("place_city").notNull().default(""),
    placeCategory: text("place_category").notNull().default(""),
    placeLat: doublePrecision("place_lat").notNull(),
    placeLon: doublePrecision("place_lon").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("meetup_match_suggestions_match_user_idx").on(t.matchId, t.userId)]
);

/** Additional members who joined a confirmed meetup after it was posted. */
export const meetupMatchAttendees = pgTable(
  "meetup_match_attendees",
  {
    id: id(),
    matchId: integer("match_id")
      .notNull()
      .references(() => meetupMatches.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    note: text().notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("meetup_match_attendees_match_user_idx").on(t.matchId, t.userId)]
);
