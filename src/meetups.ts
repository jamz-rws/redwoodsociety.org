// Two-person ad-hoc meetup matcher with optional local Valhalla routing.
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, gt, gte, inArray, lt, lte, ne, or } from "drizzle-orm";
import {
  meetupCheckins,
  meetupMatches,
  meetupMatchAttendees,
  meetupMatchSlots,
  meetupMatchSuggestions,
  meetupPlaces,
  users,
} from "../db/schema";
import { can, type Action, type Resource, type Role } from "./access";
import {
  insertAnnouncement,
  setAnnouncementArchivedRow,
  syncAnnouncementRow,
  validateSchedule,
  type AnnouncementInput,
} from "./announcements";
import { requireUser } from "./auth";
import { oneAtATime, type Db, type Tx } from "./database";
import {
  decodeValhallaShape,
  estimateDriveMinutes,
  haversineKm,
  midpoint,
  midpointAlongCoords,
  roundCoord,
  type GeoJsonLngLat,
  type LatLon,
  type RoutingEngine,
} from "./valhalla";

export const WINDOW_KINDS = ["today", "this_weekend", "this_week"] as const;
export type WindowKind = (typeof WINDOW_KINDS)[number];

export const VENUE_CATEGORIES = [
  "restaurant",
  "cafe",
  "pub",
  "bar",
  "brewery",
  "biergarten",
  "winery",
  "ice_cream",
  "park",
  "garden",
  "museum",
  "viewpoint",
  "picnic_site",
] as const;

export const ALLOWED_VENUE_SET = new Set<string>(VENUE_CATEGORIES);
export const RANGE_MILES_OPTIONS = [5, 10, 15, 25] as const;
const KM_PER_MILE = 1.60934;

export const NEARBY_FILTERS = ["all", "food", "cafe", "drinks", "park"] as const;
export type NearbyFilter = (typeof NEARBY_FILTERS)[number];

const FILTER_CATEGORIES: Record<Exclude<NearbyFilter, "all">, readonly string[]> = {
  food: ["restaurant", "ice_cream"],
  cafe: ["cafe"],
  drinks: ["pub", "bar", "brewery", "biergarten", "winery"],
  park: ["park", "garden", "viewpoint", "picnic_site", "museum"],
};

export type NearbyPlaceView = {
  id: number;
  name: string;
  category: string;
  city: string;
  lat: number;
  lon: number;
  distanceMiles: number;
};

export const AREA_LABEL_MAX = 80;
export const NOTE_MAX = 200;
export const CUSTOM_PLACE_MAX = 120;
export const MIN_DRIVE_MINUTES = 15;
export const MAX_DRIVE_MINUTES = 180;
export const MAX_OPEN_CHECKINS_PER_USER = 5;
export const MAX_ACTIVE_MATCHES_PER_USER = 10;

const MIN_LAT = 32.5;
const MAX_LAT = 42.5;
const MIN_LON = -124.6;
const MAX_LON = -114.0;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export type MeetupPlaceCandidate = {
  id: number | null;
  name: string;
  city: string;
  category: string;
  lat: number;
  lon: number;
  driveMinutesA: number;
  driveMinutesB: number;
};

export type PublicMeetupCandidate = {
  id: number | null;
  name: string;
  city: string;
  category: string;
  lat: number;
  lon: number;
  myDriveMinutes: number;
  partnerDriveMinutes: number;
};

export type MeetupSlotView = {
  id: number;
  eventDate: string;
  startTime: string;
  endTime: string;
  myOk: boolean;
  partnerOk: boolean;
};

export type MeetupSuggestionView = {
  id: number;
  byMe: boolean;
  authorName: string;
  placeId: number | null;
  placeName: string;
  placeCity: string;
  placeCategory: string;
  placeLat: number;
  placeLon: number;
};

export type ActiveMatchView = {
  id: number;
  partnerName: string;
  partnerTitle: string;
  myNote: string;
  partnerNote: string;
  status: "picking_times";
  midpointLat: number;
  midpointLon: number;
  midpointLabel: string;
  placeSelected: boolean;
  placeId: number | null;
  placeName: string;
  placeCity: string;
  placeCategory: string;
  placeLat: number;
  placeLon: number;
  myDriveMinutes: number;
  partnerDriveMinutes: number;
  routingMode: "valhalla" | "estimated";
  /** Caller's own route only; partner's route and start coordinates are never exposed. */
  myRouteCoords: GeoJsonLngLat[];
  candidates: PublicMeetupCandidate[];
  suggestions: MeetupSuggestionView[];
  slots: MeetupSlotView[];
  expiresAt: string;
};

export type ConfirmedMeetupAttendeeView = {
  userId: number;
  displayName: string;
  title: string;
  note: string;
  isOrganizer: boolean;
};

export type ConfirmedMeetupView = {
  id: number;
  placeId: number | null;
  placeName: string;
  placeCity: string;
  placeCategory: string;
  placeLat: number;
  placeLon: number;
  eventDate: string | null;
  startTime: string | null;
  endTime: string | null;
  announcementId: number | null;
  archived: boolean;
  isPast: boolean;
  confirmedAt: string;
  attendees: ConfirmedMeetupAttendeeView[];
  iAmAttending: boolean;
  canLeave: boolean;
  canEdit: boolean;
  myNote: string;
};

export type MeetupCheckinView = {
  id: number;
  lat: number;
  lon: number;
  areaLabel: string;
  note: string;
  placeId: number | null;
  placeName: string;
  placeCity: string;
  placeCategory: string;
  placeLat: number | null;
  placeLon: number | null;
  windowKind: WindowKind;
  maxDriveMinutes: number;
  expiresAt: string;
};

export type MeetupStateView = {
  myCheckins: MeetupCheckinView[];
  poolCount: number;
  activeMatches: ActiveMatchView[];
  confirmedMeetups: ConfirmedMeetupView[];
};

export type UpdateConfirmedMeetupInput = {
  matchId: number;
  eventDate: string;
  startTime: string;
  endTime: string | null;
  note?: string;
  placeId?: number;
  customPlace?: { name: string; lat: number; lon: number; category?: string; city?: string };
};

export type PendingMeetupSummary = {
  matchId: number;
  partnerName: string;
  midpointLabel: string;
  placeSelected: boolean;
  placeName: string;
  placeCity: string;
  myPickedCount: number;
  partnerPickedCount: number;
};

export type JoinPoolInput = {
  lat: number;
  lon: number;
  areaLabel?: string;
  note?: string;
  windowKind: WindowKind;
  maxDriveMinutes: number;
  placeId?: number;
  customPlace?: { name: string; lat: number; lon: number; category?: string; city?: string };
};

type PreferredPlace = {
  id: number | null;
  name: string;
  city: string;
  category: string;
  lat: number;
  lon: number;
};

export type UpdateCheckinInput = JoinPoolInput & { checkinId: number };

export type SuggestPlaceInput = {
  matchId: number;
  placeId?: number;
  customPlace?: { name: string; lat: number; lon: number; category?: string; city?: string };
};

export type MeetupPlaceImport = {
  osmKey: string;
  name: string;
  category?: string;
  city?: string;
  lat: number;
  lon: number;
};

const badRequest = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });

function authorize(actor: { id: number; role: Role }, action: Action, resource: Resource): void {
  if (!can(actor, action, resource)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Your account can't do that." });
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

function assertCaliforniaCoords(lat: number, lon: number): void {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < MIN_LAT ||
    lat > MAX_LAT ||
    lon < MIN_LON ||
    lon > MAX_LON
  ) {
    throw badRequest("Pick a spot inside California.");
  }
}

function pacificNowParts(now: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  weekday: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(now);
  const num = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const wk = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: num("year"),
    month: num("month"),
    day: num("day"),
    hour: num("hour"),
    weekday: weekdayMap[wk] ?? 0,
  };
}

function addCivilDays(isoDate: string, days: number): string {
  const [y = 1970, m = 1, d = 1] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function dayOfWeek(isoDate: string): number {
  const [y = 1970, m = 1, d = 1] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function checkinExpiry(windowKind: WindowKind, now: Date = new Date()): Date {
  if (windowKind === "today") return new Date(now.getTime() + 12 * HOUR_MS);
  if (windowKind === "this_weekend") {
    const { weekday } = pacificNowParts(now);
    const daysToSunday = (7 - weekday) % 7;
    const ms = Math.max(12, daysToSunday * 24 + 24) * HOUR_MS;
    return new Date(now.getTime() + Math.min(ms, 7 * DAY_MS));
  }
  return new Date(now.getTime() + 7 * DAY_MS);
}

export type SlotSpec = { eventDate: string; startTime: string; endTime: string };

/** Generates 6–8 upcoming 2-hour Pacific-time slots covering the narrower hangout window. */
export function generateCandidateSlots(
  windowA: WindowKind,
  windowB: WindowKind,
  now: Date = new Date()
): SlotSpec[] {
  const priority: Record<WindowKind, number> = {
    today: 0,
    this_weekend: 1,
    this_week: 2,
  };
  const effective = priority[windowA] <= priority[windowB] ? windowA : windowB;
  const { year, month, day, hour } = pacificNowParts(now);
  const todayIso = `${year}-${pad(month)}-${pad(day)}`;
  const slots: SlotSpec[] = [];

  const pushIfFuture = (eventDate: string, startHour: number) => {
    if (eventDate === todayIso && startHour <= hour + 1) return;
    slots.push({
      eventDate,
      startTime: `${pad(startHour)}:00`,
      endTime: `${pad(startHour + 2)}:00`,
    });
  };

  if (effective === "today") {
    for (const h of [10, 12, 14, 16, 18, 20]) pushIfFuture(todayIso, h);
    if (slots.length < 4) {
      const tomorrow = addCivilDays(todayIso, 1);
      for (const h of [10, 13, 16, 19]) pushIfFuture(tomorrow, h);
    }
    return slots.slice(0, 8);
  }

  if (effective === "this_weekend") {
    for (let offset = 0; offset <= 7 && slots.length < 8; offset++) {
      const iso = addCivilDays(todayIso, offset);
      const dow = dayOfWeek(iso);
      if (dow === 6 || dow === 0) {
        for (const h of [10, 13, 16, 19]) {
          if (slots.length < 8) pushIfFuture(iso, h);
        }
      }
    }
    return slots.slice(0, 8);
  }

  for (let offset = 0; offset <= 6 && slots.length < 8; offset++) {
    const iso = addCivilDays(todayIso, offset);
    const dow = dayOfWeek(iso);
    const hours = dow === 0 || dow === 6 ? [11, 16] : [18];
    for (const h of hours) {
      if (slots.length < 8) pushIfFuture(iso, h);
    }
  }
  return slots.slice(0, 8);
}

function matchExpiry(slots: SlotSpec[], now: Date): Date {
  const defaultExp = now.getTime() + 72 * HOUR_MS;
  const last = slots.at(-1);
  if (!last) return new Date(defaultExp);
  const [y = 1970, m = 1, d = 1] = last.eventDate.split("-").map(Number);
  const [hh = 20] = last.endTime.split(":").map(Number);
  // Rough UTC ceiling (+8h accounts for PST offset) so slots remain clickable until past.
  const lastEndMs = Date.UTC(y, m - 1, d, hh + 8, 0, 0);
  const bounded = Math.min(defaultExp, Math.max(now.getTime() + 12 * HOUR_MS, lastEndMs));
  return new Date(bounded);
}

async function purgeExpired(tx: Tx, now: Date): Promise<void> {
  await tx.delete(meetupCheckins).where(lt(meetupCheckins.expiresAt, now));
  await tx
    .update(meetupMatches)
    .set({
      status: "expired",
      routeShapeA: "",
      routeShapeB: "",
      overlapGeojson: "",
    })
    .where(and(eq(meetupMatches.status, "picking_times"), lt(meetupMatches.expiresAt, now)));
}

export type PlaceRow = typeof meetupPlaces.$inferSelect;

export function scoreCandidate(
  driveMinutesA: number,
  driveMinutesB: number,
  category: string
): number {
  const poiBonus = category && category !== "town" ? -4 : 0;
  return (
    Math.max(driveMinutesA, driveMinutesB) * 1.4 +
    (driveMinutesA + driveMinutesB) * 0.5 +
    Math.abs(driveMinutesA - driveMinutesB) * 0.6 +
    poiBonus
  );
}

export function pickClosestPlaces(center: LatLon, places: PlaceRow[], limit = 20): PlaceRow[] {
  return [...places]
    .sort((a, b) => haversineKm(center, a) - haversineKm(center, b))
    .slice(0, limit);
}

type MatchPlan = {
  midpointLat: number;
  midpointLon: number;
  midpointLabel: string;
  selectedPlace: PreferredPlace | null;
  driveMinutesA: number;
  driveMinutesB: number;
  routingMode: "valhalla" | "estimated";
  routeShapeA: string;
  routeShapeB: string;
};

const roundPoiCoord = (value: number) => Math.round(value * 1e5) / 1e5;

async function resolvePreferredPlace(
  db: Db,
  input: Pick<JoinPoolInput, "placeId" | "customPlace">
): Promise<PreferredPlace | null> {
  if (input.customPlace !== undefined) {
    assertCaliforniaCoords(input.customPlace.lat, input.customPlace.lon);
    const name = input.customPlace.name.trim();
    if (!name) throw badRequest("Enter a name for the custom spot.");
    return {
      id: null,
      name: name.slice(0, CUSTOM_PLACE_MAX),
      city: (input.customPlace.city ?? "").trim().slice(0, AREA_LABEL_MAX),
      category: (input.customPlace.category ?? "spot").trim() || "spot",
      lat: roundPoiCoord(input.customPlace.lat),
      lon: roundPoiCoord(input.customPlace.lon),
    };
  }
  if (input.placeId !== undefined) {
    const [dbPlace] = await db
      .select()
      .from(meetupPlaces)
      .where(eq(meetupPlaces.id, input.placeId));
    if (!dbPlace) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That suggested place is not available.",
      });
    }
    return {
      id: dbPlace.id,
      name: dbPlace.name,
      city: dbPlace.city,
      category: dbPlace.category,
      lat: dbPlace.lat,
      lon: dbPlace.lon,
    };
  }
  return null;
}

function preferredFromCheckin(row: typeof meetupCheckins.$inferSelect): PreferredPlace | null {
  if (!row.placeName.trim() || row.placeLat === null || row.placeLon === null) return null;
  return {
    id: row.placeId,
    name: row.placeName,
    city: row.placeCity,
    category: row.placeCategory || "spot",
    lat: row.placeLat,
    lon: row.placeLon,
  };
}

function samePlace(a: PreferredPlace, b: PreferredPlace): boolean {
  if (a.id !== null && b.id !== null && a.id === b.id) return true;
  return a.name.trim().toLowerCase() === b.name.trim().toLowerCase() && haversineKm(a, b) < 0.2;
}

async function routePairToTarget(
  a: LatLon & { maxDriveMinutes: number },
  b: LatLon & { maxDriveMinutes: number },
  target: LatLon,
  routing: RoutingEngine | null
): Promise<{
  driveMinutesA: number;
  driveMinutesB: number;
  routingMode: "valhalla" | "estimated";
  routeShapeA: string;
  routeShapeB: string;
} | null> {
  let driveMinutesA = estimateDriveMinutes(a, target);
  let driveMinutesB = estimateDriveMinutes(b, target);
  let routeShapeA = "";
  let routeShapeB = "";
  let routingMode: "valhalla" | "estimated" = "estimated";

  if (routing) {
    const [routeA, routeB] = await Promise.all([
      routing.route(a, target),
      routing.route(b, target),
    ]);
    if (routeA && routeB) {
      routeShapeA = routeA.shape;
      routeShapeB = routeB.shape;
      driveMinutesA = routeA.durationMinutes;
      driveMinutesB = routeB.durationMinutes;
      routingMode = "valhalla";
    }
  }

  if (driveMinutesA > a.maxDriveMinutes * 1.15 || driveMinutesB > b.maxDriveMinutes * 1.15) {
    return null;
  }
  return { driveMinutesA, driveMinutesB, routingMode, routeShapeA, routeShapeB };
}

async function computeMatchPlan(
  a: LatLon & { maxDriveMinutes: number },
  b: LatLon & { maxDriveMinutes: number },
  places: PlaceRow[],
  routing: RoutingEngine | null,
  preferredA: PreferredPlace | null = null,
  preferredB: PreferredPlace | null = null
): Promise<MatchPlan | null> {
  const directRoute = routing ? await routing.route(a, b) : null;
  const directMinutes = directRoute ? directRoute.durationMinutes : estimateDriveMinutes(a, b);
  const limit = Math.min(a.maxDriveMinutes, b.maxDriveMinutes) * 1.15;
  if (directMinutes / 2 > limit) return null;

  const roadCoords = directRoute ? decodeValhallaShape(directRoute.shape) : [];
  const center = midpointAlongCoords(roadCoords) ?? midpoint(a, b);

  // Label the common meeting area using the nearest town (or nearby place's city).
  const towns = places.filter((p) => p.category === "town");
  const nearestTown = pickClosestPlaces(center, towns, 1)[0];
  const nearestAny = nearestTown ?? pickClosestPlaces(center, places, 1)[0];
  const midpointLabel =
    nearestTown?.name || nearestAny?.city || nearestAny?.name || "Northern California";

  // Only auto-promote when both members proposed the exact same spot; otherwise keep suggestions for explicit promotion.
  const proposed =
    preferredA && preferredB && samePlace(preferredA, preferredB) ? preferredA : null;

  if (proposed) {
    const routedToSpot = await routePairToTarget(a, b, proposed, routing);
    if (routedToSpot) {
      return {
        midpointLat: center.lat,
        midpointLon: center.lon,
        midpointLabel,
        selectedPlace: proposed,
        ...routedToSpot,
      };
    }
  }

  const routedToCenter = await routePairToTarget(a, b, center, routing);
  if (!routedToCenter) return null;

  return {
    midpointLat: center.lat,
    midpointLon: center.lon,
    midpointLabel,
    selectedPlace: null,
    ...routedToCenter,
  };
}

function parseCandidates(raw: string): MeetupPlaceCandidate[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as MeetupPlaceCandidate[]) : [];
  } catch {
    return [];
  }
}

function formatLocation(name: string, city: string): string {
  if (!city) return name;
  return name.toLowerCase().includes(city.toLowerCase()) ? name : `${name}, ${city}`;
}

function todayPacificIso(now: Date): string {
  const { year, month, day } = pacificNowParts(now);
  return `${year}-${pad(month)}-${pad(day)}`;
}

function formatNames(names: string[]): string {
  if (names.length === 0) return "Members";
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;
}

function buildMeetupAnnouncement(
  match: Pick<
    typeof meetupMatches.$inferSelect,
    "placeName" | "placeCity" | "eventDate" | "startTime" | "endTime"
  >,
  participants: { displayName: string; note: string }[]
): AnnouncementInput {
  const location = formatLocation(match.placeName, match.placeCity);
  const title = `Meetup: ${match.placeName}`.slice(0, 120);
  const names = participants.map((p) => p.displayName);
  const withNotes = participants.filter((p) => p.note.trim().length > 0);
  const bodyParts = [
    `${formatNames(names)} are meeting up at ${location}.`,
    ...(withNotes.length > 0
      ? [`Notes: ${withNotes.map((p) => `${p.displayName}: ${p.note.trim()}`).join(" · ")}`]
      : []),
    "Stop by or join in on the Meetups page if you are nearby!",
  ];
  return {
    kind: "event",
    title,
    body: bodyParts.join("\n\n"),
    eventDate: match.eventDate,
    endDate: null,
    startTime: match.startTime,
    endTime: match.endTime,
    location: location.slice(0, 120),
  };
}

async function loadMeetupParticipants(
  tx: Tx,
  match: Pick<typeof meetupMatches.$inferSelect, "id" | "userAId" | "userBId" | "noteA" | "noteB">
): Promise<{ displayName: string; note: string }[]> {
  const extraRows = await tx
    .select({ userId: meetupMatchAttendees.userId, note: meetupMatchAttendees.note })
    .from(meetupMatchAttendees)
    .where(eq(meetupMatchAttendees.matchId, match.id))
    .orderBy(asc(meetupMatchAttendees.createdAt), asc(meetupMatchAttendees.id));
  const ids = Array.from(
    new Set([match.userAId, match.userBId, ...extraRows.map((r) => r.userId)])
  );
  const userRows = await tx
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(inArray(users.id, ids));
  const byId = new Map(userRows.map((u) => [u.id, u.displayName]));
  return [
    { displayName: byId.get(match.userAId) ?? "Member", note: match.noteA },
    { displayName: byId.get(match.userBId) ?? "Member", note: match.noteB },
    ...extraRows.map((r) => ({ displayName: byId.get(r.userId) ?? "Member", note: r.note })),
  ];
}

async function syncMeetupAnnouncement(
  tx: Tx,
  match: typeof meetupMatches.$inferSelect
): Promise<void> {
  if (match.announcementId === null) return;
  const participants = await loadMeetupParticipants(tx, match);
  await syncAnnouncementRow(tx, match.announcementId, buildMeetupAnnouncement(match, participants));
}

export async function getMeetupState(
  db: Db,
  actor: { id: number; role: Role },
  includeArchived = false,
  now: Date = new Date()
): Promise<MeetupStateView> {
  authorize(actor, "read", { type: "meetups" });
  await oneAtATime(db, (tx) => purgeExpired(tx, now));

  const myCheckinRows = await db
    .select()
    .from(meetupCheckins)
    .where(and(eq(meetupCheckins.userId, actor.id), gt(meetupCheckins.expiresAt, now)))
    .orderBy(asc(meetupCheckins.createdAt), asc(meetupCheckins.id));
  const poolRows = await db
    .select({ userId: meetupCheckins.userId })
    .from(meetupCheckins)
    .where(gt(meetupCheckins.expiresAt, now));
  const poolCount = new Set(poolRows.map((r) => r.userId)).size;

  const [activeRows, confirmedRows] = await Promise.all([
    db
      .select()
      .from(meetupMatches)
      .where(
        and(
          eq(meetupMatches.status, "picking_times"),
          or(eq(meetupMatches.userAId, actor.id), eq(meetupMatches.userBId, actor.id))
        )
      )
      .orderBy(desc(meetupMatches.createdAt), desc(meetupMatches.id)),
    db
      .select()
      .from(meetupMatches)
      .where(
        includeArchived
          ? eq(meetupMatches.status, "confirmed")
          : and(eq(meetupMatches.status, "confirmed"), eq(meetupMatches.archived, false))
      )
      .orderBy(desc(meetupMatches.confirmedAt), desc(meetupMatches.id)),
  ]);

  const confirmedIds = confirmedRows.map((m) => m.id);
  const allConfirmedAttendees =
    confirmedIds.length === 0
      ? []
      : await db
          .select()
          .from(meetupMatchAttendees)
          .where(inArray(meetupMatchAttendees.matchId, confirmedIds))
          .orderBy(asc(meetupMatchAttendees.createdAt), asc(meetupMatchAttendees.id));
  const attendeesByMatchId = new Map<number, (typeof meetupMatchAttendees.$inferSelect)[]>();
  for (const attendee of allConfirmedAttendees) {
    const list = attendeesByMatchId.get(attendee.matchId);
    if (list) list.push(attendee);
    else attendeesByMatchId.set(attendee.matchId, [attendee]);
  }

  const fallbackSlotIds = confirmedRows
    .filter((m) => m.eventDate === null && m.selectedSlotId !== null)
    .map((m) => m.selectedSlotId!);
  const fallbackSlots =
    fallbackSlotIds.length === 0
      ? []
      : await db
          .select()
          .from(meetupMatchSlots)
          .where(inArray(meetupMatchSlots.id, fallbackSlotIds));
  const fallbackSlotById = new Map(fallbackSlots.map((s) => [s.id, s]));

  const userIds = Array.from(
    new Set([
      ...activeRows.map((m) => (m.userAId === actor.id ? m.userBId : m.userAId)),
      ...confirmedRows.flatMap((m) => [m.userAId, m.userBId]),
      ...allConfirmedAttendees.map((a) => a.userId),
    ])
  );
  const userRows =
    userIds.length === 0
      ? []
      : await db
          .select({ id: users.id, displayName: users.displayName, title: users.title })
          .from(users)
          .where(inArray(users.id, userIds));
  const userById = new Map(userRows.map((u) => [u.id, u]));

  const activeIds = activeRows.map((m) => m.id);
  const [allActiveSlots, allActiveSuggestions] =
    activeIds.length === 0
      ? [[], []]
      : await Promise.all([
          db
            .select()
            .from(meetupMatchSlots)
            .where(inArray(meetupMatchSlots.matchId, activeIds))
            .orderBy(asc(meetupMatchSlots.eventDate), asc(meetupMatchSlots.startTime)),
          db
            .select()
            .from(meetupMatchSuggestions)
            .where(inArray(meetupMatchSuggestions.matchId, activeIds))
            .orderBy(asc(meetupMatchSuggestions.createdAt), asc(meetupMatchSuggestions.id)),
        ]);
  const slotsByMatchId = new Map<number, (typeof meetupMatchSlots.$inferSelect)[]>();
  for (const slot of allActiveSlots) {
    const list = slotsByMatchId.get(slot.matchId);
    if (list) list.push(slot);
    else slotsByMatchId.set(slot.matchId, [slot]);
  }
  const suggestionsByMatchId = new Map<number, (typeof meetupMatchSuggestions.$inferSelect)[]>();
  for (const suggestion of allActiveSuggestions) {
    const list = suggestionsByMatchId.get(suggestion.matchId);
    if (list) list.push(suggestion);
    else suggestionsByMatchId.set(suggestion.matchId, [suggestion]);
  }

  const activeMatches: ActiveMatchView[] = activeRows.map((activeRow) => {
    const isA = activeRow.userAId === actor.id;
    const partner = userById.get(isA ? activeRow.userBId : activeRow.userAId);
    const slotRows = slotsByMatchId.get(activeRow.id) ?? [];
    const suggestionRows = suggestionsByMatchId.get(activeRow.id) ?? [];

    return {
      id: activeRow.id,
      partnerName: partner?.displayName ?? "Member",
      partnerTitle: partner?.title ?? "",
      myNote: isA ? activeRow.noteA : activeRow.noteB,
      partnerNote: isA ? activeRow.noteB : activeRow.noteA,
      status: "picking_times",
      midpointLat: activeRow.midpointLat ?? activeRow.placeLat,
      midpointLon: activeRow.midpointLon ?? activeRow.placeLon,
      midpointLabel: activeRow.midpointLabel || activeRow.placeCity || "Northern California",
      placeSelected: activeRow.placeName.trim().length > 0,
      placeId: activeRow.placeId,
      placeName: activeRow.placeName,
      placeCity: activeRow.placeCity,
      placeCategory: activeRow.placeCategory,
      placeLat: activeRow.placeLat,
      placeLon: activeRow.placeLon,
      myDriveMinutes: isA ? activeRow.driveMinutesA : activeRow.driveMinutesB,
      partnerDriveMinutes: isA ? activeRow.driveMinutesB : activeRow.driveMinutesA,
      routingMode: activeRow.routingMode === "valhalla" ? "valhalla" : "estimated",
      myRouteCoords: decodeValhallaShape(isA ? activeRow.routeShapeA : activeRow.routeShapeB),
      candidates: parseCandidates(activeRow.candidatePlacesJson).map((c) => ({
        id: c.id,
        name: c.name,
        city: c.city,
        category: c.category,
        lat: c.lat,
        lon: c.lon,
        myDriveMinutes: isA ? c.driveMinutesA : c.driveMinutesB,
        partnerDriveMinutes: isA ? c.driveMinutesB : c.driveMinutesA,
      })),
      suggestions: suggestionRows.map((s) => ({
        id: s.id,
        byMe: s.userId === actor.id,
        authorName: s.userId === actor.id ? "You" : (partner?.displayName ?? "Member"),
        placeId: s.placeId,
        placeName: s.placeName,
        placeCity: s.placeCity,
        placeCategory: s.placeCategory,
        placeLat: s.placeLat,
        placeLon: s.placeLon,
      })),
      slots: slotRows.map((s) => ({
        id: s.id,
        eventDate: s.eventDate,
        startTime: s.startTime,
        endTime: s.endTime,
        myOk: isA ? s.userAOk : s.userBOk,
        partnerOk: isA ? s.userBOk : s.userAOk,
      })),
      expiresAt: activeRow.expiresAt.toISOString(),
    };
  });

  const today = todayPacificIso(now);
  const canManageAny = actor.role === "leadership" || actor.role === "admin";
  const allConfirmed: ConfirmedMeetupView[] = confirmedRows.map((m) => {
    const slot =
      m.eventDate === null && m.selectedSlotId !== null
        ? fallbackSlotById.get(m.selectedSlotId)
        : undefined;
    const eventDate = m.eventDate ?? slot?.eventDate ?? null;
    const startTime = m.startTime ?? slot?.startTime ?? null;
    const endTime = m.endTime ?? slot?.endTime ?? null;
    const isPast = eventDate !== null && eventDate < today;
    const extras = attendeesByMatchId.get(m.id) ?? [];
    const userA = userById.get(m.userAId);
    const userB = userById.get(m.userBId);
    const attendees: ConfirmedMeetupAttendeeView[] = [
      {
        userId: m.userAId,
        displayName: userA?.displayName ?? "Member",
        title: userA?.title ?? "",
        note: m.noteA,
        isOrganizer: true,
      },
      {
        userId: m.userBId,
        displayName: userB?.displayName ?? "Member",
        title: userB?.title ?? "",
        note: m.noteB,
        isOrganizer: true,
      },
      ...extras.map((extra) => {
        const u = userById.get(extra.userId);
        return {
          userId: extra.userId,
          displayName: u?.displayName ?? "Member",
          title: u?.title ?? "",
          note: extra.note,
          isOrganizer: false,
        };
      }),
    ];
    const isOrganizer = actor.id === m.userAId || actor.id === m.userBId;
    const myExtra = extras.find((e) => e.userId === actor.id);
    const iAmAttending = isOrganizer || myExtra !== undefined;
    const myNote =
      actor.id === m.userAId ? m.noteA : actor.id === m.userBId ? m.noteB : (myExtra?.note ?? "");
    return {
      id: m.id,
      placeId: m.placeId,
      placeName: m.placeName,
      placeCity: m.placeCity,
      placeCategory: m.placeCategory,
      placeLat: m.placeLat,
      placeLon: m.placeLon,
      eventDate,
      startTime,
      endTime,
      announcementId: m.announcementId,
      archived: m.archived,
      isPast,
      confirmedAt: (m.confirmedAt ?? m.createdAt).toISOString(),
      attendees,
      iAmAttending,
      canLeave: !isOrganizer && myExtra !== undefined && !m.archived && !isPast,
      canEdit: iAmAttending || canManageAny,
      myNote,
    };
  });

  const upcoming = allConfirmed
    .filter((m) => !m.archived && !m.isPast)
    .sort((a, b) =>
      `${a.eventDate ?? "9999-99-99"} ${a.startTime ?? "99:99"}`.localeCompare(
        `${b.eventDate ?? "9999-99-99"} ${b.startTime ?? "99:99"}`
      )
    );
  const past = allConfirmed.filter((m) => !m.archived && m.isPast && m.iAmAttending).slice(0, 15);
  const archived = includeArchived ? allConfirmed.filter((m) => m.archived).slice(0, 25) : [];

  return {
    myCheckins: myCheckinRows.map((row) => ({
      id: row.id,
      lat: row.lat,
      lon: row.lon,
      areaLabel: row.areaLabel,
      note: row.note,
      placeId: row.placeId,
      placeName: row.placeName,
      placeCity: row.placeCity,
      placeCategory: row.placeCategory,
      placeLat: row.placeLat,
      placeLon: row.placeLon,
      windowKind: row.windowKind as WindowKind,
      maxDriveMinutes: row.maxDriveMinutes,
      expiresAt: row.expiresAt.toISOString(),
    })),
    poolCount,
    activeMatches,
    confirmedMeetups: [...upcoming, ...past, ...archived],
  };
}

export async function getPendingMeetupSummary(
  db: Db,
  actor: { id: number; role: Role },
  now: Date = new Date()
): Promise<PendingMeetupSummary[]> {
  if (!can(actor, "read", { type: "meetups" })) return [];
  await oneAtATime(db, (tx) => purgeExpired(tx, now));

  const matches = await db
    .select()
    .from(meetupMatches)
    .where(
      and(
        eq(meetupMatches.status, "picking_times"),
        or(eq(meetupMatches.userAId, actor.id), eq(meetupMatches.userBId, actor.id))
      )
    )
    .orderBy(desc(meetupMatches.createdAt), desc(meetupMatches.id));
  if (matches.length === 0) return [];

  const partnerIds = Array.from(
    new Set(matches.map((m) => (m.userAId === actor.id ? m.userBId : m.userAId)))
  );
  const partnerRows = await db
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(inArray(users.id, partnerIds));
  const partnerById = new Map(partnerRows.map((p) => [p.id, p]));

  const slots = await db
    .select()
    .from(meetupMatchSlots)
    .where(
      inArray(
        meetupMatchSlots.matchId,
        matches.map((m) => m.id)
      )
    );
  const slotsByMatchId = new Map<number, (typeof meetupMatchSlots.$inferSelect)[]>();
  for (const slot of slots) {
    const list = slotsByMatchId.get(slot.matchId);
    if (list) list.push(slot);
    else slotsByMatchId.set(slot.matchId, [slot]);
  }

  return matches.map((match) => {
    const isA = match.userAId === actor.id;
    const partner = partnerById.get(isA ? match.userBId : match.userAId);
    const matchSlots = slotsByMatchId.get(match.id) ?? [];
    return {
      matchId: match.id,
      partnerName: partner?.displayName ?? "Member",
      midpointLabel: match.midpointLabel || match.placeCity || "Northern California",
      placeSelected: match.placeName.trim().length > 0,
      placeName: match.placeName,
      placeCity: match.placeCity,
      myPickedCount: matchSlots.filter((s) => (isA ? s.userAOk : s.userBOk)).length,
      partnerPickedCount: matchSlots.filter((s) => (isA ? s.userBOk : s.userAOk)).length,
    };
  });
}

async function findMatchCandidate(
  db: Db,
  actorId: number,
  existingPartnerIds: Set<number>,
  lat: number,
  lon: number,
  maxDriveMinutes: number,
  preferredPlace: PreferredPlace | null,
  routing: RoutingEngine | null,
  now: Date
): Promise<{ partner: typeof meetupCheckins.$inferSelect; plan: MatchPlan } | null> {
  const waitingRows = await db
    .select()
    .from(meetupCheckins)
    .where(and(ne(meetupCheckins.userId, actorId), gt(meetupCheckins.expiresAt, now)))
    .orderBy(asc(meetupCheckins.createdAt), asc(meetupCheckins.id));

  const activeUsersRows = await db
    .select({ a: meetupMatches.userAId, b: meetupMatches.userBId })
    .from(meetupMatches)
    .where(eq(meetupMatches.status, "picking_times"));
  const activeCountByUser = new Map<number, number>();
  for (const row of activeUsersRows) {
    activeCountByUser.set(row.a, (activeCountByUser.get(row.a) ?? 0) + 1);
    activeCountByUser.set(row.b, (activeCountByUser.get(row.b) ?? 0) + 1);
  }
  const availablePartners = waitingRows.filter(
    (row) => (activeCountByUser.get(row.userId) ?? 0) < MAX_ACTIVE_MATCHES_PER_USER
  );
  // Prefer partners without an existing active match, preserving FIFO order within each group.
  const eligiblePartners = [
    ...availablePartners.filter((row) => !existingPartnerIds.has(row.userId)),
    ...availablePartners.filter((row) => existingPartnerIds.has(row.userId)),
  ];

  if (eligiblePartners.length === 0) return null;
  const places = await db.select().from(meetupPlaces);
  for (const partner of eligiblePartners) {
    const candidatePlan = await computeMatchPlan(
      { lat: partner.lat, lon: partner.lon, maxDriveMinutes: partner.maxDriveMinutes },
      { lat, lon, maxDriveMinutes },
      places,
      routing,
      preferredFromCheckin(partner),
      preferredPlace
    );
    if (candidatePlan) return { partner, plan: candidatePlan };
  }
  return null;
}

async function insertMatchWithSlotsAndSuggestions(
  tx: Tx,
  stillWaiting: typeof meetupCheckins.$inferSelect,
  currentUserId: number,
  inputWindow: WindowKind,
  inputNote: string,
  preferredB: PreferredPlace | null,
  plan: MatchPlan,
  now: Date
): Promise<number> {
  const slots = generateCandidateSlots(stillWaiting.windowKind as WindowKind, inputWindow, now);
  const chosen = plan.selectedPlace;
  const [match] = await tx
    .insert(meetupMatches)
    .values({
      userAId: stillWaiting.userId,
      userBId: currentUserId,
      status: "picking_times",
      midpointLat: plan.midpointLat,
      midpointLon: plan.midpointLon,
      midpointLabel: plan.midpointLabel,
      placeId: chosen?.id ?? null,
      placeName: chosen?.name ?? "",
      placeCity: chosen?.city ?? "",
      placeCategory: chosen?.category ?? "",
      placeLat: chosen?.lat ?? plan.midpointLat,
      placeLon: chosen?.lon ?? plan.midpointLon,
      driveMinutesA: plan.driveMinutesA,
      driveMinutesB: plan.driveMinutesB,
      routingMode: plan.routingMode,
      routeShapeA: plan.routeShapeA,
      routeShapeB: plan.routeShapeB,
      candidatePlacesJson: "[]",
      noteA: stillWaiting.note,
      noteB: inputNote,
      expiresAt: matchExpiry(slots, now),
    })
    .returning();
  if (!match) throw new Error("failed to create meetup match");
  if (slots.length > 0) {
    await tx.insert(meetupMatchSlots).values(
      slots.map((s) => ({
        matchId: match.id,
        eventDate: s.eventDate,
        startTime: s.startTime,
        endTime: s.endTime,
      }))
    );
  }
  const preferredA = preferredFromCheckin(stillWaiting);
  const suggestionsToInsert = [
    ...(preferredA ? [{ userId: stillWaiting.userId, place: preferredA }] : []),
    ...(preferredB ? [{ userId: currentUserId, place: preferredB }] : []),
  ];
  if (suggestionsToInsert.length > 0) {
    await tx.insert(meetupMatchSuggestions).values(
      suggestionsToInsert.map(({ userId, place }) => ({
        matchId: match.id,
        userId,
        placeId: place.id,
        placeName: place.name,
        placeCity: place.city,
        placeCategory: place.category,
        placeLat: place.lat,
        placeLon: place.lon,
      }))
    );
  }
  return match.id;
}

function hasDuplicateCheckin(
  openRows: {
    id: number;
    windowKind: string;
    placeId: number | null;
    placeName: string;
    lat: number;
    lon: number;
  }[],
  windowKind: WindowKind,
  lat: number,
  lon: number,
  preferredPlace: PreferredPlace | null,
  excludeId?: number
): boolean {
  return openRows.some((row) => {
    if (excludeId !== undefined && row.id === excludeId) return false;
    if (row.windowKind !== windowKind) return false;
    if (preferredPlace) {
      return (
        (preferredPlace.id !== null && row.placeId === preferredPlace.id) ||
        row.placeName.trim().toLowerCase() === preferredPlace.name.trim().toLowerCase()
      );
    }
    return (
      row.placeName.trim() === "" && haversineKm({ lat: row.lat, lon: row.lon }, { lat, lon }) < 3
    );
  });
}

export async function joinMeetupPool(
  db: Db,
  session: string,
  input: JoinPoolInput,
  routing: RoutingEngine | null,
  now: Date = new Date()
): Promise<{ matched: boolean; matchId: number | null }> {
  assertCaliforniaCoords(input.lat, input.lon);
  const roundedLat = roundCoord(input.lat);
  const roundedLon = roundCoord(input.lon);
  const areaLabel = (input.areaLabel ?? "").trim();
  const note = (input.note ?? "").trim();
  const expiresAt = checkinExpiry(input.windowKind, now);

  const { user: actor, existingPartnerIds } = await oneAtATime(db, async (tx) => {
    const user = await requireUser(tx, session);
    authorize(user, "write", { type: "meetups" });
    await purgeExpired(tx, now);
    const myActive = await tx
      .select({ userAId: meetupMatches.userAId, userBId: meetupMatches.userBId })
      .from(meetupMatches)
      .where(
        and(
          eq(meetupMatches.status, "picking_times"),
          or(eq(meetupMatches.userAId, user.id), eq(meetupMatches.userBId, user.id))
        )
      );
    if (myActive.length >= MAX_ACTIVE_MATCHES_PER_USER) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `You already have ${MAX_ACTIVE_MATCHES_PER_USER} active meetup matches in progress. Confirm or cancel one before starting another.`,
      });
    }
    const partnerIds = new Set(
      myActive.map((m) => (m.userAId === user.id ? m.userBId : m.userAId))
    );
    return { user, existingPartnerIds: partnerIds };
  });

  // Read candidate partners, preferred spot, and places, then call Valhalla outside the advisory lock.
  const preferredPlace = await resolvePreferredPlace(db, input);
  const candidate = await findMatchCandidate(
    db,
    actor.id,
    existingPartnerIds,
    roundedLat,
    roundedLon,
    input.maxDriveMinutes,
    preferredPlace,
    routing,
    now
  );

  return oneAtATime(db, async (tx) => {
    const current = await requireUser(tx, session);
    authorize(current, "write", { type: "meetups" });
    await purgeExpired(tx, now);

    const activeNow = await tx
      .select({ id: meetupMatches.id })
      .from(meetupMatches)
      .where(
        and(
          eq(meetupMatches.status, "picking_times"),
          or(eq(meetupMatches.userAId, current.id), eq(meetupMatches.userBId, current.id))
        )
      );
    if (activeNow.length >= MAX_ACTIVE_MATCHES_PER_USER) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `You already have ${MAX_ACTIVE_MATCHES_PER_USER} active meetup matches in progress. Confirm or cancel one before starting another.`,
      });
    }

    if (candidate) {
      const [stillWaiting] = await tx
        .select()
        .from(meetupCheckins)
        .where(
          and(
            eq(meetupCheckins.id, candidate.partner.id),
            eq(meetupCheckins.userId, candidate.partner.userId),
            gt(meetupCheckins.expiresAt, now)
          )
        );
      if (stillWaiting) {
        const partnerActive = await tx
          .select({ id: meetupMatches.id })
          .from(meetupMatches)
          .where(
            and(
              eq(meetupMatches.status, "picking_times"),
              or(
                eq(meetupMatches.userAId, stillWaiting.userId),
                eq(meetupMatches.userBId, stillWaiting.userId)
              )
            )
          );
        if (partnerActive.length < MAX_ACTIVE_MATCHES_PER_USER) {
          const matchId = await insertMatchWithSlotsAndSuggestions(
            tx,
            stillWaiting,
            current.id,
            input.windowKind,
            note,
            preferredPlace,
            candidate.plan,
            now
          );
          // Delete only the matched partner check-in so unrelated open check-ins stay in the pool.
          await tx.delete(meetupCheckins).where(eq(meetupCheckins.id, stillWaiting.id));
          return { matched: true, matchId };
        }
      }
    }

    const myOpen = await tx
      .select({
        id: meetupCheckins.id,
        windowKind: meetupCheckins.windowKind,
        placeId: meetupCheckins.placeId,
        placeName: meetupCheckins.placeName,
        lat: meetupCheckins.lat,
        lon: meetupCheckins.lon,
      })
      .from(meetupCheckins)
      .where(and(eq(meetupCheckins.userId, current.id), gt(meetupCheckins.expiresAt, now)));

    if (hasDuplicateCheckin(myOpen, input.windowKind, roundedLat, roundedLon, preferredPlace)) {
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "You already have an open check-in for that spot or area and time window. Pick a different spot, area, or window — or edit the existing one instead.",
      });
    }

    if (myOpen.length >= MAX_OPEN_CHECKINS_PER_USER) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `You already have ${MAX_OPEN_CHECKINS_PER_USER} open hangout check-ins. Remove one before adding another.`,
      });
    }

    await tx.insert(meetupCheckins).values({
      userId: current.id,
      lat: roundedLat,
      lon: roundedLon,
      areaLabel,
      note,
      placeId: preferredPlace?.id ?? null,
      placeName: preferredPlace?.name ?? "",
      placeCity: preferredPlace?.city ?? "",
      placeCategory: preferredPlace?.category ?? "",
      placeLat: preferredPlace?.lat ?? null,
      placeLon: preferredPlace?.lon ?? null,
      windowKind: input.windowKind,
      maxDriveMinutes: input.maxDriveMinutes,
      expiresAt,
    });
    return { matched: false, matchId: null };
  });
}

export async function updateMeetupCheckin(
  db: Db,
  session: string,
  input: UpdateCheckinInput,
  routing: RoutingEngine | null,
  now: Date = new Date()
): Promise<{ matched: boolean; matchId: number | null }> {
  assertCaliforniaCoords(input.lat, input.lon);
  const roundedLat = roundCoord(input.lat);
  const roundedLon = roundCoord(input.lon);
  const areaLabel = (input.areaLabel ?? "").trim();
  const note = (input.note ?? "").trim();
  const expiresAt = checkinExpiry(input.windowKind, now);

  const {
    user: actor,
    existingPartnerIds,
    activeCount,
  } = await oneAtATime(db, async (tx) => {
    const user = await requireUser(tx, session);
    authorize(user, "write", { type: "meetups" });
    await purgeExpired(tx, now);
    const [existing] = await tx
      .select({ id: meetupCheckins.id })
      .from(meetupCheckins)
      .where(
        and(
          eq(meetupCheckins.id, input.checkinId),
          eq(meetupCheckins.userId, user.id),
          gt(meetupCheckins.expiresAt, now)
        )
      );
    if (!existing) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That hangout check-in no longer exists.",
      });
    }
    const myActive = await tx
      .select({ userAId: meetupMatches.userAId, userBId: meetupMatches.userBId })
      .from(meetupMatches)
      .where(
        and(
          eq(meetupMatches.status, "picking_times"),
          or(eq(meetupMatches.userAId, user.id), eq(meetupMatches.userBId, user.id))
        )
      );
    const partnerIds = new Set(
      myActive.map((m) => (m.userAId === user.id ? m.userBId : m.userAId))
    );
    return { user, existingPartnerIds: partnerIds, activeCount: myActive.length };
  });

  const preferredPlace = await resolvePreferredPlace(db, input);
  const candidate =
    activeCount < MAX_ACTIVE_MATCHES_PER_USER
      ? await findMatchCandidate(
          db,
          actor.id,
          existingPartnerIds,
          roundedLat,
          roundedLon,
          input.maxDriveMinutes,
          preferredPlace,
          routing,
          now
        )
      : null;

  return oneAtATime(db, async (tx) => {
    const current = await requireUser(tx, session);
    authorize(current, "write", { type: "meetups" });
    await purgeExpired(tx, now);

    const [editingRow] = await tx
      .select()
      .from(meetupCheckins)
      .where(
        and(
          eq(meetupCheckins.id, input.checkinId),
          eq(meetupCheckins.userId, current.id),
          gt(meetupCheckins.expiresAt, now)
        )
      );
    if (!editingRow) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That hangout check-in no longer exists.",
      });
    }

    if (candidate) {
      const activeNow = await tx
        .select({ id: meetupMatches.id })
        .from(meetupMatches)
        .where(
          and(
            eq(meetupMatches.status, "picking_times"),
            or(eq(meetupMatches.userAId, current.id), eq(meetupMatches.userBId, current.id))
          )
        );
      if (activeNow.length < MAX_ACTIVE_MATCHES_PER_USER) {
        const [stillWaiting] = await tx
          .select()
          .from(meetupCheckins)
          .where(
            and(
              eq(meetupCheckins.id, candidate.partner.id),
              eq(meetupCheckins.userId, candidate.partner.userId),
              gt(meetupCheckins.expiresAt, now)
            )
          );
        if (stillWaiting) {
          const partnerActive = await tx
            .select({ id: meetupMatches.id })
            .from(meetupMatches)
            .where(
              and(
                eq(meetupMatches.status, "picking_times"),
                or(
                  eq(meetupMatches.userAId, stillWaiting.userId),
                  eq(meetupMatches.userBId, stillWaiting.userId)
                )
              )
            );
          if (partnerActive.length < MAX_ACTIVE_MATCHES_PER_USER) {
            const matchId = await insertMatchWithSlotsAndSuggestions(
              tx,
              stillWaiting,
              current.id,
              input.windowKind,
              note,
              preferredPlace,
              candidate.plan,
              now
            );
            // Delete both matched check-ins so the edited check-in does not linger as a ghost row.
            await tx
              .delete(meetupCheckins)
              .where(inArray(meetupCheckins.id, [stillWaiting.id, editingRow.id]));
            return { matched: true, matchId };
          }
        }
      }
    }

    const myOpen = await tx
      .select({
        id: meetupCheckins.id,
        windowKind: meetupCheckins.windowKind,
        placeId: meetupCheckins.placeId,
        placeName: meetupCheckins.placeName,
        lat: meetupCheckins.lat,
        lon: meetupCheckins.lon,
      })
      .from(meetupCheckins)
      .where(and(eq(meetupCheckins.userId, current.id), gt(meetupCheckins.expiresAt, now)));

    if (
      hasDuplicateCheckin(
        myOpen,
        input.windowKind,
        roundedLat,
        roundedLon,
        preferredPlace,
        editingRow.id
      )
    ) {
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "You already have another open check-in for that spot or area and time window. Pick a different spot, area, or window.",
      });
    }

    await tx
      .update(meetupCheckins)
      .set({
        lat: roundedLat,
        lon: roundedLon,
        areaLabel,
        note,
        placeId: preferredPlace?.id ?? null,
        placeName: preferredPlace?.name ?? "",
        placeCity: preferredPlace?.city ?? "",
        placeCategory: preferredPlace?.category ?? "",
        placeLat: preferredPlace?.lat ?? null,
        placeLon: preferredPlace?.lon ?? null,
        windowKind: input.windowKind,
        maxDriveMinutes: input.maxDriveMinutes,
        expiresAt,
      })
      .where(eq(meetupCheckins.id, editingRow.id));
    return { matched: false, matchId: null };
  });
}

export const updateMeetupMatchNote = (
  db: Db,
  session: string,
  input: { matchId: number; note: string },
  now: Date = new Date()
): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    await purgeExpired(tx, now);
    const [match] = await tx
      .select()
      .from(meetupMatches)
      .where(eq(meetupMatches.id, input.matchId));
    if (!match || (match.userAId !== actor.id && match.userBId !== actor.id)) {
      throw new TRPCError({ code: "NOT_FOUND", message: "That meetup match does not exist." });
    }
    if (match.status !== "picking_times") {
      throw new TRPCError({ code: "CONFLICT", message: "That meetup match is no longer open." });
    }
    const trimmed = input.note.trim().slice(0, NOTE_MAX);
    const isA = match.userAId === actor.id;
    await tx
      .update(meetupMatches)
      .set(isA ? { noteA: trimmed } : { noteB: trimmed })
      .where(eq(meetupMatches.id, match.id));
  });

export const leaveMeetupPool = (db: Db, session: string, checkinId?: number): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    if (checkinId !== undefined) {
      await tx
        .delete(meetupCheckins)
        .where(and(eq(meetupCheckins.id, checkinId), eq(meetupCheckins.userId, actor.id)));
      return;
    }
    await tx.delete(meetupCheckins).where(eq(meetupCheckins.userId, actor.id));
  });

async function confirmMatchIfReady(
  tx: Tx,
  actor: { id: number; displayName: string },
  match: typeof meetupMatches.$inferSelect,
  now: Date
): Promise<{ confirmed: boolean; announcementId: number | null }> {
  if (match.placeName.trim().length === 0) {
    return { confirmed: false, announcementId: null };
  }
  const slots = await tx
    .select()
    .from(meetupMatchSlots)
    .where(eq(meetupMatchSlots.matchId, match.id))
    .orderBy(asc(meetupMatchSlots.eventDate), asc(meetupMatchSlots.startTime));
  const overlapping = slots.find((s) => s.userAOk && s.userBOk);
  if (!overlapping) {
    return { confirmed: false, announcementId: null };
  }

  const participants = await loadMeetupParticipants(tx, match);
  const announcementInput = buildMeetupAnnouncement(
    {
      placeName: match.placeName,
      placeCity: match.placeCity,
      eventDate: overlapping.eventDate,
      startTime: overlapping.startTime,
      endTime: overlapping.endTime,
    },
    participants
  );
  const announcement = await insertAnnouncement(tx, actor, {
    ...announcementInput,
    pinned: false,
  });

  await tx
    .update(meetupMatches)
    .set({
      status: "confirmed",
      selectedSlotId: overlapping.id,
      eventDate: overlapping.eventDate,
      startTime: overlapping.startTime,
      endTime: overlapping.endTime,
      announcementId: announcement.id,
      confirmedAt: now,
      routeShapeA: "",
      routeShapeB: "",
      overlapGeojson: "",
    })
    .where(eq(meetupMatches.id, match.id));

  return { confirmed: true, announcementId: announcement.id };
}

export const toggleMeetupSlot = (
  db: Db,
  session: string,
  input: { matchId: number; slotId: number; ok: boolean },
  now: Date = new Date()
): Promise<{ confirmed: boolean; announcementId: number | null }> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    await purgeExpired(tx, now);

    const [match] = await tx
      .select()
      .from(meetupMatches)
      .where(eq(meetupMatches.id, input.matchId));
    if (!match || (match.userAId !== actor.id && match.userBId !== actor.id)) {
      throw new TRPCError({ code: "NOT_FOUND", message: "That meetup match does not exist." });
    }
    if (match.status !== "picking_times") {
      throw new TRPCError({ code: "CONFLICT", message: "That meetup match is no longer open." });
    }

    const [slot] = await tx
      .select()
      .from(meetupMatchSlots)
      .where(and(eq(meetupMatchSlots.id, input.slotId), eq(meetupMatchSlots.matchId, match.id)));
    if (!slot) {
      throw new TRPCError({ code: "NOT_FOUND", message: "That time slot does not exist." });
    }

    const isA = match.userAId === actor.id;
    await tx
      .update(meetupMatchSlots)
      .set(isA ? { userAOk: input.ok } : { userBOk: input.ok })
      .where(eq(meetupMatchSlots.id, slot.id));

    return confirmMatchIfReady(tx, actor, match, now);
  });

export async function suggestMeetupPlace(
  db: Db,
  session: string,
  input: SuggestPlaceInput,
  now: Date = new Date()
): Promise<{ suggestionId: number }> {
  if (input.placeId === undefined && input.customPlace === undefined) {
    throw badRequest("Pick a suggested place or tap a spot on the map.");
  }

  await oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    await purgeExpired(tx, now);
    const [match] = await tx
      .select()
      .from(meetupMatches)
      .where(eq(meetupMatches.id, input.matchId));
    if (!match || (match.userAId !== actor.id && match.userBId !== actor.id)) {
      throw new TRPCError({ code: "NOT_FOUND", message: "That meetup match does not exist." });
    }
    if (match.status !== "picking_times") {
      throw new TRPCError({ code: "CONFLICT", message: "That meetup match is no longer open." });
    }
  });

  const place = await resolvePreferredPlace(db, input);
  if (!place) throw badRequest("Pick a suggested place or tap a spot on the map.");

  return oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    await purgeExpired(tx, now);
    const [match] = await tx
      .select()
      .from(meetupMatches)
      .where(eq(meetupMatches.id, input.matchId));
    if (!match || (match.userAId !== actor.id && match.userBId !== actor.id)) {
      throw new TRPCError({ code: "NOT_FOUND", message: "That meetup match does not exist." });
    }
    if (match.status !== "picking_times") {
      throw new TRPCError({ code: "CONFLICT", message: "That meetup match is no longer open." });
    }

    const [saved] = await tx
      .insert(meetupMatchSuggestions)
      .values({
        matchId: match.id,
        userId: actor.id,
        placeId: place.id,
        placeName: place.name,
        placeCity: place.city,
        placeCategory: place.category,
        placeLat: place.lat,
        placeLon: place.lon,
      })
      .onConflictDoUpdate({
        target: [meetupMatchSuggestions.matchId, meetupMatchSuggestions.userId],
        set: {
          placeId: place.id,
          placeName: place.name,
          placeCity: place.city,
          placeCategory: place.category,
          placeLat: place.lat,
          placeLon: place.lon,
          createdAt: now,
        },
      })
      .returning({ id: meetupMatchSuggestions.id });
    if (!saved) throw new Error("failed to save location suggestion");
    return { suggestionId: saved.id };
  });
}

export async function promoteMeetupSuggestion(
  db: Db,
  session: string,
  input: { matchId: number; suggestionId: number },
  routing: RoutingEngine | null,
  now: Date = new Date()
): Promise<{ confirmed: boolean; announcementId: number | null }> {
  const { match: snapshot, suggestion } = await oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    await purgeExpired(tx, now);
    const [match] = await tx
      .select()
      .from(meetupMatches)
      .where(eq(meetupMatches.id, input.matchId));
    if (!match || (match.userAId !== actor.id && match.userBId !== actor.id)) {
      throw new TRPCError({ code: "NOT_FOUND", message: "That meetup match does not exist." });
    }
    if (match.status !== "picking_times") {
      throw new TRPCError({ code: "CONFLICT", message: "That meetup match is no longer open." });
    }
    const [row] = await tx
      .select()
      .from(meetupMatchSuggestions)
      .where(
        and(
          eq(meetupMatchSuggestions.id, input.suggestionId),
          eq(meetupMatchSuggestions.matchId, input.matchId)
        )
      );
    if (!row) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That location suggestion does not exist.",
      });
    }
    return { match, suggestion: row };
  });

  // Recompute real routes outside the advisory lock when prior route start points exist.
  let routeShapeA = snapshot.routeShapeA;
  let routeShapeB = snapshot.routeShapeB;
  let routingMode = snapshot.routingMode;
  let driveMinutesA = snapshot.driveMinutesA;
  let driveMinutesB = snapshot.driveMinutesB;
  if (routing) {
    const startA = decodeValhallaShape(snapshot.routeShapeA)[0];
    const startB = decodeValhallaShape(snapshot.routeShapeB)[0];
    if (startA && startB) {
      const target = { lat: suggestion.placeLat, lon: suggestion.placeLon };
      const [rA, rB] = await Promise.all([
        routing.route({ lat: startA[1], lon: startA[0] }, target),
        routing.route({ lat: startB[1], lon: startB[0] }, target),
      ]);
      if (rA && rB) {
        routeShapeA = rA.shape;
        routeShapeB = rB.shape;
        driveMinutesA = rA.durationMinutes;
        driveMinutesB = rB.durationMinutes;
        routingMode = "valhalla";
      }
    }
  }

  return oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    const [match] = await tx
      .select()
      .from(meetupMatches)
      .where(eq(meetupMatches.id, input.matchId));
    if (!match || (match.userAId !== actor.id && match.userBId !== actor.id)) {
      throw new TRPCError({ code: "NOT_FOUND", message: "That meetup match does not exist." });
    }
    if (match.status !== "picking_times") {
      throw new TRPCError({ code: "CONFLICT", message: "That meetup match is no longer open." });
    }
    const [latest] = await tx
      .select()
      .from(meetupMatchSuggestions)
      .where(
        and(
          eq(meetupMatchSuggestions.id, input.suggestionId),
          eq(meetupMatchSuggestions.matchId, input.matchId)
        )
      );
    if (!latest) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That location suggestion does not exist.",
      });
    }

    const [updated] = await tx
      .update(meetupMatches)
      .set({
        placeId: latest.placeId,
        placeName: latest.placeName,
        placeCity: latest.placeCity,
        placeCategory: latest.placeCategory,
        placeLat: latest.placeLat,
        placeLon: latest.placeLon,
        driveMinutesA,
        driveMinutesB,
        routingMode,
        routeShapeA,
        routeShapeB,
      })
      .where(eq(meetupMatches.id, match.id))
      .returning();
    if (!updated) throw new Error("failed to promote meetup suggestion");
    return confirmMatchIfReady(tx, actor, updated, now);
  });
}

export const cancelMeetupMatch = (db: Db, session: string, matchId: number): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    const [match] = await tx.select().from(meetupMatches).where(eq(meetupMatches.id, matchId));
    if (!match || (match.userAId !== actor.id && match.userBId !== actor.id)) {
      throw new TRPCError({ code: "NOT_FOUND", message: "That meetup match does not exist." });
    }
    if (match.status !== "picking_times") {
      throw new TRPCError({ code: "CONFLICT", message: "That meetup match is no longer open." });
    }
    await tx
      .update(meetupMatches)
      .set({
        status: "cancelled",
        routeShapeA: "",
        routeShapeB: "",
        overlapGeojson: "",
      })
      .where(eq(meetupMatches.id, match.id));
  });

export const joinConfirmedMeetup = (
  db: Db,
  session: string,
  input: { matchId: number; note?: string },
  now: Date = new Date()
): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    const [match] = await tx
      .select()
      .from(meetupMatches)
      .where(eq(meetupMatches.id, input.matchId));
    if (!match || match.status !== "confirmed") {
      throw new TRPCError({ code: "NOT_FOUND", message: "That meetup does not exist." });
    }
    if (match.archived) {
      throw new TRPCError({ code: "CONFLICT", message: "That meetup is archived." });
    }
    if (match.eventDate !== null && match.eventDate < todayPacificIso(now)) {
      throw new TRPCError({ code: "CONFLICT", message: "That meetup has already passed." });
    }
    const [existing] = await tx
      .select({ id: meetupMatchAttendees.id })
      .from(meetupMatchAttendees)
      .where(
        and(eq(meetupMatchAttendees.matchId, match.id), eq(meetupMatchAttendees.userId, actor.id))
      );
    if (actor.id === match.userAId || actor.id === match.userBId || existing) {
      throw new TRPCError({ code: "CONFLICT", message: "You are already going to this meetup." });
    }
    await tx.insert(meetupMatchAttendees).values({
      matchId: match.id,
      userId: actor.id,
      note: (input.note ?? "").trim().slice(0, NOTE_MAX),
    });
    await syncMeetupAnnouncement(tx, match);
  });

export const leaveConfirmedMeetup = (db: Db, session: string, matchId: number): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    const [match] = await tx.select().from(meetupMatches).where(eq(meetupMatches.id, matchId));
    if (!match || match.status !== "confirmed") {
      throw new TRPCError({ code: "NOT_FOUND", message: "That meetup does not exist." });
    }
    if (match.archived) {
      throw new TRPCError({ code: "CONFLICT", message: "That meetup is archived." });
    }
    if (actor.id === match.userAId || actor.id === match.userBId) {
      throw badRequest("Original organizers can edit or archive the meetup instead of leaving.");
    }
    const deleted = await tx
      .delete(meetupMatchAttendees)
      .where(
        and(eq(meetupMatchAttendees.matchId, match.id), eq(meetupMatchAttendees.userId, actor.id))
      )
      .returning({ id: meetupMatchAttendees.id });
    if (deleted.length === 0) {
      throw new TRPCError({ code: "NOT_FOUND", message: "You are not listed on that meetup." });
    }
    await syncMeetupAnnouncement(tx, match);
  });

export async function updateConfirmedMeetup(
  db: Db,
  session: string,
  input: UpdateConfirmedMeetupInput
): Promise<void> {
  validateSchedule({
    eventDate: input.eventDate,
    endDate: null,
    startTime: input.startTime,
    endTime: input.endTime,
  });
  const nextPlace =
    input.placeId !== undefined || input.customPlace !== undefined
      ? await resolvePreferredPlace(db, input)
      : null;

  await oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    const [match] = await tx
      .select()
      .from(meetupMatches)
      .where(eq(meetupMatches.id, input.matchId));
    if (!match || match.status !== "confirmed") {
      throw new TRPCError({ code: "NOT_FOUND", message: "That meetup does not exist." });
    }
    if (match.archived) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "Unarchive this meetup before editing it.",
      });
    }
    const [extraRow] = await tx
      .select()
      .from(meetupMatchAttendees)
      .where(
        and(eq(meetupMatchAttendees.matchId, match.id), eq(meetupMatchAttendees.userId, actor.id))
      );
    const isOrganizer = actor.id === match.userAId || actor.id === match.userBId;
    const isAttending = isOrganizer || extraRow !== undefined;
    const canManageAny = actor.role === "leadership" || actor.role === "admin";
    if (!isAttending && !canManageAny) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Only attendees or leadership can edit this meetup.",
      });
    }

    const noteUpdate = input.note !== undefined ? input.note.trim().slice(0, NOTE_MAX) : undefined;
    const [updated] = await tx
      .update(meetupMatches)
      .set({
        eventDate: input.eventDate,
        startTime: input.startTime,
        endTime: input.endTime,
        ...(nextPlace
          ? {
              placeId: nextPlace.id,
              placeName: nextPlace.name,
              placeCity: nextPlace.city,
              placeCategory: nextPlace.category,
              placeLat: nextPlace.lat,
              placeLon: nextPlace.lon,
            }
          : {}),
        ...(noteUpdate !== undefined && actor.id === match.userAId ? { noteA: noteUpdate } : {}),
        ...(noteUpdate !== undefined && actor.id === match.userBId ? { noteB: noteUpdate } : {}),
      })
      .where(eq(meetupMatches.id, match.id))
      .returning();
    if (!updated) throw new Error("failed to update confirmed meetup");
    if (noteUpdate !== undefined && extraRow) {
      await tx
        .update(meetupMatchAttendees)
        .set({ note: noteUpdate })
        .where(eq(meetupMatchAttendees.id, extraRow.id));
    }
    await syncMeetupAnnouncement(tx, updated);
  });
}

export const setMeetupArchived = (
  db: Db,
  session: string,
  input: { matchId: number; archived: boolean }
): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "meetups" });
    const [match] = await tx
      .select()
      .from(meetupMatches)
      .where(eq(meetupMatches.id, input.matchId));
    if (!match || match.status !== "confirmed") {
      throw new TRPCError({ code: "NOT_FOUND", message: "That meetup does not exist." });
    }
    const [extraRow] = await tx
      .select({ id: meetupMatchAttendees.id })
      .from(meetupMatchAttendees)
      .where(
        and(eq(meetupMatchAttendees.matchId, match.id), eq(meetupMatchAttendees.userId, actor.id))
      );
    const isAttending =
      actor.id === match.userAId || actor.id === match.userBId || extraRow !== undefined;
    const canManageAny = actor.role === "leadership" || actor.role === "admin";
    if (!isAttending && !canManageAny) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Only attendees or leadership can archive this meetup.",
      });
    }
    await tx
      .update(meetupMatches)
      .set({ archived: input.archived })
      .where(eq(meetupMatches.id, match.id));
    if (match.announcementId !== null) {
      await setAnnouncementArchivedRow(tx, match.announcementId, input.archived);
    }
  });

export async function searchNearbyPlaces(
  db: Db,
  actor: { id: number; role: Role },
  input: {
    lat: number;
    lon: number;
    category?: NearbyFilter;
    query?: string;
    radiusMiles?: number;
    limit?: number;
  }
): Promise<NearbyPlaceView[]> {
  authorize(actor, "read", { type: "meetups" });
  assertCaliforniaCoords(input.lat, input.lon);

  const radiusMiles = Math.min(35, Math.max(1, input.radiusMiles ?? 10));
  const radiusKm = radiusMiles * KM_PER_MILE;
  const limit = Math.min(60, Math.max(1, input.limit ?? 40));
  const latDelta = radiusKm / 111.32;
  const lonDelta = radiusKm / (111.32 * Math.max(0.2, Math.cos((input.lat * Math.PI) / 180)));

  const rows = await db
    .select()
    .from(meetupPlaces)
    .where(
      and(
        gte(meetupPlaces.lat, input.lat - latDelta),
        lte(meetupPlaces.lat, input.lat + latDelta),
        gte(meetupPlaces.lon, input.lon - lonDelta),
        lte(meetupPlaces.lon, input.lon + lonDelta)
      )
    );

  // Exclude stray non-venue tags (e.g. bench, toilets); fall back to towns only if no venues exist.
  const realVenues = rows.filter((row) => ALLOWED_VENUE_SET.has(row.category));
  const filter = input.category ?? "all";
  const allowedCategories = filter === "all" ? null : new Set(FILTER_CATEGORIES[filter]);
  const q = (input.query ?? "").trim().toLowerCase();

  const pool =
    filter === "all"
      ? realVenues.length > 0
        ? realVenues
        : rows.filter((row) => row.category === "town")
      : realVenues.filter((row) => allowedCategories?.has(row.category));

  const center = { lat: input.lat, lon: input.lon };
  return pool
    .filter((row) => {
      if (!q) return true;
      return row.name.toLowerCase().includes(q) || row.city.toLowerCase().includes(q);
    })
    .map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      city: row.city,
      lat: row.lat,
      lon: row.lon,
      distanceMiles: Math.round((haversineKm(center, row) / KM_PER_MILE) * 10) / 10,
    }))
    .filter((row) => row.distanceMiles <= radiusMiles)
    .sort((a, b) => a.distanceMiles - b.distanceMiles)
    .slice(0, limit);
}

export async function importMeetupPlaces(db: Db, items: MeetupPlaceImport[]): Promise<number> {
  const valid = items
    .map((item) => ({
      osmKey: item.osmKey.trim(),
      name: item.name.trim(),
      category: (item.category ?? "spot").trim() || "spot",
      city: (item.city ?? "").trim(),
      lat: item.lat,
      lon: item.lon,
    }))
    .filter(
      (item) =>
        item.osmKey.length > 0 &&
        item.name.length > 0 &&
        Number.isFinite(item.lat) &&
        Number.isFinite(item.lon) &&
        item.lat >= MIN_LAT &&
        item.lat <= MAX_LAT &&
        item.lon >= MIN_LON &&
        item.lon <= MAX_LON
    );

  const byKey = new Map(valid.map((item) => [item.osmKey, item]));
  const rows = Array.from(byKey.values());
  const BATCH = 250;
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    for (const row of chunk) {
      await db
        .insert(meetupPlaces)
        .values(row)
        .onConflictDoUpdate({
          target: meetupPlaces.osmKey,
          set: {
            name: row.name,
            category: row.category,
            city: row.city,
            lat: row.lat,
            lon: row.lon,
          },
        });
    }
  }
  return rows.length;
}
