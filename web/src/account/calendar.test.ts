import { describe, expect, it } from "vitest";
import {
  eventsOnDay,
  formatDayEventTime,
  formatEventSchedule,
  formatTime,
  formatWeekHeading,
  monthGrid,
  scheduleBounds,
  scheduleOrderError,
  shiftMonth,
  splitTextWithLinks,
  weekDays,
} from "./calendar";

describe("monthGrid", () => {
  it("starts on Sunday, ends on Saturday, and covers December 2026 in 35 cells", () => {
    const grid = monthGrid("2026-12-15");
    expect(grid).toHaveLength(35);
    expect(grid[0]).toBe("2026-11-29");
    expect(grid[grid.length - 1]).toBe("2027-01-02");
  });

  it("uses 42 cells when a month spans six weeks", () => {
    // August 2026 starts on Saturday (index 6) with 31 days -> 37 cells -> 42.
    const grid = monthGrid("2026-08-01");
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe("2026-07-26");
    expect(grid[grid.length - 1]).toBe("2026-09-05");
  });

  it("handles leap-year February 2028", () => {
    const grid = monthGrid("2028-02-10");
    expect(grid).toContain("2028-02-29");
    expect(grid).not.toContain("2028-03-05");
  });
});

describe("weekDays and shiftMonth", () => {
  it("returns Sunday through Saturday across a year boundary", () => {
    expect(weekDays("2026-12-31")).toEqual([
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });

  it("shifts months cleanly across year boundaries", () => {
    expect(shiftMonth("2026-12-22", 1)).toBe("2027-01-01");
    expect(shiftMonth("2026-01-31", -1)).toBe("2025-12-01");
  });
});

describe("eventsOnDay", () => {
  const sample = [
    {
      title: "Evening dinner",
      eventDate: "2026-12-22",
      endDate: null,
      startTime: "18:30",
      endTime: "21:00",
    },
    {
      title: "Morning coffee",
      eventDate: "2026-12-22",
      endDate: null,
      startTime: "09:00",
      endTime: null,
    },
    {
      title: "Winter retreat",
      eventDate: "2026-12-21",
      endDate: "2026-12-23",
      startTime: null,
      endTime: null,
    },
    {
      title: "Undated note",
      eventDate: null,
      endDate: null,
      startTime: null,
      endTime: null,
    },
  ];

  it("includes multi-day spans and sorts all-day first, then start time", () => {
    expect(eventsOnDay(sample, "2026-12-22").map((e) => e.title)).toEqual([
      "Winter retreat",
      "Morning coffee",
      "Evening dinner",
    ]);
    expect(eventsOnDay(sample, "2026-12-21").map((e) => e.title)).toEqual(["Winter retreat"]);
    expect(eventsOnDay(sample, "2026-12-24")).toEqual([]);
  });

  it("sorts multi-day events by end time on their final day", () => {
    const events = [
      {
        title: "Afternoon meeting",
        eventDate: "2026-12-25",
        endDate: null,
        startTime: "14:00",
        endTime: "15:00",
      },
      {
        title: "Weekend camp",
        eventDate: "2026-12-23",
        endDate: "2026-12-25",
        startTime: "18:00",
        endTime: "10:00",
      },
    ];
    expect(eventsOnDay(events, "2026-12-25").map((e) => e.title)).toEqual([
      "Weekend camp",
      "Afternoon meeting",
    ]);
  });
});

describe("formatDayEventTime", () => {
  const multiTimed = {
    title: "Winter retreat",
    eventDate: "2026-12-23",
    endDate: "2026-12-25",
    startTime: "18:00",
    endTime: "10:00",
  };
  const multiAllDay = {
    title: "Founders week",
    eventDate: "2026-12-23",
    endDate: "2026-12-25",
    startTime: null,
    endTime: null,
  };
  const singleTimed = {
    title: "Dinner",
    eventDate: "2026-12-23",
    endDate: null,
    startTime: "18:30",
    endTime: "21:00",
  };

  it("labels start and end times on multi-day events", () => {
    expect(formatDayEventTime(multiTimed, "2026-12-23", "month")).toBe("Starts 6:00 PM");
    expect(formatDayEventTime(multiTimed, "2026-12-23", "week")).toBe("Starts 6:00 PM");
    expect(formatDayEventTime(multiTimed, "2026-12-24", "month")).toBe("");
    expect(formatDayEventTime(multiTimed, "2026-12-24", "week")).toBe("All day");
    expect(formatDayEventTime(multiTimed, "2026-12-25", "month")).toBe("Ends 10:00 AM");
    expect(formatDayEventTime(multiTimed, "2026-12-25", "week")).toBe("Ends 10:00 AM");
  });

  it("handles multi-day all-day and single-day events", () => {
    expect(formatDayEventTime(multiAllDay, "2026-12-23", "month")).toBe("");
    expect(formatDayEventTime(multiAllDay, "2026-12-25", "week")).toBe("All day");
    expect(formatDayEventTime(singleTimed, "2026-12-23", "month")).toBe("6:30 PM");
    expect(formatDayEventTime(singleTimed, "2026-12-23", "week")).toBe("6:30 PM – 9:00 PM");
  });
});

describe("formatting", () => {
  it("formats 24-hour times to 12-hour clock", () => {
    expect(formatTime("00:05")).toBe("12:05 AM");
    expect(formatTime("09:00")).toBe("9:00 AM");
    expect(formatTime("12:00")).toBe("12:00 PM");
    expect(formatTime("18:30")).toBe("6:30 PM");
  });

  it("formats single-day, timed, and multi-day event schedules", () => {
    expect(
      formatEventSchedule({ eventDate: null, endDate: null, startTime: null, endTime: null })
    ).toBeNull();
    expect(
      formatEventSchedule({
        eventDate: "2026-12-22",
        endDate: null,
        startTime: "18:30",
        endTime: "20:00",
      })
    ).toBe("Tue, Dec 22, 2026 · 6:30 PM – 8:00 PM PT");
    expect(
      formatEventSchedule({
        eventDate: "2026-12-30",
        endDate: "2027-01-02",
        startTime: null,
        endTime: null,
      })
    ).toBe("Dec 30, 2026 – Jan 2, 2027");
    expect(
      formatEventSchedule({
        eventDate: "2026-12-23",
        endDate: "2026-12-25",
        startTime: "18:00",
        endTime: "10:00",
      })
    ).toBe("Dec 23 at 6:00 PM – Dec 25, 2026 at 10:00 AM PT");
    expect(
      formatEventSchedule({
        eventDate: "2026-12-30",
        endDate: "2027-01-02",
        startTime: "18:00",
        endTime: null,
      })
    ).toBe("Dec 30, 2026 (starts 6:00 PM PT) – Jan 2, 2027");
  });

  it("formats week headings across same month, cross month, and cross year", () => {
    expect(formatWeekHeading(weekDays("2026-12-15"))).toBe("Dec 13 – 19, 2026");
    expect(formatWeekHeading(weekDays("2026-11-30"))).toBe("Nov 29 – Dec 5, 2026");
    expect(formatWeekHeading(weekDays("2026-12-31"))).toBe("Dec 27, 2026 – Jan 2, 2027");
  });
});

describe("splitTextWithLinks", () => {
  it("turns safe web URLs into link segments and trims trailing punctuation", () => {
    expect(
      splitTextWithLinks("See https://redwoodsociety.org/news, and https://example.com/a?b=1.")
    ).toEqual([
      { type: "text", value: "See " },
      {
        type: "link",
        value: "https://redwoodsociety.org/news",
        href: "https://redwoodsociety.org/news",
      },
      { type: "text", value: ", and " },
      { type: "link", value: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
      { type: "text", value: "." },
    ]);
  });

  it("leaves javascript: URLs and raw HTML as plain text", () => {
    expect(splitTextWithLinks("<b>hi</b> javascript:alert(1)")).toEqual([
      { type: "text", value: "<b>hi</b> javascript:alert(1)" },
    ]);
  });
});

describe("scheduleBounds and scheduleOrderError", () => {
  it("sets bidirectional date bounds and requires start date when end date is chosen", () => {
    expect(
      scheduleBounds({ eventDate: "2026-12-24", endDate: "", startTime: "", endTime: "" })
    ).toMatchObject({
      endDateMin: "2026-12-24",
      eventDateMax: undefined,
      eventDateRequired: false,
    });

    expect(
      scheduleBounds({ eventDate: "", endDate: "2026-12-23", startTime: "", endTime: "" })
    ).toMatchObject({
      eventDateMax: "2026-12-23",
      endDateMin: undefined,
      eventDateRequired: true,
    });
  });

  it("sets bidirectional time bounds on single-day events", () => {
    expect(
      scheduleBounds({ eventDate: "2026-12-24", endDate: "", startTime: "09:59", endTime: "" })
    ).toMatchObject({
      endTimeMin: "10:00",
      startTimeMax: undefined,
    });
    expect(
      scheduleBounds({ eventDate: "2026-12-24", endDate: "", startTime: "23:59", endTime: "" })
    ).toMatchObject({
      endTimeMin: "23:59",
    });

    expect(
      scheduleBounds({ eventDate: "", endDate: "", startTime: "", endTime: "10:00" })
    ).toMatchObject({
      startTimeMax: "09:59",
      startTimeRequired: true,
      eventDateRequired: true,
    });
    expect(
      scheduleBounds({ eventDate: "", endDate: "", startTime: "", endTime: "00:00" })
    ).toMatchObject({
      startTimeMax: "00:00",
    });
  });

  it("lifts time bounds on multi-day events", () => {
    expect(
      scheduleBounds({
        eventDate: "2026-12-24",
        endDate: "2026-12-26",
        startTime: "18:00",
        endTime: "10:00",
      })
    ).toMatchObject({
      singleDay: false,
      startTimeMax: undefined,
      endTimeMin: undefined,
    });
  });

  it("reports ordering errors only when paired bounds are reversed", () => {
    expect(
      scheduleOrderError({
        eventDate: "2026-12-24",
        endDate: "2026-12-23",
        startTime: "",
        endTime: "",
      })
    ).toBe("End date cannot be before start date.");
    expect(
      scheduleOrderError({
        eventDate: "2026-12-24",
        endDate: "",
        startTime: "14:00",
        endTime: "14:00",
      })
    ).toBe("End time must be after start time.");
    expect(
      scheduleOrderError({
        eventDate: "2026-12-24",
        endDate: "2026-12-24",
        startTime: "14:00",
        endTime: "13:00",
      })
    ).toBe("End time must be after start time.");
    expect(
      scheduleOrderError({
        eventDate: "2026-12-24",
        endDate: "2026-12-25",
        startTime: "18:00",
        endTime: "10:00",
      })
    ).toBeUndefined();
    expect(
      scheduleOrderError({ eventDate: "", endDate: "2026-12-23", startTime: "", endTime: "" })
    ).toBeUndefined();
    expect(
      scheduleOrderError({ eventDate: "", endDate: "", startTime: "", endTime: "10:00" })
    ).toBeUndefined();
  });
});
