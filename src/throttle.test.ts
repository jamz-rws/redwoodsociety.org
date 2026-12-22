import { expect, it } from "vitest";
import { Throttle } from "./throttle";

function setup() {
  const clock = { ms: 0 };
  return { clock, throttle: new Throttle(() => clock.ms) };
}

it("makes each failure after the fifth wait longer, up to a minute", () => {
  const { clock, throttle } = setup();
  for (let i = 0; i < 5; i++) expect(throttle.take("a", "ann")).toBe(0);
  const waits = Array.from({ length: 8 }, () => {
    const wait = throttle.take("a", "ann");
    clock.ms += wait * 1000;
    expect(throttle.take("a", "ann")).toBe(0);
    return wait;
  });
  expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
});

it("does not slow the same username from another address", () => {
  const { throttle } = setup();
  for (let i = 0; i < 100; i++) throttle.take("stranger", "ann");
  expect(throttle.take("home", "ann")).toBe(0);
});

it("slows one address that tries many usernames", () => {
  const { throttle } = setup();
  for (let i = 0; i < 30; i++) expect(throttle.take("a", `user${i}`)).toBe(0);
  expect(throttle.take("a", "another")).toBeGreaterThan(0);
});

it("forgets failures after a success, and after an hour", () => {
  const { clock, throttle } = setup();
  for (let i = 0; i < 5; i++) throttle.take("a", "ann");
  throttle.succeeded("a", "ann");
  expect(throttle.take("a", "ann")).toBe(0);
  for (let i = 0; i < 6; i++) throttle.take("a", "ann");
  clock.ms += 3_600_001;
  for (let i = 0; i < 5; i++) expect(throttle.take("a", "ann")).toBe(0);
});
