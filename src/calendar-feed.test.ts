import { describe, expect, it } from "vitest";
import {
  escapeIcsText,
  foldIcsLine,
  renderIcsCalendar,
  type CalendarFeedEvent,
} from "./calendar-feed";

const baseEvent: CalendarFeedEvent = {
  id: 1,
  title: "Trail Workday",
  body: "Meet at the north gate.",
  eventDate: "2026-05-10",
  endDate: null,
  startTime: null,
  endTime: null,
  location: "",
  updatedAt: new Date("2026-04-01T15:04:05.000Z"),
};

function makeEvent(overrides: Partial<CalendarFeedEvent> = {}): CalendarFeedEvent {
  return { ...baseEvent, ...overrides };
}

function unfoldLines(ics: string): string[] {
  return ics.replace(/\r\n /g, "").split("\r\n").slice(0, -1);
}

describe("escapeIcsText", () => {
  it("escapes backslashes, semicolons, commas, and all newline styles", () => {
    expect(escapeIcsText("a\\b;c,d\r\ne\rf\ng")).toBe("a\\\\b\\;c\\,d\\ne\\nf\\ng");
  });

  it("escapes a literal backslash-n without turning it into a newline escape", () => {
    expect(escapeIcsText("path\\new")).toBe("path\\\\new");
  });
});

describe("foldIcsLine", () => {
  it("leaves lines up to 75 octets unchanged", () => {
    const exact = "A".repeat(75);
    expect(foldIcsLine(exact)).toBe(exact);
    expect(foldIcsLine("")).toBe("");
  });

  it("folds long ASCII lines at 75 octets with a leading space on continuations", () => {
    const input = "X".repeat(200);
    const folded = foldIcsLine(input);
    const parts = folded.split("\r\n");

    expect(parts.length).toBeGreaterThan(1);
    for (const [index, part] of parts.entries()) {
      expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(75);
      if (index > 0) {
        expect(part.startsWith(" ")).toBe(true);
      }
    }
    expect(folded.replace(/\r\n /g, "")).toBe(input);
  });

  it("never splits multi-byte accented characters or emoji surrogate pairs", () => {
    const accented = `${"a".repeat(74)}é${"b".repeat(73)}é`;
    const emoji = `${"a".repeat(73)}🌲${"b".repeat(71)}🌲🌲`;

    for (const input of [accented, emoji]) {
      const folded = foldIcsLine(input);
      const parts = folded.split("\r\n");

      for (const part of parts) {
        expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(75);
        expect(Buffer.from(part, "utf8").toString("utf8")).toBe(part);
      }
      expect(folded.replace(/\r\n /g, "")).toBe(input);
      expect(parts[0]).not.toMatch(/[\uD800-\uDBFF]$/);
    }
  });
});

describe("renderIcsCalendar", () => {
  it("renders a valid empty calendar with CRLF line endings and VTIMEZONE", () => {
    const ics = renderIcsCalendar([], { domain: "redwoodsociety.org" });

    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(ics).not.toContain("BEGIN:VEVENT");

    const lines = unfoldLines(ics);
    expect(lines).toEqual([
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//The Redwood Society//Announcements//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:The Redwood Society",
      "X-WR-TIMEZONE:America/Los_Angeles",
      "BEGIN:VTIMEZONE",
      "TZID:America/Los_Angeles",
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
      "END:VCALENDAR",
    ]);
  });

  it("escapes a custom calendar name", () => {
    const ics = renderIcsCalendar([], {
      domain: "redwoodsociety.org",
      calName: "Redwood; Events, 2026",
    });

    expect(unfoldLines(ics)).toContain("X-WR-CALNAME:Redwood\\; Events\\, 2026");
  });

  it("renders all-day single-day and multi-day events with exclusive DTEND", () => {
    const ics = renderIcsCalendar(
      [
        makeEvent({ id: 1, eventDate: "2026-05-10", endDate: null }),
        makeEvent({ id: 2, eventDate: "2026-05-10", endDate: "2026-05-12" }),
      ],
      { domain: "redwoodsociety.org" }
    );

    const lines = unfoldLines(ics);
    expect(lines).toContain("UID:announcement-1@redwoodsociety.org");
    expect(lines).toContain("DTSTAMP:20260401T150405Z");
    expect(lines).toContain("LAST-MODIFIED:20260401T150405Z");
    expect(lines).toContain("DTSTART;VALUE=DATE:20260510");
    expect(lines).toContain("DTEND;VALUE=DATE:20260511");
    expect(lines).toContain("DTEND;VALUE=DATE:20260513");
  });

  it.each([
    ["2026-01-31", "20260201"],
    ["2026-12-31", "20270101"],
    ["2024-02-28", "20240229"],
    ["2024-02-29", "20240301"],
    ["2025-02-28", "20250301"],
    ["2026-03-08", "20260309"],
    ["2026-11-01", "20261102"],
  ])("rolls exclusive all-day DTEND from %s to %s", (eventDate, expectedEnd) => {
    const ics = renderIcsCalendar([makeEvent({ eventDate })], { domain: "redwoodsociety.org" });
    expect(unfoldLines(ics)).toContain(`DTEND;VALUE=DATE:${expectedEnd}`);
  });

  it("renders single-day timed events with endTime or a one-hour duration fallback", () => {
    const ics = renderIcsCalendar(
      [
        makeEvent({ id: 3, eventDate: "2026-06-15", startTime: "09:30", endTime: "11:45" }),
        makeEvent({ id: 4, eventDate: "2026-06-16", startTime: "18:00", endTime: null }),
        makeEvent({
          id: 5,
          eventDate: "2026-06-17",
          endDate: "2026-06-17",
          startTime: "14:00",
          endTime: null,
        }),
      ],
      { domain: "redwoodsociety.org" }
    );

    const lines = unfoldLines(ics);
    expect(lines).toContain("DTSTART;TZID=America/Los_Angeles:20260615T093000");
    expect(lines).toContain("DTEND;TZID=America/Los_Angeles:20260615T114500");
    expect(lines).toContain("DTSTART;TZID=America/Los_Angeles:20260616T180000");
    expect(lines).toContain("DTSTART;TZID=America/Los_Angeles:20260617T140000");
    expect(lines.filter((line) => line === "DURATION:PT1H")).toHaveLength(2);
  });

  it("renders multi-day timed events with endTime or 235900 fallback", () => {
    const ics = renderIcsCalendar(
      [
        makeEvent({
          id: 6,
          eventDate: "2026-07-03",
          endDate: "2026-07-05",
          startTime: "16:00",
          endTime: "10:30",
        }),
        makeEvent({
          id: 7,
          eventDate: "2026-07-10",
          endDate: "2026-07-12",
          startTime: "17:00",
          endTime: null,
        }),
      ],
      { domain: "redwoodsociety.org" }
    );

    const lines = unfoldLines(ics);
    expect(lines).toContain("DTSTART;TZID=America/Los_Angeles:20260703T160000");
    expect(lines).toContain("DTEND;TZID=America/Los_Angeles:20260705T103000");
    expect(lines).toContain("DTSTART;TZID=America/Los_Angeles:20260710T170000");
    expect(lines).toContain("DTEND;TZID=America/Los_Angeles:20260712T235900");
  });

  it("includes escaped LOCATION only when non-empty", () => {
    const withLocation = renderIcsCalendar([makeEvent({ location: "Camp Redwood; Pine, CA" })], {
      domain: "redwoodsociety.org",
    });
    const withoutLocation = renderIcsCalendar([makeEvent({ location: "" })], {
      domain: "redwoodsociety.org",
    });

    expect(unfoldLines(withLocation)).toContain("LOCATION:Camp Redwood\\; Pine\\, CA");
    expect(unfoldLines(withoutLocation).some((line) => line.startsWith("LOCATION:"))).toBe(false);
  });

  it("folds every emitted line to at most 75 UTF-8 octets and escapes event text", () => {
    const title = `Annual Retreat 🌲 ${"Gathering ".repeat(8)}`;
    const body = `Line one; with comma, and backslash\\.\nSecond line ${"é".repeat(45)}`;
    const ics = renderIcsCalendar([makeEvent({ title, body, location: "Main Lodge" })], {
      domain: "redwoodsociety.org",
    });

    const rawLines = ics.split("\r\n").slice(0, -1);
    for (const rawLine of rawLines) {
      expect(Buffer.byteLength(rawLine, "utf8")).toBeLessThanOrEqual(75);
      expect(Buffer.from(rawLine, "utf8").toString("utf8")).toBe(rawLine);
    }

    const lines = unfoldLines(ics);
    expect(lines).toContain(`SUMMARY:${escapeIcsText(title)}`);
    expect(lines).toContain(`DESCRIPTION:${escapeIcsText(body)}`);
  });
});
