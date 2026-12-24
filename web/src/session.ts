import { can, roles, type Role } from "../../src/access";
import type { TopAction } from "./Layout";
import { href, type PageKind } from "./page";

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

/** Signs the current browser session out without loading the account bundle. */
export async function signOutSession(fetcher: typeof fetch = fetch): Promise<void> {
  let response: Response;
  try {
    response = await fetcher(href("/trpc/logout"), {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
    });
  } catch {
    throw new Error("Could not sign out. Try again.");
  }
  if (!response.ok) {
    throw new Error("Could not sign out. Try again.");
  }
}

/** Primary topnav links visible to a signed-in user based on their role. */
export function signedInTopActions(user: SessionUser, current?: PageKind): TopAction[] {
  const actions: TopAction[] = [
    { label: "Announcements", to: "/announcements/", current: current === "announcements" },
  ];
  if (can(user, "read", { type: "feed" })) {
    actions.push({ label: "Feed", to: "/feed/", current: current === "feed" });
  }
  if (can(user, "read", { type: "meetups" })) {
    actions.push({ label: "Meetups", to: "/meetups/", current: current === "meetups" });
  }
  if (can(user, "read", { type: "profiles" })) {
    actions.push({ label: "Members", to: "/members/", current: current === "members" });
  }
  return actions;
}
