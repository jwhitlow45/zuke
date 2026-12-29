"use client";

import { useSyncExternalStore } from "react";

/**
 * A number that changes several times a second, such as where a video is. Kept
 * out of the state of a page, because the whole page with its transcript would
 * render at each step for the two or three things that show it.
 */
export type Ticking = {
  now: () => number;
  set: (to: number) => void;
  /** Returns what stops it. */
  listen: (then: () => void) => () => void;
};

export function ticking(): Ticking {
  let at = 0;
  const listeners = new Set<() => void>();
  return {
    now: () => at,
    set: (to) => { if (Object.is(to, at)) return; at = to; for (const then of listeners) then(); },
    listen: (then) => { listeners.add(then); return () => { listeners.delete(then); }; },
  };
}

/** What follows from the number. A component that uses this renders again only once that is something else. */
export function useTicking<T extends string | number | boolean | null>(of: Ticking, what: (now: number) => T): T {
  const read = () => what(of.now());
  return useSyncExternalStore(of.listen, read, read);
}
