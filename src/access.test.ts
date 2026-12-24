import { describe, expect, it } from "vitest";
import { areaForRole, areas, can, roles, type Area, type Role } from "./access";

// Typed out again on purpose: changing who may do what should take two edits.
const expected: Record<Area, Record<Role, "-" | "r" | "rw">> = {
  announcements: { associate: "r", member: "rw", leadership: "rw", admin: "rw" },
  feed: { associate: "r", member: "rw", leadership: "rw", admin: "rw" },
  meetups: { associate: "rw", member: "rw", leadership: "rw", admin: "rw" },
  profiles: { associate: "-", member: "r", leadership: "rw", admin: "rw" },
  chats: { associate: "-", member: "r", leadership: "rw", admin: "rw" },
  jobs: { associate: "-", member: "r", leadership: "rw", admin: "rw" },
  amenities: { associate: "-", member: "r", leadership: "rw", admin: "rw" },
  membership: { associate: "-", member: "-", leadership: "rw", admin: "rw" },
  admin: { associate: "-", member: "-", leadership: "-", admin: "rw" },
};

describe("can", () => {
  it("has an expectation for every area", () => {
    expect(Object.keys(expected).sort()).toEqual([...areas].sort());
  });

  it.each(areas.flatMap((area) => roles.map((role) => ({ area, role }))))(
    "$role in $area",
    ({ area, role }) => {
      const user = { id: 1, role };
      expect(can(user, "read", { type: area })).toBe(expected[area][role] !== "-");
      expect(can(user, "write", { type: area })).toBe(expected[area][role] === "rw");
    }
  );

  it.each(roles)("lets %s edit their own profile", (role) => {
    expect(can({ id: 1, role }, "write", { type: "profiles", id: 1 })).toBe(true);
    expect(can({ id: 1, role }, "write", { type: "profiles", id: 2 })).toBe(
      role === "leadership" || role === "admin"
    );
  });
});

it("puts leadership and admin accounts in the admin area", () => {
  expect(roles.map(areaForRole)).toEqual(["membership", "membership", "admin", "admin"]);
});
