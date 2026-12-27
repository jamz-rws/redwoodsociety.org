// RFC 5545 iCalendar renderer and per-user subscription feed helpers.
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { announcements, calendarTokens, users } from "../db/schema";
import { can } from "./access";
import { publicColumns, requireUser } from "./auth";
import { hashCode, newCode, oneAtATime, type Db } from "./database";

export type CalendarFeedEvent = {
  id: number;
  title: string;
  body: string;
  eventDate: string;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  location: string;
  updatedAt: Date;
};

const TIMEZONE = "America/Los_Angeles";
const MAX_OCTETS = 75;

const vtimezoneLines = [
  "BEGIN:VTIMEZONE",
  `TZID:${TIMEZONE}`,
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:-0800",
  "TZOFFSETTO:-0700",
  "TZNAME:PDT",
  "DTSTART:19700308T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:-0700",
  "TZOFFSETTO:-0800",
  "TZNAME:PST",
  "DTSTART:19701101T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
];

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

// Fold at 75 UTF-8 octets per RFC 5545 without splitting multi-byte code points.
export function foldIcsLine(line: string): string {
  const folded: string[] = [];
  let current = "";
  let currentBytes = 0;

  for (const ch of line) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (currentBytes > 0 && currentBytes + chBytes > MAX_OCTETS) {
      folded.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }

  folded.push(current);
  return folded.join("\r\n");
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatUtcStamp(date: Date): string {
  return (
    `${String(date.getUTCFullYear()).padStart(4, "0")}` +
    `${pad2(date.getUTCMonth() + 1)}` +
    `${pad2(date.getUTCDate())}T` +
    `${pad2(date.getUTCHours())}` +
    `${pad2(date.getUTCMinutes())}` +
    `${pad2(date.getUTCSeconds())}Z`
  );
}

function compactDate(isoDate: string): string {
  return isoDate.replace(/-/g, "");
}

function compactTime(time: string): string {
  return time.replace(/:/g, "");
}

// Use UTC arithmetic so DST transitions never skip or repeat a calendar day.
function addOneDay(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return (
    `${String(next.getUTCFullYear()).padStart(4, "0")}-` +
    `${pad2(next.getUTCMonth() + 1)}-` +
    `${pad2(next.getUTCDate())}`
  );
}

export function renderIcsCalendar(
  events: CalendarFeedEvent[],
  options: { domain: string; calName?: string }
): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//The Redwood Society//Announcements//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(options.calName ?? "The Redwood Society")}`,
    `X-WR-TIMEZONE:${TIMEZONE}`,
    ...vtimezoneLines,
  ];

  for (const event of events) {
    const stamp = formatUtcStamp(event.updatedAt);
    lines.push(
      "BEGIN:VEVENT",
      `UID:announcement-${event.id}@${options.domain}`,
      `DTSTAMP:${stamp}`,
      `LAST-MODIFIED:${stamp}`
    );

    if (event.startTime === null) {
      lines.push(
        `DTSTART;VALUE=DATE:${compactDate(event.eventDate)}`,
        `DTEND;VALUE=DATE:${compactDate(addOneDay(event.endDate ?? event.eventDate))}`
      );
    } else {
      lines.push(
        `DTSTART;TZID=${TIMEZONE}:${compactDate(event.eventDate)}T${compactTime(event.startTime)}00`
      );
      if (event.endTime !== null) {
        lines.push(
          `DTEND;TZID=${TIMEZONE}:${compactDate(event.endDate ?? event.eventDate)}T${compactTime(event.endTime)}00`
        );
      } else if (event.endDate !== null && event.endDate > event.eventDate) {
        lines.push(`DTEND;TZID=${TIMEZONE}:${compactDate(event.endDate)}T235900`);
      } else {
        lines.push("DURATION:PT1H");
      }
    }

    lines.push(`SUMMARY:${escapeIcsText(event.title)}`, `DESCRIPTION:${escapeIcsText(event.body)}`);
    if (event.location !== "") {
      lines.push(`LOCATION:${escapeIcsText(event.location)}`);
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

export const calendarUrl = (origin: string, token: string) => `${origin}/calendar/${token}.ics`;

export async function getCalendarSubscription(
  db: Db,
  userId: number
): Promise<{ active: boolean; createdAt: string | null }> {
  const [row] = await db
    .select({ createdAt: calendarTokens.createdAt })
    .from(calendarTokens)
    .where(eq(calendarTokens.userId, userId));
  return row
    ? { active: true, createdAt: row.createdAt.toISOString() }
    : { active: false, createdAt: null };
}

export const rotateCalendarSubscription = (
  db: Db,
  origin: string,
  session: string
): Promise<{ url: string; createdAt: string }> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    const token = newCode();
    const tokenHash = hashCode(token);
    const createdAt = new Date();
    await tx
      .insert(calendarTokens)
      .values({ userId: actor.id, tokenHash, createdAt })
      .onConflictDoUpdate({
        target: calendarTokens.userId,
        set: { tokenHash, createdAt },
      });
    return { url: calendarUrl(origin, token), createdAt: createdAt.toISOString() };
  });

export const revokeCalendarSubscription = (db: Db, session: string): Promise<void> =>
  oneAtATime(db, async (tx) => {
    const actor = await requireUser(tx, session);
    await tx.delete(calendarTokens).where(eq(calendarTokens.userId, actor.id));
  });

export async function calendarFeedForToken(
  db: Db,
  origin: string,
  token: string
): Promise<string | null> {
  const [owner] = await db
    .select(publicColumns)
    .from(calendarTokens)
    .innerJoin(users, eq(users.id, calendarTokens.userId))
    .where(eq(calendarTokens.tokenHash, hashCode(token)));
  if (!owner) return null;

  const rows = await db
    .select()
    .from(announcements)
    .where(
      and(
        eq(announcements.archived, false),
        eq(announcements.kind, "event"),
        isNotNull(announcements.eventDate)
      )
    )
    .orderBy(asc(announcements.eventDate), asc(announcements.id));

  const visible: CalendarFeedEvent[] = [];
  for (const row of rows) {
    if (row.eventDate === null) continue;
    if (!can(owner, "read", { type: "announcements", id: row.id })) continue;
    visible.push({
      id: row.id,
      title: row.title,
      body: row.body,
      eventDate: row.eventDate,
      endDate: row.endDate,
      startTime: row.startTime,
      endTime: row.endTime,
      location: row.location,
      updatedAt: row.updatedAt,
    });
  }

  return renderIcsCalendar(visible, { domain: new URL(origin).hostname });
}
