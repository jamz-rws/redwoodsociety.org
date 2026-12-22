import { describe, expect, it, vi } from "vitest";
import { isSignedIn } from "./session";

describe("isSignedIn", () => {
  it("returns true when /trpc/me returns a user", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ result: { data: { id: 1, username: "jamz", role: "admin" } } })
        )
    ) as unknown as typeof fetch;

    expect(await isSignedIn(fetcher)).toBe(true);
    expect(fetcher).toHaveBeenCalledWith("/trpc/me", {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    });
  });

  it("returns false when /trpc/me returns null", async () => {
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ result: { data: null } }))
    ) as unknown as typeof fetch;
    expect(await isSignedIn(fetcher)).toBe(false);
  });

  it("returns false on non-OK HTTP responses", async () => {
    const fetcher = vi.fn(
      async () => new Response("error", { status: 500 })
    ) as unknown as typeof fetch;
    expect(await isSignedIn(fetcher)).toBe(false);
  });

  it("returns false when fetch throws", async () => {
    const fetcher = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await isSignedIn(fetcher)).toBe(false);
  });
});
