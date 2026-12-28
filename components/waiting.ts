"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import type { Counts } from "@/lib/menu";
import { api } from "./api";

/** Every page counts again what the menu shows on its tabs, and tells the menu, which stays in place between pages. */

let known: Counts | null = null;
let listeners: (() => void)[] = [];
const subscribe = (listen: () => void) => {
  listeners = [...listeners, listen];
  return () => { listeners = listeners.filter((l) => l !== listen); };
};
const learn = (counts: Counts) => {
  known = counts;
  for (const listen of listeners) listen();
};

export function Waiting({ review, due, today }: Counts) {
  useLayoutEffect(() => learn({ review, due, today }), [review, due, today]);
  return null;
}

/** The cards that are due, from a page that has just asked for them. */
export const tellDue = (due: number | null) => { if (known && due !== null && due !== known.due) learn({ ...known, due }); };

/** After a choice about what the menu shows. */
export const countAgain = () => void api<Counts>("menu").then(learn, () => {});
/** How much of the goal for today is done, once a page has said so. */
export const useToday = () => useSyncExternalStore(subscribe, () => known?.today ?? null, () => null);

/** `first` is what the server counted for the menu itself, until a page says otherwise. */
export const useWaiting = (first: Counts) => useSyncExternalStore(subscribe, () => known ?? first, () => first);
