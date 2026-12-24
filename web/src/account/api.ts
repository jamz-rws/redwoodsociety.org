import { createTRPCClient, httpLink, TRPCClientError } from "@trpc/client";
import type { inferRouterOutputs } from "@trpc/server";
import { useEffect, useState } from "react";
import type { AppRouter } from "../../../src/router";
import { href } from "../page";

export const api = createTRPCClient<AppRouter>({ links: [httpLink({ url: "/trpc" })] });

export type Member = inferRouterOutputs<AppRouter>["members"][number];
export type Announcement = inferRouterOutputs<AppRouter>["announcements"][number];
export type FeedPageData = inferRouterOutputs<AppRouter>["feedEntries"];
export type FeedEntry = FeedPageData["entries"][number];
export type MeetupState = inferRouterOutputs<AppRouter>["meetupState"];
export type MeetupPendingSummary = inferRouterOutputs<AppRouter>["meetupPendingSummary"][number];
export type NearbyMeetupPlace = inferRouterOutputs<AppRouter>["nearbyMeetupPlaces"][number];

export const go = (path: string) => window.location.assign(href(path));

export function message(error: unknown): string {
  // The server's own messages are written for people. Anything else is a failed connection.
  return error instanceof TRPCClientError && error.data
    ? error.message
    : "Could not reach the server. Try again in a minute.";
}

export const signedOut = (error: unknown) =>
  error instanceof TRPCClientError && error.data?.code === "UNAUTHORIZED";

/** Runs one thing at a time and keeps what to tell the person about it. */
export function useAction() {
  const [state, setState] = useState<{ busy: boolean; error?: string; done?: string }>({
    busy: false,
  });
  const run = async (work: () => Promise<string | void>) => {
    if (state.busy) return;
    setState({ busy: true });
    try {
      const done = await work();
      setState({ busy: false, ...(done ? { done } : {}) });
    } catch (error) {
      setState({ busy: false, error: message(error) });
    }
  };
  return { ...state, run };
}

/** Loads something for a signed-in person, or sends them to sign in. */
export function useLoaded<T>(load: () => Promise<T | null>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const reload = async () => {
    try {
      const loaded = await load();
      if (loaded === null) go("/login/");
      else setData(loaded);
    } catch (e) {
      if (signedOut(e)) go("/login/");
      else setError(message(e));
    }
  };
  // Once, on arrival. `reload` is for after a change.
  useEffect(() => void reload(), []);
  return { data, error, reload };
}
