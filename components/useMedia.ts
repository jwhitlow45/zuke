"use client";

import { useCallback, useSyncExternalStore } from "react";

/** Whether the screen is as a media query says. Not on the server, which knows of no screen. */
export function useMedia(query: string): boolean {
  const watch = useCallback((changed: () => void) => {
    const screen = matchMedia(query);
    screen.addEventListener("change", changed);
    return () => screen.removeEventListener("change", changed);
  }, [query]);
  return useSyncExternalStore(watch, () => matchMedia(query).matches, () => false);
}
