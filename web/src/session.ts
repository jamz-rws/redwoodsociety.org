import { href } from "./page";

/** Checks whether the browser has a live session without loading the account bundle. */
export async function isSignedIn(fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetcher(href("/trpc/me"), {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { result?: { data?: unknown } };
    return body.result?.data != null;
  } catch {
    return false;
  }
}
