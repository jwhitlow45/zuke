"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Bar } from "@/lib/bar";
import { calm } from "./calm";

const Shown = createContext<{ bar: Bar; show: (bar: Bar) => void } | null>(null);

/** Holds what the menu is to look like. A choice made in Settings shows at once, until the server answers with it. */
export function BarProvider({ bar, children }: { bar: Bar; children: ReactNode }) {
  const told = JSON.stringify(bar);
  const [ahead, setAhead] = useState<{ of: string; bar: Bar } | null>(null);
  return <Shown value={{ bar: ahead?.of === told ? ahead.bar : bar, show: (next) => setAhead({ of: told, bar: next }) }}>{children}</Shown>;
}

export const useBar = () => useContext(Shown)!;

/** Tabs that changed places slide there from where they were, unless `placed` says that a finger has already put them there. */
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
    const left = (order: readonly string[], id: string) => order.slice(0, order.indexOf(id)).reduce((sum, other) => sum + widths.get(other)!, 0);
    now.forEach((id) => {
      const by = left(was, id) - left(now, id);
      // Not `translate`, which already makes room for the name of the open page.
      if (by) tabs.get(id)!.animate({ transform: [`translateX(${by}px)`, "none"] }, { duration: 420, easing: "cubic-bezier(.3, 1.25, .5, 1)" });
    });
  }, [box, key, placed]);
}
