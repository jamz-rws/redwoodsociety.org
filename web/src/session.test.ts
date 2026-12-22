import { describe, expect, it, vi } from "vitest";
import { fetchSession } from "./session";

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
