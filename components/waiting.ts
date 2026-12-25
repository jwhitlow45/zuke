"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";

/** How many entries wait for review. Every page counts them again and tells the menu, which stays in place between pages. */

let known: number | null = null;
let listeners: (() => void)[] = [];
const subscribe = (listen: () => void) => {
  listeners = [...listeners, listen];
  return () => { listeners = listeners.filter((l) => l !== listen); };
};

export function Waiting({ count }: { count: number }) {
  useLayoutEffect(() => {
    known = count;
    for (const listen of listeners) listen();
  }, [count]);
  return null;
}

/** `first` is what the server counted for the menu itself, until a page says otherwise. */
export const useWaiting = (first: number) => useSyncExternalStore(subscribe, () => known ?? first, () => first);
