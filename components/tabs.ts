"use client";

import { FIRST_TABS, PAGE_OF, TAB_IDS, type TabId } from "@/lib/bar";

/**
 * Where each tab was left, so going to another one and back returns to the same
 * page with the same filters, as far down as it was. Today always starts over,
 * because it is about now, and Library and Cards remember their video, book, or
 * deck in places.ts.
 */

export type Tab = (typeof PAGE_OF)[TabId];
const ALL = TAB_IDS.map((id) => PAGE_OF[id]);
export const FIRST: readonly Tab[] = FIRST_TABS.map((id) => PAGE_OF[id]);
export const KEPT = ["/log", "/history", "/settings", "/words", "/recap"] as const satisfies readonly Tab[];
const isKept = (tab: Tab | undefined): tab is (typeof KEPT)[number] => (KEPT as readonly (Tab | undefined)[]).includes(tab);

/** Pages without a tab of their own, and the tab that stays selected on them. Some can have one, and are only here for a menu without it. */
const PART_OF: Record<string, Tab> = { "/sources": "/settings", "/import": "/settings", "/review": "/history", "/recap": "/today", "/words": "/watch", "/read": "/watch", "/cards": "/watch" };

const under = (path: string, page: string) => path === page || path.startsWith(`${page}/`);

/** Saved words and the cards of a deck can be opened from more than one page. They stay part of that page and lead back to it. */
const OPENED_FROM = { decks: "/settings/decks", cards: "/cards" } as const, HAVE_FROM = ["/words", "/cards/all"];
export const openedFrom = (from: string | null | undefined) => (from && Object.hasOwn(OPENED_FROM, from) ? OPENED_FROM[from as keyof typeof OPENED_FROM] : undefined);

/** The one of these tabs a page belongs to. A list belongs to the page it was opened from, and Settings leads to every page whose tab was taken away. */
export function tabOf(path: string, params: URLSearchParams, tabs: readonly Tab[] = FIRST): Tab | undefined {
  const above = HAVE_FROM.some((page) => under(path, page)) && openedFrom(params.get("from"));
  if (above) return tabOf(above, new URLSearchParams(), tabs);
  const own = tabs.find((tab) => under(path, tab)) ?? Object.entries(PART_OF).find(([page]) => under(path, page))?.[1] ?? ALL.find((tab) => under(path, tab));
  return own && (tabs.includes(own) ? own : "/settings");
}

/** The tab that the page of an address belongs to. */
export function tabOfAddress(href: string, tabs: readonly Tab[]): Tab | undefined {
  const [path = "", query] = href.split("?");
  return tabOf(path, new URLSearchParams(query), tabs);
}

/** Pages with choices in their address. Elsewhere it holds news, such as a sign-in that failed or a link shared from another app, which should not happen twice. */
const WITH_CHOICES = ["/history", "/review", "/recap", "/words", "/cards/all"];

/** The address to come back to. */
export function addressOf(path: string, params: URLSearchParams): string {
  const query = WITH_CHOICES.some((page) => under(path, page)) ? params.toString() : "";
  return query ? `${path}?${query}` : path;
}

export type Left = { href: string; y: number; at: number };

/** Coming back later than this is a fresh start, as it is for a video that was open. */
const KEPT_FOR = 6 * 3600_000;
export const isFresh = <T extends { at: number }>(kept: T | null, now = Date.now()): kept is T => !!kept && now - kept.at < KEPT_FOR;

// Two people can share a computer, and one should not land on what the other had open.
const key = (account: string, tab: Tab) => `zuke-tab:${account}:${tab}`;
const formKey = (account: string) => `zuke-log-form:${account}`;

function read<T extends { at: number }>(name: string): T | null {
  try {
    const kept = JSON.parse(localStorage.getItem(name) ?? "null") as T | null;
    return isFresh(kept) ? kept : null;
  } catch {
    return null;
  }
}

export const leftAt = (account: string, tab: Tab) => read<Left>(key(account, tab));

export function keepTab(account: string, tab: Tab | undefined, href: string, y: number): void {
  if (isKept(tab)) localStorage.setItem(key(account, tab), JSON.stringify({ href, y, at: Date.now() } satisfies Left));
}

/** What was entered on Log and not logged yet. */
export const formLeft = <T>(account: string) => read<{ form: T; at: number }>(formKey(account))?.form ?? null;
export const keepForm = (account: string, form: unknown) => localStorage.setItem(formKey(account), JSON.stringify({ form, at: Date.now() }));
export const forgetForm = (account: string) => localStorage.removeItem(formKey(account));

const START_OVER = "zuke-start-over";
/** The tab of the page that is already open was tapped. What the link itself cannot undo, such as an open row or a half filled form, goes with this. */
export function startOver(account: string, tab: Tab): void {
  if (tab === "/log") forgetForm(account);
  window.dispatchEvent(new Event(START_OVER));
}
export function onStartOver(then: () => void): () => void {
  window.addEventListener(START_OVER, then);
  return () => window.removeEventListener(START_OVER, then);
}

/** Forgotten on the way there, and kept again once it opens. A page that is gone is then only offered once. */
const forgetTab = (account: string, tab: Tab) => localStorage.removeItem(key(account, tab));

let landing: Left | null = null;
/** A tab was tapped that goes back to where it was left. */
export function returnTo(account: string, tab: Tab, left: Left | null): void {
  landing = left;
  if (left) forgetTab(account, tab);
}

/** For a page that just opened: as far down as it was, if a tab returned to it. */
export function land(href: string): void {
  if (!landing) return;
  const y = landing.href === href ? landing.y : 0;
  landing = null;
  window.scrollTo({ top: y, behavior: "instant" });
}

/** How far down each page was once it was left, for as long as Zuke stays open. */
const lefts = new Map<string, number>();
export const leaveAt = (href: string, y: number): void => void lefts.set(href, y);

/** With all of it, such as which video or deck is open. */
export const wholeAddress = (path: string, params: URLSearchParams) => `${path}?${params}`;
export const isOpen = (whole: string) => wholeAddress(location.pathname, new URLSearchParams(location.search)) === whole;

/** `end` is how far down the page goes that somebody goes back from, until the one they go to is there. */
export const goingBack = { from: "", end: null as number | null };
// Next can draw the page as soon as it hears of this, and what listens first hears first. So it is not left to an effect.
if (typeof window !== "undefined") window.addEventListener("popstate", () => { if (!isOpen(goingBack.from)) goingBack.end = document.documentElement.scrollHeight - window.innerHeight; });

/** Longer than a page takes to be drawn that is only another address of the same one, or that asks for its list first. */
const DRAWN_MS = 3000;
/**
 * For a page the browser went back to. The browser scrolls while the page before is still shown,
 * and gets no further than that one goes. `end` is how far that was. Goes on until the page is
 * long enough or somebody does something. Returns what ends it early.
 */
export function landBack(href: string, end: number): () => void {
  const y = lefts.get(href) ?? 0, over = new AbortController(), stop = () => over.abort();
  if (y <= end || window.scrollY < end - 1) return stop;
  const go = () => {
    window.scrollTo({ top: y, behavior: "instant" });
    if (window.scrollY >= y - 1) stop();
  };
  const grows = new ResizeObserver(go), timer = setTimeout(stop, DRAWN_MS);
  over.signal.addEventListener("abort", () => { grows.disconnect(); clearTimeout(timer); });
  for (const act of ["pointerdown", "wheel", "keydown"]) window.addEventListener(act, stop, { capture: true, passive: true, signal: over.signal });
  grows.observe(document.body);
  go();
  return stop;
}
