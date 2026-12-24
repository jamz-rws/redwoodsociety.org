import { describe, expect, it, vi } from "vitest";
import { fetchSession, signedInTopActions, signOutSession } from "./session";

describe("fetchSession", () => {
  it("returns id and role when /trpc/me returns a valid user", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ result: { data: { id: 1, username: "jamz", role: "admin" } } })
        )
    ) as unknown as typeof fetch;

    expect(await fetchSession(fetcher)).toEqual({ id: 1, role: "admin" });
    expect(fetcher).toHaveBeenCalledWith("/trpc/me", {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    });
  });

  it("returns null when /trpc/me returns null", async () => {
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ result: { data: null } }))
    ) as unknown as typeof fetch;
    expect(await fetchSession(fetcher)).toBeNull();
  });

  it("returns null when /trpc/me returns an invalid role or id", async () => {
    const badRole = vi.fn(
      async () => new Response(JSON.stringify({ result: { data: { id: 1, role: "owner" } } }))
    ) as unknown as typeof fetch;
    const badId = vi.fn(
      async () => new Response(JSON.stringify({ result: { data: { id: "1", role: "admin" } } }))
    ) as unknown as typeof fetch;
    expect(await fetchSession(badRole)).toBeNull();
    expect(await fetchSession(badId)).toBeNull();
  });

  it("returns null on non-OK HTTP responses", async () => {
    const fetcher = vi.fn(
      async () => new Response("error", { status: 500 })
    ) as unknown as typeof fetch;
    expect(await fetchSession(fetcher)).toBeNull();
  });

  it("returns null when fetch throws", async () => {
    const fetcher = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await fetchSession(fetcher)).toBeNull();
  });
});

describe("signOutSession", () => {
  it("POSTs to /trpc/logout with same-origin credentials", async () => {
    const fetcher = vi.fn(async () => new Response("{}")) as unknown as typeof fetch;
    await signOutSession(fetcher);
    expect(fetcher).toHaveBeenCalledWith("/trpc/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
    });
  });

  it("throws on non-OK or network errors", async () => {
    const badStatus = vi.fn(
      async () => new Response("fail", { status: 500 })
    ) as unknown as typeof fetch;
    const offline = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    await expect(signOutSession(badStatus)).rejects.toThrow("Could not sign out. Try again.");
    await expect(signOutSession(offline)).rejects.toThrow("Could not sign out. Try again.");
  });
});

describe("signedInTopActions", () => {
  it("shows Meetups, hides Members for associates, and marks the current page", () => {
    expect(signedInTopActions({ id: 1, role: "associate" }, "feed")).toEqual([
      { label: "Announcements", to: "/announcements/", current: false },
      { label: "Feed", to: "/feed/", current: true },
      { label: "Meetups", to: "/meetups/", current: false },
    ]);
  });

  it.each(["member", "leadership", "admin"] as const)(
    "shows Meetups and Members for %s",
    (role) => {
      expect(signedInTopActions({ id: 1, role }, "members")).toEqual([
        { label: "Announcements", to: "/announcements/", current: false },
        { label: "Feed", to: "/feed/", current: false },
        { label: "Meetups", to: "/meetups/", current: false },
        { label: "Members", to: "/members/", current: true },
      ]);
    }
  );
});
