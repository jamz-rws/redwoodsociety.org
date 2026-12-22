import { roles, type Role } from "../../src/access";
import { href } from "./page";

export type SessionUser = { id: number; role: Role };

/** Fetches the current session user's id and role without loading the account bundle. */
export async function fetchSession(fetcher: typeof fetch = fetch): Promise<SessionUser | null> {
  try {
    const response = await fetcher(href("/trpc/me"), {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { result?: { data?: unknown } };
    const data = body.result?.data;
    if (!data || typeof data !== "object") return null;
    const { id, role } = data as { id?: unknown; role?: unknown };
    if (
      typeof id !== "number" ||
      typeof role !== "string" ||
      !(roles as readonly string[]).includes(role)
    ) {
      return null;
    }
    return { id, role: role as Role };
  } catch {
    return null;
  }
}
