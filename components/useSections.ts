"use client";

import { withHidden, type Section } from "@/lib/sections";
import { useLayout } from "./useLayout";

/** The order of the sections on a page. `usual` is what the page starts with. */
export function useSections<Id extends string>(page: "library" | "today", given: Id[], sections: Section<Id>[], usual: readonly Id[]) {
  const { layout: order, change, problem } = useLayout(page, given);
  return {
    on: order.filter((id) => sections.some((s) => s.id === id)), problem,
    /** Null goes back to the usual one. */
    change: (shown: Id[] | null) => { const next = shown && withHidden(shown, order, sections); change(next ?? [...usual], next); },
  };
}
