export type CalendarEvent = {
  eventDate: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  title: string;
};

const pad = (n: number) => String(n).padStart(2, "0");

/** Today's YYYY-MM-DD in Pacific time. */
export function todayPacific(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function parseIsoDate(iso: string): { year: number; month: number; day: number } {
  const [year = 1970, month = 1, day = 1] = iso.split("-").map(Number);
  return { year, month, day };
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`;
}

const toUtcDate = (iso: string) => {
  const { year, month, day } = parseIsoDate(iso);
  return new Date(Date.UTC(year, month - 1, day));
};

const fromUtcDate = (date: Date) =>
  formatIsoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());

export function addDays(iso: string, delta: number): string {
  const date = toUtcDate(iso);
  date.setUTCDate(date.getUTCDate() + delta);
  return fromUtcDate(date);
}

/** First day of the month shifted by `deltaMonths`. */
export function shiftMonth(iso: string, deltaMonths: number): string {
  const { year, month } = parseIsoDate(iso);
  const date = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return fromUtcDate(date);
}

/** Full Sunday–Saturday grid (35 or 42 YYYY-MM-DD cells) covering `isoInMonth`. */
export function monthGrid(isoInMonth: string): string[] {
  const { year, month } = parseIsoDate(isoInMonth);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const last = new Date(Date.UTC(year, month, 0));
  const start = addDays(fromUtcDate(first), -first.getUTCDay());
  const totalDays = first.getUTCDay() + last.getUTCDate();
  const cellCount = totalDays > 35 ? 42 : 35;
  return Array.from({ length: cellCount }, (_, i) => addDays(start, i));
}

/** Sunday–Saturday (7 YYYY-MM-DD cells) containing `anchorIso`. */
export function weekDays(anchorIso: string): string[] {
  const anchor = toUtcDate(anchorIso);
  const start = addDays(anchorIso, -anchor.getUTCDay());
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

const isMultiDay = (event: Pick<CalendarEvent, "eventDate" | "endDate">) =>
  event.eventDate !== null && event.endDate !== null && event.endDate > event.eventDate;

function effectiveTimeOnDay(event: CalendarEvent, dayIso: string): string | null {
  if (!isMultiDay(event) || dayIso === event.eventDate) return event.startTime;
  if (dayIso === event.endDate) return event.endTime;
  return null;
}

/** Events occurring on `dayIso`, with all-day events first, then the day's time, then title. */
export function eventsOnDay<T extends CalendarEvent>(items: T[], dayIso: string): T[] {
  return items
    .filter((item) => {
      if (item.eventDate === null) return false;
      const end = item.endDate ?? item.eventDate;
      return item.eventDate <= dayIso && dayIso <= end;
    })
    .sort((a, b) => {
      const aTime = effectiveTimeOnDay(a, dayIso);
      const bTime = effectiveTimeOnDay(b, dayIso);
      if (aTime === null && bTime !== null) return -1;
      if (aTime !== null && bTime === null) return 1;
      if (aTime !== null && bTime !== null && aTime !== bTime) {
        return aTime.localeCompare(bTime);
      }
      return a.title.localeCompare(b.title);
    });
}

export function formatDayEventTime(
  event: CalendarEvent,
  dayIso: string,
  scale: "month" | "week"
): string {
  const allDayLabel = scale === "week" ? "All day" : "";
  if (!isMultiDay(event)) {
    if (event.startTime === null) return allDayLabel;
    return scale === "week" && event.endTime !== null
      ? `${formatTime(event.startTime)} – ${formatTime(event.endTime)}`
      : formatTime(event.startTime);
  }
  if (dayIso === event.eventDate) {
    return event.startTime !== null ? `Starts ${formatTime(event.startTime)}` : allDayLabel;
  }
  if (dayIso === event.endDate) {
    return event.endTime !== null ? `Ends ${formatTime(event.endTime)}` : allDayLabel;
  }
  return allDayLabel;
}

export function formatTime(hhmm: string): string {
  const [hourRaw = 0, minute = 0] = hhmm.split(":").map(Number);
  const suffix = hourRaw >= 12 ? "PM" : "AM";
  const hour12 = hourRaw % 12 === 0 ? 12 : hourRaw % 12;
  return `${hour12}:${pad(minute)} ${suffix}`;
}

const formatDateShort = (iso: string, includeYear: boolean) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
  }).format(toUtcDate(iso));

const formatDateWithWeekday = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(toUtcDate(iso));

export function formatEventSchedule(
  item: Pick<CalendarEvent, "eventDate" | "endDate" | "startTime" | "endTime">
): string | null {
  if (item.eventDate === null) return null;
  if (isMultiDay(item) && item.endDate !== null) {
    const sameYear = parseIsoDate(item.eventDate).year === parseIsoDate(item.endDate).year;
    const startPart = formatDateShort(item.eventDate, !sameYear);
    const endPart = formatDateShort(item.endDate, true);
    if (item.startTime !== null && item.endTime !== null) {
      return `${startPart} at ${formatTime(item.startTime)} – ${endPart} at ${formatTime(item.endTime)} PT`;
    }
    if (item.startTime !== null) {
      return `${startPart} (starts ${formatTime(item.startTime)} PT) – ${endPart}`;
    }
    return `${startPart} – ${endPart}`;
  }
  const datePart = formatDateWithWeekday(item.eventDate);
  if (item.startTime === null) return datePart;
  const timePart =
    item.endTime === null
      ? formatTime(item.startTime)
      : `${formatTime(item.startTime)} – ${formatTime(item.endTime)}`;
  return `${datePart} · ${timePart} PT`;
}

export function formatMonthHeading(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(toUtcDate(iso));
}

export function formatWeekHeading(days: string[]): string {
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last) return "";
  const a = parseIsoDate(first);
  const b = parseIsoDate(last);
  if (a.year !== b.year) {
    return `${formatDateShort(first, true)} – ${formatDateShort(last, true)}`;
  }
  if (a.month !== b.month) {
    return `${formatDateShort(first, false)} – ${formatDateShort(last, true)}`;
  }
  const month = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" }).format(
    toUtcDate(first)
  );
  return `${month} ${a.day} – ${b.day}, ${a.year}`;
}

export function formatDayShort(iso: string): { weekday: string; day: number; monthShort: string } {
  const date = toUtcDate(iso);
  return {
    weekday: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(date),
    day: date.getUTCDate(),
    monthShort: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" }).format(date),
  };
}

export function formatPostedDate(isoTimestamp: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(isoTimestamp));
}

export type TextSegment =
  { type: "text"; value: string } | { type: "link"; value: string; href: string };

/** Splits plain text into text and safe http(s) link segments without HTML injection. */
export function splitTextWithLinks(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  const pattern = /https?:\/\/[^\s<>]+/g;
  let lastIndex = 0;

  const pushText = (value: string) => {
    const previous = segments[segments.length - 1];
    if (previous?.type === "text") previous.value += value;
    else segments.push({ type: "text", value });
  };

  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    const raw = match[0];
    if (start > lastIndex) pushText(text.slice(lastIndex, start));
    const clean = raw.replace(/[.,;:!?)]+$/, "");
    const trailing = raw.slice(clean.length);
    if (clean.length > 0 && URL.canParse(clean)) {
      segments.push({ type: "link", value: clean, href: clean });
      if (trailing.length > 0) pushText(trailing);
    } else {
      pushText(raw);
    }
    lastIndex = start + raw.length;
  }

  if (lastIndex < text.length) pushText(text.slice(lastIndex));
  return segments;
}

export type ScheduleDraft = {
  eventDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
};

const toMinutes = (hhmm: string): number | undefined => {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return undefined;
  return hour * 60 + minute;
};

const fromMinutes = (total: number): string => `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;

function addMinute(hhmm: string): string | undefined {
  const total = toMinutes(hhmm);
  return total === undefined || total >= 1439 ? undefined : fromMinutes(total + 1);
}

function subtractMinute(hhmm: string): string | undefined {
  const total = toMinutes(hhmm);
  return total === undefined || total <= 0 ? undefined : fromMinutes(total - 1);
}

export function scheduleBounds(draft: ScheduleDraft) {
  const singleDay = draft.endDate === "" || draft.endDate === draft.eventDate;
  return {
    eventDateMax: draft.endDate || undefined,
    endDateMin: draft.eventDate || undefined,
    singleDay,
    startTimeMax:
      singleDay && draft.endTime !== "" ? (subtractMinute(draft.endTime) ?? "00:00") : undefined,
    endTimeMin:
      singleDay && draft.startTime !== "" ? (addMinute(draft.startTime) ?? "23:59") : undefined,
    eventDateRequired: draft.endDate !== "" || draft.startTime !== "" || draft.endTime !== "",
    startTimeRequired: draft.endTime !== "",
  };
}

export function scheduleOrderError(draft: ScheduleDraft): string | undefined {
  if (draft.eventDate !== "" && draft.endDate !== "" && draft.endDate < draft.eventDate) {
    return "End date cannot be before start date.";
  }
  const singleDay = draft.endDate === "" || draft.endDate === draft.eventDate;
  if (
    singleDay &&
    draft.startTime !== "" &&
    draft.endTime !== "" &&
    draft.endTime <= draft.startTime
  ) {
    return "End time must be after start time.";
  }
  return undefined;
}
