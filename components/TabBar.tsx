"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { PAGE_OF, type Bar } from "@/lib/bar";
import { calm } from "./calm";
import { FIRST, type Tab } from "./tabs";
import { SETTLE } from "./useBarSlide";

const Shown = createContext<{ bar: Bar; show: (bar: Bar) => void } | null>(null);

/** Holds what the menu is to look like. A choice made in Settings shows at once, until the server answers with it. */
export function BarProvider({ bar, children }: { bar: Bar; children: ReactNode }) {
  const told = JSON.stringify(bar);
  const [ahead, setAhead] = useState<{ of: string; bar: Bar } | null>(null);
  return <Shown value={{ bar: ahead?.of === told ? ahead.bar : bar, show: (next) => setAhead({ of: told, bar: next }) }}>{children}</Shown>;
}

export const useBar = () => useContext(Shown)!;
/** The pages with a tab in the bar. Before somebody is signed in there is none. */
export function useTabs(): readonly Tab[] {
  const bar = useContext(Shown)?.bar;
  return useMemo(() => bar?.order.map((id) => PAGE_OF[id]) ?? FIRST, [bar]);
}

const SLIDES = { duration: 420, easing: SETTLE };

/** Tabs that changed places slide there from where they were, unless `placed` says that a finger has already put them there. A new one comes up among them. */
export function useSwaps(box: RefObject<HTMLElement | null>, order: readonly string[], placed?: RefObject<boolean>) {
  const before = useRef(order);
  const key = order.join();
  useLayoutEffect(() => {
    const was = before.current, now = key.split(",");
    before.current = now;
    const skip = placed?.current || calm();
    if (placed) placed.current = false;
    if (skip) return;
    const tabs = new Map(now.map((id) => [id, box.current!.querySelector<HTMLElement>(`:scope > [data-tab="${id}"]`)!]));
    const widths = new Map(now.map((id) => [id, tabs.get(id)!.offsetWidth]));
    // Fewer of them were wider, except in a bar that is as narrow as its icons.
    const other = box.current!.dataset.place === "wide" ? now.length / was.length : 1;
    const left = (order: readonly string[], id: string) => order.slice(0, order.indexOf(id)).reduce((sum, before) => sum + (widths.get(before) ?? widths.get(id)!), 0);
    now.forEach((id) => {
      // Not `translate`, which already makes room for the name of the open page.
      if (!was.includes(id)) return void tabs.get(id)!.animate({ transform: ["translateY(10px) scale(.5)", "none"], opacity: [0, 1] }, SLIDES);
      const by = left(was, id) * other - left(now, id);
      if (by) tabs.get(id)!.animate({ transform: [`translateX(${by}px)`, "none"] }, SLIDES);
    });
  }, [box, key, placed]);
}
