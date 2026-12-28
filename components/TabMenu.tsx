"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { hiddenPages, PAGE_OF, TAB_NAMES, type Bar, type TabId } from "@/lib/bar";
import { RANGE_LABELS, RANGES } from "@/lib/categories";
import { leafOf } from "@/lib/deckTree";
import type { DueDeck } from "@/lib/dueCounts";
import { dayLabel } from "@/lib/format";
import { periodBefore, recapHref } from "@/lib/periods";
import { vesselInfo } from "@/lib/vessels";
import { api } from "./api";
import { Icon, ICON } from "./Icon";
import { addressOf } from "./items";
import { useVessel } from "./Lively";
import { rove } from "./rove";
import { PAGE_ICON, TAB_ICON } from "./tabIcon";
import { isTimer, readTimer, wishLog, type Wish } from "./timer";

/** Shortcuts that come up from a tab while it is held: a finger can slide on to one and let go, or tap it after. */

type Shortcut = { icon?: string; label: ReactNode; more?: string; count?: number; href: string; wish?: Wish };
/** `row` is for a few short answers to one question, side by side. It is closest to the finger. */
type Shortcuts = { list: Shortcut[]; row?: Shortcut[] };

const MINUTES = [15, 30, 60];

/** Pages with a tab of their own are left out. */
function shortcutsOf(id: TabId, bar: Bar, review: number, today: string): Shortcuts {
  const page = (other: TabId, label: string): Shortcut[] => (bar.order.includes(other) ? [] : [{ icon: other === "today" ? today : PAGE_ICON[other], label, href: PAGE_OF[other] }]);
  const cards = page("cards", "Flashcards"), words = page("words", "Saved words"), decks = { icon: ICON.deck, label: "Words and decks", href: "/settings/decks" };
  switch (id) {
    case "log": {
      const timer = readTimer(), runs = timer !== null && !timer.stopped;
      return {
        list: [{ icon: ICON.timer, label: runs ? "Stop the timer" : timer ? "Log the timer" : "Start a timer", href: "/log", ...(timer?.stopped ? {} : { wish: { timer: runs ? "stop" : "start", at: Date.now() } as const }) }],
        row: MINUTES.map((minutes) => ({ label: `${minutes}\u00a0min`, href: "/log", wish: { minutes } })),
      };
    }
    case "today": return { list: page("months", "Months"), row: RANGES.map((range) => ({ label: RANGE_LABELS[range].replace(" ", "\u00a0"), href: `/today?range=${range}` })) };
    case "library": return { list: [...cards, ...words] };
    case "cards": return { list: [{ icon: PAGE_ICON.cards, label: "All decks", href: "/cards" }] };
    case "words": return { list: [...cards, decks] };
    case "history": return { list: [{ icon: ICON.cross, label: "Skipped", href: "/review?show=skipped" }, { icon: ICON.check, label: "Review", count: review, href: "/review" }] };
    case "months": {
      const now = new Date(), month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`, before = periodBefore(month);
      return {
        list: [{ icon: PAGE_ICON.months, label: String(now.getFullYear()), href: recapHref(String(now.getFullYear()), null) }],
        row: [periodBefore(before), before, month].map((m) => ({ label: dayLabel(`${m}-01`, { month: "short" }), href: recapHref(m, null) })),
      };
    }
    case "settings": return { list: [...hiddenPages(bar).flatMap((other) => page(other, TAB_NAMES[other])), { icon: ICON.color, label: "Theme", href: "/settings/theme" }, { icon: ICON.bar, label: "Start page and bar", href: "/settings/start" }, { icon: ICON.plug, label: "Sources", href: "/sources" }] };
  }
}

/** Those that have to be asked for. They go above the others, which stay where they are. */
const ASKED: Partial<Record<TabId, () => Promise<Shortcut[]>>> = {
  cards: async () => (await api<DueDeck[]>("shortcuts/cards")).map((d) => ({ icon: ICON.deck, label: leafOf(d.name), count: d.count, href: `/cards?${new URLSearchParams({ c: d.connection, deck: d.id })}` })),
  library: async () => (await api<{ item: string; title: string; by: string | null }[]>("shortcuts/library")).flatMap(({ item, title, by }) => { const href = addressOf(item); return href ? [{ icon: ICON.play, label: title, more: by ?? undefined, href }] : []; }),
};

export type Held = { id: TabId; /** The middle of its icon, and the top of the bar. */ x: number; top: number; byKey: boolean };

/** So long until a tab counts as held, and so far a finger may slip meanwhile. */
const HELD_MS = 420, SLIP = 10;
/** Letting go of a tab can end as a click on it, or on what came up under the finger. It comes within this time, if at all. */
const ENDING_MS = 400;

/** Listens to a bar for tabs that are held. */
export function useHold(on: boolean) {
  const [held, setHeld] = useState<Held | null>(null);
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  /** The finger that opened it is still down. */
  const opening = useRef(false);
  const letGo = useRef(-ENDING_MS);
  const isEnding = (e: MouseEvent) => e.timeStamp - letGo.current < ENDING_MS;
  const over = useRef<Element | null>(null);
  const tabAt = (e: { target: EventTarget | null }) => (e.target as Element).closest<HTMLElement>(".tab");
  const open = (tab: HTMLElement, byKey: boolean) => {
    const { left, width } = tab.querySelector(".tab-icon")!.getBoundingClientRect();
    setHeld({ id: tab.dataset.tab as TabId, x: left + width / 2, top: tab.parentElement!.getBoundingClientRect().top, byKey });
  };
  const end = () => { if (press.current) clearTimeout(press.current.timer); press.current = null; };
  const under = (e: PointerEvent) => {
    const next = document.elementFromPoint(e.clientX, e.clientY)?.closest(".tab-menu button") ?? null;
    if (next === over.current) return;
    over.current?.removeAttribute("data-over");
    next?.setAttribute("data-over", "");
    over.current = next;
  };
  useEffect(() => end, []);
  const listen = !on ? {} : {
    onPointerDown: (e: PointerEvent) => {
      opening.current = false;
      const tab = tabAt(e);
      if (!tab || e.button !== 0 || e.ctrlKey || !e.isPrimary) return;
      end();
      press.current = { x: e.clientX, y: e.clientY, timer: setTimeout(() => {
        press.current = null;
        opening.current = true;
        // A mouse would speak to whatever it is over by then.
        if (e.pointerType === "mouse") tab.setPointerCapture(e.pointerId);
        navigator.vibrate?.(8);
        open(tab, false);
      }, HELD_MS) };
    },
    onPointerMove: (e: PointerEvent) => {
      if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > SLIP) end();
      if (opening.current) under(e);
    },
    onPointerUp: (e: PointerEvent) => {
      end();
      if (!opening.current) return;
      opening.current = false;
      letGo.current = e.timeStamp;
      const chosen = over.current as HTMLElement | null;
      over.current = null;
      chosen?.click();
    },
    onPointerCancel: () => { end(); opening.current = false; },
    // Letting go of the tab is not a tap on it.
    onClickCapture: (e: MouseEvent) => { if (isEnding(e)) { e.preventDefault(); e.stopPropagation(); } },
    onContextMenu: (e: MouseEvent) => {
      const tab = tabAt(e);
      if (!tab || e.button === 2 || e.ctrlKey) return;
      // A phone's own menu for links, or the key for one.
      e.preventDefault();
      if (!press.current && !opening.current) open(tab, true);
    },
  };
  const close = () => setHeld(null);
  const beside = (e: MouseEvent) => { if (!isEnding(e)) close(); };
  return { held, close, beside, listen };
}

/** From the edges of the window, and from the bar. */
const EDGE = 8;
const WIDTH = 236;

export function TabMenu({ held, bar, review, onGo, onClose, onBeside }: { held: Held; bar: Bar; review: number; onGo: (href: string) => void; onClose: () => void; onBeside: (e: MouseEvent) => void }) {
  const { id, x, top, byKey } = held;
  const box = useRef<HTMLDivElement>(null), vessel = useVessel();
  const [{ list, row }] = useState(() => shortcutsOf(id, bar, review, TAB_ICON[vesselInfo(vessel).id]));
  const [asked, setAsked] = useState<Shortcut[]>([]);
  const [above, setAbove] = useState(EDGE);
  useEffect(() => {
    let gone = false;
    // Without an answer there are only the others.
    ASKED[id]?.().then((found) => { if (!gone) setAsked(found); }, () => {});
    return () => { gone = true; };
  }, [id]);
  useLayoutEffect(() => {
    // A video in the corner stays in sight, as YouTube wants it.
    const menu = box.current!, video = document.querySelector(".screen")?.getBoundingClientRect(), { left, right } = menu.getBoundingClientRect(), tall = menu.offsetHeight;
    const covers = video && video.width > 0 && video.left < right && video.right > left && video.bottom > top - EDGE - tall && video.top < top;
    setAbove(covers && video.top > tall + 2 * EDGE ? top - video.top + EDGE : EDGE);
  }, [asked, top]);
  useEffect(() => {
    (byKey ? [...box.current!.querySelectorAll("button")].at(-1) : box.current)?.focus({ preventScroll: true });
  }, [byKey]);
  const done = useRef(onClose);
  done.current = onClose;
  useEffect(() => {
    const close = () => done.current(), leaving = new AbortController(), { signal } = leaving;
    window.addEventListener("resize", close, { signal });
    window.addEventListener("blur", close, { signal });
    window.addEventListener("storage", (e) => { if (isTimer(e.key)) close(); }, { signal });
    return () => leaving.abort();
  }, []);
  const key = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return document.querySelector<HTMLElement>(`nav.tabbar > [data-tab="${id}"]`)?.focus();
    }
    // Nothing is chosen yet after a finger opened it.
    if (e.target === box.current && e.key.startsWith("Arrow")) { e.preventDefault(); return [...box.current.querySelectorAll("button")].at(-1)?.focus(); }
    rove(e);
  };
  const choose = (s: Shortcut) => { if (s.wish) wishLog(s.wish); onClose(); onGo(s.href); };
  const draw = (s: Shortcut, i: number) => (
    <button key={i} type="button" role="menuitem" tabIndex={-1} onClick={() => choose(s)}>
      {s.icon && <Icon d={s.icon} size={20} weight={1.9} />}
      <span className="tab-menu-name"><span className="one-line">{s.label}</span>{s.more && <small className="one-line">{s.more}</small>}</span>
      {s.count ? <span className="count calm">{s.count > 999 ? "999+" : s.count}</span> : null}
    </button>
  );
  const left = Math.min(Math.max(EDGE, x - WIDTH / 2), innerWidth - WIDTH - EDGE);
  return (
    <>
      <div className="menu-back" onClick={onBeside} onMouseDown={(e) => e.preventDefault()} />
      <div ref={box} className="tab-menu" role="menu" aria-label={`${TAB_NAMES[id]} shortcuts`} tabIndex={-1} onKeyDown={key} style={{ left, width: WIDTH, bottom: innerHeight - top + above, transformOrigin: `${x - left}px calc(100% + ${above}px)` }}>
        {[...asked, ...list].map(draw)}
        {row && <div>{row.map(draw)}</div>}
      </div>
    </>
  );
}
