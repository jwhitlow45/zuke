"use client";

import { useSyncExternalStore } from "react";
import { barColors, themeCss, type SharedLook as Shared } from "@/lib/themes";
import { api } from "./api";
import { calm } from "./calm";

/** The theme of the open page: what was chosen here, and what another device chose for all of them. */

let worn: Shared | null = null;
let listeners: (() => void)[] = [];
const subscribe = (listen: () => void) => {
  listeners = [...listeners, listen];
  return () => { listeners = listeners.filter((l) => l !== listen); };
};
const tell = () => { for (const listen of listeners) listen(); };
const differ = (a: Shared, b: Shared) => a.theme !== b.theme || a.appearance !== b.appearance || a.graph_colors !== b.graph_colors;

let recolored = 0;
/** For what works out colors from the ones around it, and has to again once those are others. */
export const useRecolored = () => useSyncExternalStore(subscribe, () => recolored, () => 0);

/** Changes the colors of the open page at once. The server sends the same with the next one. */
function wear(next: Shared) {
  const before = worn;
  worn = next;
  tell();
  if (!before || !differ(before, next)) return;
  const change = () => {
    document.getElementById("theme")!.textContent = themeCss(next.theme, next.appearance, next.graph_colors);
    const bars = barColors(next.theme, next.appearance);
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((tag, i) => { tag.content = bars[i]?.color ?? tag.content; });
    recolored++;
    tell();
  };
  // The new colors fade in over the old ones.
  if (document.startViewTransition && !document.hidden && !calm()) document.startViewTransition(change);
  else change();
}

/**
 * What the server drew the page in. After signing in again the page can still show something
 * else, which was chosen here and never saved. That stays known, so that catching up sees it.
 */
export const startIn = (look: Shared) => { worn ??= look; };

/** `first` is what the server drew this page in. */
export const useLook = (first: Shared) => useSyncExternalStore(subscribe, () => worn ?? first, () => first);

let unsent: Partial<Shared> = {};
let sending = 0;
/** Goes up with every change made here, so that an answer from before it is not taken for a newer one. */
let changes = 0;

export function choose(change: Partial<Shared>, first: Shared): void {
  unsent = { ...unsent, ...change };
  changes++;
  wear({ ...(worn ?? first), ...change });
}

/** Sends only what was changed here, since another device may have changed the rest. */
export async function sendChosen(): Promise<void> {
  const sent = unsent;
  unsent = {};
  sending++;
  try {
    await api("settings", { body: sent });
  } catch (err) {
    // Something newer goes next, and takes this along.
    if (Object.keys(unsent).length) unsent = { ...sent, ...unsent };
    throw err;
  } finally {
    sending--;
    changes++;
  }
}

let asking = false;
/** Whether another device changed anything that is on this page. */
export async function catchUp(vessel: string): Promise<boolean> {
  if (asking) return false;
  asking = true;
  const from = changes;
  try {
    const { vessel: filled, ...now } = await api<Shared & { vessel: string }>("look");
    if (from !== changes || sending || Object.keys(unsent).length) return false;
    const before = worn;
    if (!before || differ(before, now) || before.same_theme !== now.same_theme) wear(now);
    return filled !== vessel || (!!before && differ(before, now));
  } catch {
    // Out of reach, or signed out. The next page says so.
    return false;
  } finally {
    asking = false;
  }
}
