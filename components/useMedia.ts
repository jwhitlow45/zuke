"use client";

import { useCallback, useSyncExternalStore } from "react";

/** A computer. Nothing says whether there is a keyboard, and where there is a mouse there nearly always is. */
export const HAS_KEYS = "(hover: hover) and (pointer: fine)";

/** Whether the screen is as a media query says. Not on the server, which knows of no screen. */
export function useMedia(query: string): boolean {
  const watch = useCallback((changed: () => void) => {
    const screen = matchMedia(query);
    screen.addEventListener("change", changed);
    return () => screen.removeEventListener("change", changed);
  }, [query]);
  return useSyncExternalStore(watch, () => matchMedia(query).matches, () => false);
}
