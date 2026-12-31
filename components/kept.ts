"use client";

import { useCallback, useSyncExternalStore } from "react";
import { hearers } from "./hearers";

/** What is kept on the device rather than for the account, because a phone and a desk want different things. */

const { listen, tell } = hearers();

/** What cannot be read counts as nothing kept. */
export function parsed<T>(text: string | null): T | null {
  try {
    return JSON.parse(text ?? "null") as T | null;
  } catch {
    return null;
  }
}
export const readKept = <T>(key: string) => parsed<T>(localStorage.getItem(key));

/**
 * What is kept under a name, the same for everything on the page that uses it.
 * Read straight from storage, so what only draws in the browser, such as a
 * video, never opens one way and jumps to another.
 */
export function useKept(key: string) {
  const kept = useSyncExternalStore(listen, () => localStorage.getItem(key), () => null);
  const keep = useCallback((to: string) => { localStorage.setItem(key, to); tell(); }, [key]);
  return [kept, keep] as const;
}

export type Switch = { on: boolean; turn: (to: boolean) => void; toggle: () => void };
/** `first` is how it is until somebody turns it. */
export function useKeptSwitch(key: string, first: boolean): Switch {
  const [kept, keep] = useKept(key), on = first ? kept !== "off" : kept === "on";
  const turn = useCallback((to: boolean) => keep(to ? "on" : "off"), [keep]);
  return { on, turn, toggle: useCallback(() => turn(!on), [turn, on]) };
}

/** Coming back later than this is a new visit. */
const SAME_VISIT = 6 * 3600_000;
export const isFresh = <T extends { at: number }>(kept: T | null, now = Date.now()): kept is T => !!kept && now - kept.at < SAME_VISIT;
