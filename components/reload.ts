"use client";

import { api, ApiError } from "./api";

/** For what an ended session should not stand in the way of, since it leads to signing in again. */
export const evenSignedOut = (err: unknown) => { if (!(err instanceof ApiError && err.status === 401)) throw err; };

/** Fetches everything on this page anew, past whatever the browser has kept. */
export async function fetchAnew(): Promise<void> {
  // The answer tells the browser to empty its cache for this site. Older ones ignore that, so everything on the page is also fetched again by hand.
  await api("reload", { body: {} }).catch(evenSignedOut);
  const files = performance.getEntriesByType("resource").map((r) => r.name).filter((url) => url.startsWith(location.origin) && !url.includes("/api/"));
  await Promise.allSettled([location.href, ...new Set(files)].map((url) => fetch(url, { cache: "reload" })));
}

let cancel: (() => void) | null = null;

/** Starts Zuke again, once `first` is done. Whoever waits for this does so until the page is gone, or another one was opened instead. */
export async function reloadZuke(first?: () => Promise<void>): Promise<void> {
  const cancelled = new Promise<void>((done) => { cancel = done; }), mine = cancel;
  const reload = async () => {
    await first?.();
    if (cancel !== mine) return;
    location.reload();
    await cancelled;
  };
  try {
    await Promise.race([cancelled, reload()]);
  } finally {
    if (cancel === mine) cancel = null;
  }
}

/**
 * Called as another page opens. A reload goes to the address it began at, so it
 * would bring back the page that was just left. After an update of Zuke the
 * other page loads in full by itself, so nothing is lost without the reload.
 */
export function cancelReload(): void {
  if (!cancel) return;
  cancel();
  cancel = null;
  // One that the browser has already begun ends only this way.
  window.stop();
}
