"use client";

import { tabOf } from "./tabs";

/**
 * Going back leads one level up, as in an app, and not to whatever was open
 * before: from a setting to Settings, from there to Today. The arrow on a page
 * always does. The swipe of a phone and the button of an Android do where Zuke
 * runs as an app. In a browser they are the browser's own, and people know what
 * those do.
 */

/** The page above this one, or null on Today. History has a level for its filters, and one for how far back it goes. */
export function aboveOf(path: string, params: URLSearchParams): string | null {
  const tab = tabOf(path, params);
  if (!tab || tab === "/") return null;
  if (path !== tab) return tab;
  if (tab === "/history" && params.get("page")) {
    const first = new URLSearchParams(params);
    first.delete("page");
    return first.size ? `${tab}?${first}` : tab;
  }
  // A shared link in the address of Log is not a page of its own.
  return params.size && tab !== "/log" ? tab : "/";
}

// What the arrow on this page says, which knows more than its address does, such as the show an episode belongs to.
let arrow: string | null = null;
export function arrowTo(href: string): () => void {
  arrow = href;
  return () => { if (arrow === href) arrow = null; };
}

type Entry = { index: number; url: string | null };
type Browser = { currentEntry: Entry | null; entries: () => Entry[] };
/** Missing in browsers from before 2026, which then go back their own way. */
const browser = () => (window as { navigation?: Browser }).navigation;

/** Whether the page before this one is the one above it, and going there keeps it as it was. */
export function isBefore(href: string): boolean {
  const history = browser(), index = history?.currentEntry?.index ?? 0;
  return history?.entries()[index - 1]?.url === new URL(href, location.origin).href;
}

export const isApp = () => (navigator as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;

type Router = { push: (href: string) => void; replace: (href: string) => void };

let onBack: ((e: PopStateEvent) => void) | null = null;
/** Called once, before Next starts listening: on the window the first to ask is the first to hear, and whoever is second is too late to stop it. */
export const hearBack = () => window.addEventListener("popstate", (e) => onBack?.(e));

/** Turns the phone's own way back into one level up, for as long as this page is open. */
export function leadUp(path: string, params: URLSearchParams, router: Router): () => void {
  let index = browser()?.currentEntry?.index;
  const back = (e: PopStateEvent) => {
    const now = browser()?.currentEntry?.index;
    const goesBack = now !== undefined && index !== undefined && now < index;
    index = now;
    const up = arrow ?? aboveOf(path, params);
    if (!goesBack || !up || !isApp() || location.pathname + location.search === up) return;
    // Before Next sees it, which would show the other page first.
    e.stopImmediatePropagation();
    // Today stays below everything else, so there is always a way back to it.
    if (location.pathname === "/") router.push(up);
    else router.replace(up);
  };
  onBack = back;
  return () => { if (onBack === back) onBack = null; };
}
