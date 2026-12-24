import { describe, expect, it } from "vitest";
import { checkinExpiry, generateCandidateSlots, scoreCandidate } from "./meetups";

describe("meetups helpers", () => {
  it("generates future Pacific-time slots for today, weekend, and week windows", () => {
    // Wed 2026-12-23 11:30 PT (19:30 UTC).
    const now = new Date("2026-12-23T19:30:00.000Z");

    const today = generateCandidateSlots("today", "this_week", now);
    expect(today.length).toBeGreaterThanOrEqual(4);
    expect(today[0]).toEqual({ eventDate: "2026-12-23", startTime: "14:00", endTime: "16:00" });

    const weekend = generateCandidateSlots("this_week", "this_weekend", now);
    expect(weekend.length).toBeGreaterThanOrEqual(4);
    // Saturday 2026-12-26.
    expect(weekend[0]?.eventDate).toBe("2026-12-26");

    const week = generateCandidateSlots("this_week", "this_week", now);
    expect(week.length).toBeGreaterThanOrEqual(6);
    expect(week.every((s) => s.endTime > s.startTime)).toBe(true);
  });

  it("sets finite future check-in expiry for every window", () => {
    const now = new Date("2026-12-23T19:30:00.000Z");
    expect(checkinExpiry("today", now).getTime()).toBe(now.getTime() + 12 * 3_600_000);
    expect(checkinExpiry("this_weekend", now).getTime()).toBeGreaterThan(now.getTime());
    expect(checkinExpiry("this_week", now).getTime()).toBe(now.getTime() + 7 * 86_400_000);
  });

  it("prefers fair drive times and gives a slight nudge to named spots over generic towns", () => {
    const fair = scoreCandidate(40, 42, "town");
    const skewed = scoreCandidate(20, 62, "town");
    const cafeTie = scoreCandidate(40, 42, "cafe");
    expect(fair).toBeLessThan(skewed);
    expect(cafeTie).toBeLessThan(fair);
  });
});
