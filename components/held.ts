"use client";

import type { Holdable } from "@/lib/holdMenu";

/** What can be held in the library, for the menu in HoldMenu.tsx. */

let holding = false;
/** A finger that goes on from what it holds chooses in the menu, and must not scroll along. */
export const holdStill = (on: boolean) => { holding = on; };
const still = (e: TouchEvent) => { if (holding) e.preventDefault(); };

const known = new WeakMap<Element, Holdable>();
/** Goes on a link or a button as its `ref`. Everything without it only shows its whole title. */
export const holds = (of: Holdable) => (el: HTMLElement | null) => {
  if (!el) return;
  // A browser only waits for an answer before it scrolls where it knew of a listener as the finger came down. It goes with the element.
  if (!known.has(el)) el.addEventListener("touchmove", still, { passive: false });
  known.set(el, of);
};
export const holdableAt = (el: Element): Holdable | undefined => known.get(el);
