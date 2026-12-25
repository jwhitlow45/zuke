"use client";

import { useEffect } from "react";

/** Fetches the code of the other tabs once this page has settled, so the first tap on each is as quick as the second. Only code: what is on them is asked for when they open. */
export function useTabsAhead(): void {
  useEffect(() => {
    const timer = setTimeout(() => {
      void Promise.allSettled([import("./pages/Watch"), import("./pages/Log"), import("./pages/History"), import("./pages/Settings"), import("./pages/Dashboard")]);
    }, 2000);
    return () => clearTimeout(timer);
  }, []);
}
