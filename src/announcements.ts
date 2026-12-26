// Announcements, and events with a schedule that appear on the calendar.
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";
import { announcementKinds, announcements, meetupMatches, users } from "../db/schema";
import { can, type Action, type Resource, type Role } from "./access";
import { requireUser } from "./auth";
import { oneAtATime, type Db, type Tx } from "./database";
import { newShareCode } from "./share";

export type AnnouncementKind = (typeof announcementKinds)[number];

export type AnnouncementInput = {
  kind: AnnouncementKind;
  title: string;
  body: string;
  eventDate: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  location: string;
};

export type AnnouncementRecord = AnnouncementInput & {
  id: number;
  shareCode: string;
  pinned: boolean;
  archived: boolean;
  authorName: string;
  createdAt: string;
  updatedAt: string;
};

const badRequest = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });

function authorize(actor: { id: number; role: Role }, action: Action, resource: Resource): void {
  if (!can(actor, action, resource)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Your account can't do that." });
  }
}

function isRealIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

function isValidTime(value: string): boolean {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

/**
 * Checks the schedule of an event, and strips it from an announcement, which has none. Returns the
 * fields to store.
 */
export function normalizeSchedule(input: AnnouncementInput): AnnouncementInput {
  if (input.kind === "announcement") {
    return {
      ...input,
      eventDate: null,
      endDate: null,
      startTime: null,
      endTime: null,
      location: "",
    };
  }
  if (input.eventDate === null) throw badRequest("Choose a date for the event.");
  validateSchedule(input);
  return input;
}

export function validateSchedule(
  input: Pick<AnnouncementInput, "eventDate" | "endDate" | "startTime" | "endTime">
): void {
  const { eventDate, endDate, startTime, endTime } = input;
  if (eventDate !== null && !isRealIsoDate(eventDate)) {
    throw badRequest("Enter a valid event date (YYYY-MM-DD).");
  }
  if (endDate !== null && !isRealIsoDate(endDate)) {
    throw badRequest("Enter a valid end date (YYYY-MM-DD).");
  }
  if (startTime !== null && !isValidTime(startTime)) {
    throw badRequest("Enter a valid start time (HH:MM).");
  }
  if (endTime !== null && !isValidTime(endTime)) {
    throw badRequest("Enter a valid end time (HH:MM).");
  }
  if (endDate !== null) {
    if (eventDate === null) throw badRequest("Choose an event date before setting an end date.");
    if (endDate < eventDate) throw badRequest("The end date cannot be before the event date.");
  }
  if (startTime !== null && eventDate === null) {
    throw badRequest("Choose an event date before setting a start time.");
  }
  if (endTime !== null) {
    if (startTime === null) throw badRequest("Choose a start time before setting an end time.");
    const singleDay = endDate === null || endDate === eventDate;
    if (singleDay && endTime <= startTime) {
      throw badRequest("The end time must be after the start time.");
    }
  }
}

type AnnouncementRow = typeof announcements.$inferSelect;

function formatAnnouncement(
  row: AnnouncementRow,
  currentAuthorName: string | null
): AnnouncementRecord {
  return {
    id: row.id,
    shareCode: row.shareCode ?? "",
    kind: row.kind,
    title: row.title,
    body: row.body,
    eventDate: row.eventDate,
    endDate: row.endDate,
    startTime: row.startTime,
    endTime: row.endTime,
    location: row.location,
    pinned: row.pinned,
    archived: row.archived,
    authorName: currentAuthorName ?? row.authorName,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function findAnnouncement(tx: Tx, id: number): Promise<AnnouncementRow> {
  const [row] = await tx.select().from(announcements).where(eq(announcements.id, id));
  if (!row) {
    throw new TRPCError({ code: "NOT_FOUND", message: "That announcement does not exist." });
  }
  return row;
}

export async function listAnnouncements(
  db: Db,
  actor: { id: number; role: Role },
  includeArchived = false
): Promise<AnnouncementRecord[]> {
  authorize(actor, "read", { type: "announcements" });
  if (includeArchived) authorize(actor, "write", { type: "announcements" });

  const base = db
    .select({ row: announcements, currentAuthorName: users.displayName })
    .from(announcements)
    .leftJoin(users, eq(announcements.authorId, users.id));
  const filtered = includeArchived ? base : base.where(eq(announcements.archived, false));
  const rows = await filtered.orderBy(
    desc(announcements.pinned),
    desc(announcements.createdAt),
    desc(announcements.id)
  );
  return rows.map(({ row, currentAuthorName }) => formatAnnouncement(row, currentAuthorName));
}

export async function findAnnouncementByShareCode(
  db: Db,
  shareCode: string
): Promise<{ id: number; title: string; archived: boolean } | null> {
  const [row] = await db
    .select({
      id: announcements.id,
      title: announcements.title,
      archived: announcements.archived,
    })
    .from(announcements)
    .where(eq(announcements.shareCode, shareCode));
  return row ?? null;
}

export async function insertAnnouncement(
  tx: Tx,
  actor: { id: number; displayName: string },
  input: AnnouncementInput & { pinned?: boolean }
): Promise<AnnouncementRecord> {
  const schedule = normalizeSchedule(input);
  const [row] = await tx
    .insert(announcements)
    .values({
      kind: schedule.kind,
      title: input.title,
      body: input.body,
      shareCode: newShareCode(),
      eventDate: schedule.eventDate,
      endDate: schedule.endDate,
      startTime: schedule.startTime,
      endTime: schedule.endTime,
      location: schedule.location,
      pinned: input.pinned ?? false,
      authorId: actor.id,
      authorName: actor.displayName,
    })
    .returning();
  if (!row) throw new Error("failed to create announcement");
  return formatAnnouncement(row, actor.displayName);
}

export const createAnnouncement = (
  db: Db,
  session: string,
  rawInput: AnnouncementInput & { pinned: boolean }
): Promise<AnnouncementRecord> => {
  const input = { ...rawInput, ...normalizeSchedule(rawInput) };
  return oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "announcements" });
    return insertAnnouncement(tx, actor, input);
  });
};

export const updateAnnouncement = (
  db: Db,
  session: string,
  id: number,
  rawInput: AnnouncementInput
): Promise<AnnouncementRecord> => {
  const input = normalizeSchedule(rawInput);
  return oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "announcements", id });
    await findAnnouncement(tx, id);
    const [row] = await tx
      .update(announcements)
      .set({
        kind: input.kind,
        title: input.title,
        body: input.body,
        eventDate: input.eventDate,
        endDate: input.endDate,
        startTime: input.startTime,
        endTime: input.endTime,
        location: input.location,
        updatedAt: new Date(),
      })
      .where(eq(announcements.id, id))
      .returning();
    if (!row) throw new Error("failed to update announcement");
    const [author] =
      row.authorId === null
        ? []
        : await tx
            .select({ displayName: users.displayName })
            .from(users)
            .where(eq(users.id, row.authorId));
    return formatAnnouncement(row, author?.displayName ?? null);
  });
};

export const setAnnouncementPinned = (
  db: Db,
  session: string,
  id: number,
  pinned: boolean
): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "announcements", id });
    const existing = await findAnnouncement(tx, id);
    if (pinned && existing.archived) {
      throw badRequest("Unarchive this announcement before pinning it.");
    }
    await tx
      .update(announcements)
      .set({ pinned, updatedAt: new Date() })
      .where(eq(announcements.id, id));
  });

/** Updates an announcement row directly for callers already authorized by another feature transaction. */
export async function syncAnnouncementRow(
  tx: Tx,
  id: number,
  input: AnnouncementInput
): Promise<void> {
  validateSchedule(input);
  await tx
    .update(announcements)
    .set({
      title: input.title,
      body: input.body,
      eventDate: input.eventDate,
      endDate: input.endDate,
      startTime: input.startTime,
      endTime: input.endTime,
      location: input.location,
      updatedAt: new Date(),
    })
    .where(eq(announcements.id, id));
}

/** Archives or unarchives an announcement row directly for callers already authorized by another feature transaction. */
export async function setAnnouncementArchivedRow(
  tx: Tx,
  id: number,
  archived: boolean
): Promise<void> {
  await tx
    .update(announcements)
    .set({ archived, ...(archived ? { pinned: false } : {}), updatedAt: new Date() })
    .where(eq(announcements.id, id));
}

export const setAnnouncementArchived = (
  db: Db,
  session: string,
  id: number,
  archived: boolean
): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    authorize(actor, "write", { type: "announcements", id });
    await findAnnouncement(tx, id);
    await setAnnouncementArchivedRow(tx, id, archived);
    await tx.update(meetupMatches).set({ archived }).where(eq(meetupMatches.announcementId, id));
  });
