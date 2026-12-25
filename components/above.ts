"use client";

import { tabOf } from "./tabs";

/**
 * Going back leads one level up, as in an app, and not to whatever was open
 * before: from a setting to Settings, from there to Today. That goes for the
 * arrow on a page, the swipe of a phone, and the back button of a browser.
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

/** Every step in the browser's history carries its number, because not every browser says whether somebody went back or forward. */
const STEP = "zukeStep";
const stepNow = () => (history.state as Record<string, number> | null)?.[STEP] ?? 0;
const addresses = new Map<number, string>();
const address = () => location.pathname + location.search;

/** Whether the page before this one is the one above it, and going there keeps it as it was. */
export const isBefore = (href: string) => addresses.get(stepNow() - 1) === href;

/** The page that is open. Also in the window's storage, since going back can load the site again. */
type Here = { step: number; up: string | null };
const HERE = "zuke-here";
let here: Here | null = null;

const isToday = (href: string | undefined) => href === "/" || !!href?.startsWith("/?");

/** Where going back should have led, or null when it did, or when somebody went forward. Any view of Today will do. */
function missed(from: Here | null): string | null {
  if (!from?.up || stepNow() >= from.step) return null;
  return address() === from.up || (from.up === "/" && isToday(address())) ? null : from.up;
}

/** Browsers scroll to where the page they go back to was. This one stays, until the right one is there. */
function holdStill(): void {
  const y = window.scrollY;
  const hold = () => window.scrollTo({ top: y, behavior: "instant" });
  hold();
  requestAnimationFrame(hold);
}

let go: ((href: string) => void) | null = null;
let owed: string | null = null;
/** The page above, while the browser is on its way back to the one that is still open. */
let rising: string | null = null;
/** Today as it just opened, on its way down to the first step it has. */
let sinking: { state: object; url: string } | null = null;

/** Puts Today at the bottom. Otherwise every visit would leave one more behind, and going back from it would lead anywhere but out. */
function sink(): void {
  let step = stepNow() - 1;
  while (step >= 0 && !isToday(addresses.get(step))) step--;
  while (isToday(addresses.get(step - 1))) step--;
  if (step < 0) return;
  sinking = { state: history.state as object, url: address() };
  history.go(step - stepNow());
}

/**
 * Called once, before Next starts. On the window the first to listen is the
 * first to hear, and whoever is second is too late to stop it.
 */
export function hearBack(): void {
  const { pushState, replaceState } = history;
  const numbered = (write: typeof pushState, more: number): typeof pushState => (state, title, url) => {
    const step = stepNow() + more;
    write.call(history, { ...state, [STEP]: step }, title, url);
    addresses.set(step, address());
  };
  const lastOpen = () => {
    try {
      return JSON.parse(sessionStorage.getItem(HERE) ?? "null") as Here | null;
    } catch {
      return null;
    }
  };
  const left = lastOpen();
  // A page that was loaded instead of opened from within comes after the last one.
  if ((history.state as Record<string, number> | null)?.[STEP] === undefined) replaceState.call(history, { ...history.state, [STEP]: left ? left.step + 1 : 0 }, "");
  addresses.set(stepNow(), address());
  history.pushState = numbered(pushState, 1);
  history.replaceState = numbered(replaceState, 0);

  // Going back loaded the site again, as it does when the page before is from before an update, or woke it up as it was.
  owed = missed(left);
  window.addEventListener("pageshow", (e) => {
    const up = e.persisted && missed(lastOpen());
    if (up) go?.(up);
  });
  window.addEventListener("popstate", (e) => {
    if (sinking) {
      e.stopImmediatePropagation();
      replaceState.call(history, { ...sinking.state, [STEP]: stepNow() }, "", sinking.url);
      addresses.set(stepNow(), address());
      sinking = null;
      if (here) here.step = stepNow();
      holdStill();
      return;
    }
    if (rising) {
      e.stopImmediatePropagation();
      holdStill();
      go?.(rising);
      rising = null;
      return;
    }
    const up = go && missed(here);
    if (!up) {
      if (here) here.step = stepNow();
      reopened = address();
      return;
    }
    // Before Next sees it, which would show the other page first. Back to this one, and then the one above in its place:
    // browsers skip a page that was added behind somebody's back.
    e.stopImmediatePropagation();
    holdStill();
    rising = up;
    history.go(here!.step - stepNow());
  });
}

/** The page Next is about to open as it was kept, since somebody went back or forward to it. */
let reopened: string | null = null;

type Router = { push: (href: string) => void; replace: (href: string) => void; refresh: () => void };

let lastPath: string | null = null;

/** Turns going back into one level up, for as long as this page is open. */
export function leadUp(path: string, params: URLSearchParams, router: Router): () => void {
  // Today stays below everything else, so there is always a way back to it. It is only open here after the site was loaded again.
  const lead = (href: string) => (location.pathname === "/" ? router.push(href) : router.replace(href));
  go = lead;
  // After the arrow of this page has said where it leads.
  queueMicrotask(() => {
    here = { step: stepNow(), up: arrow ?? aboveOf(path, params) };
    sessionStorage.setItem(HERE, JSON.stringify(here));
  });
  if (path === "/" && lastPath && lastPath !== "/") sink();
  lastPath = path;
  if (owed) lead(owed);
  owed = null;
  // It is there at once, scrolled to where it was, but what is on it may have changed since.
  if (reopened === address()) router.refresh();
  reopened = null;
  return () => { if (go === lead) go = null; };
}
