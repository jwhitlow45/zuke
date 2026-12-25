"use client";

import { api, ApiError } from "./api";

/** For what an ended session should not stand in the way of, since it leads to signing in again. */
export const evenSignedOut = (err: unknown) => { if (!(err instanceof ApiError && err.status === 401)) throw err; };

/** Starts Zuke again with everything fetched anew, past whatever the browser has kept. */
export async function reloadZuke(): Promise<void> {
  // The answer tells the browser to empty its cache for this site. Older ones ignore that, so everything on the page is also fetched again by hand.
  await api("reload", { body: {} }).catch(evenSignedOut);
  const files = performance.getEntriesByType("resource").map((r) => r.name).filter((url) => url.startsWith(location.origin) && !url.includes("/api/"));
  await Promise.allSettled([location.href, ...new Set(files)].map((url) => fetch(url, { cache: "reload" })));
  location.reload();
  // Whoever waits for this does so until the page is gone.
  await new Promise(() => {});
}
