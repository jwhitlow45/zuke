"use client";

import { useEffect } from "react";
import type { TabId } from "@/lib/bar";

const CODE: Record<TabId, () => Promise<unknown>> = {
  today: () => import("./pages/Dashboard"), library: () => import("./pages/Watch"), cards: () => import("./pages/Flashcards"), words: () => import("./pages/Words"),
  log: () => import("./pages/Log"), history: () => import("./pages/History"), months: () => import("./pages/Recap"), settings: () => import("./pages/Settings"),
};

/** Fetches the code of the other tabs once this page has settled, so the first tap on each is as quick as the second. Only code: what is on them is asked for when they open. */
export function useTabsAhead(tabs: readonly TabId[]): void {
  const key = tabs.join();
  useEffect(() => {
    const timer = setTimeout(() => void Promise.allSettled(key.split(",").map((id) => CODE[id as TabId]())), 2000);
    return () => clearTimeout(timer);
  }, [key]);
}
