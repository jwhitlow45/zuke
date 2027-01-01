"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { spotFor, type Holdable } from "@/lib/holdMenu";
import type { About } from "@/lib/marks";
import { api } from "./api";
import { holdableAt, holdStill } from "./held";
import { holding, sliding } from "./holding";
import { HoldMenu } from "./HoldMenu";
import { KeepIn } from "./SaveTool";

/** Everything in the library with a title that can be cut off. */
const titled = (at: Element) => {
  const what = at.closest<HTMLElement>(":is(.tiles, .episodes) :is(a, button)");
  return what?.querySelector(".clamp, .one-line") && !what.closest("dialog") ? what : null;
};

type Rect = { left: number; top: number; right: number; bottom: number };
type Held = {
  /** Tells one hold from the next, for an answer that comes late. */
  id: number;
  what: HTMLElement; title: string; more: string; lang?: string; byKey: boolean;
  /** Where the finger is, and what it is on: the picture of a tile, or a whole row. */
  y: number; on: Rect;
  /** Missing for what has no menu. */
  of?: Holdable;
  /** Whether the menu is there, and what the server knows once it has said so. */
  open: boolean; about: About | null;
};

/** From the edges of the window. */
const EDGE = 8;
/** From where a finger touches to where its tip ends, and to where the hand under it does. */
const TIP = 52, HAND = 96;
/** So long the menu waits for what the server knows of a video. */
const PATIENCE = 800;
const CHOICES = ".hold-menu :is(button:not(:disabled), a)";

const liftedOf = (what: HTMLElement) => (what.matches(".episode") ? what : what.querySelector<HTMLElement>(".picture") ?? what);

let holds = 0;
function read(what: HTMLElement, y: number | null): Held {
  const parts = [...what.querySelectorAll<HTMLElement>(".clamp, strong, small, .one-line")].filter((p) => !p.closest(".picture") && p.textContent!.trim());
  const [title, ...more] = parts, of = holdableAt(what), { left, top, right, bottom } = (of ? liftedOf(what) : what).getBoundingClientRect();
  return { id: ++holds, open: false, about: null, what, of, title: title!.textContent!, more: more.map((p) => p.textContent).join("\u00a0\u00b7 "), lang: title!.closest<HTMLElement>("[lang]")?.lang, byKey: y === null, y: y ?? top, on: { left, top, right, bottom } };
}

/** What of the window is free for a menu: not the bar, and not a video in the corner, which YouTube wants in sight. */
function roomFor(ceiling: number) {
  const bar = document.querySelector("nav.tabbar")?.getBoundingClientRect(), video = document.querySelector(".screen[data-corner]")?.getBoundingClientRect();
  const floor = Math.min(innerHeight, ...(bar && bar.top > innerHeight / 2 ? [bar.top] : []), ...(video?.height && video.top > 150 ? [video.top] : []));
  return { ceiling, floor: floor - EDGE, width: innerWidth };
}

/**
 * The whole title of something in the library while it is held, and after,
 * until anything else is touched. A video brings a menu along (HoldMenu.tsx).
 */
export function FullTitle() {
  const [held, setHeld] = useState<Held | null>(null), now = useRef<Held | null>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [keeping, setKeeping] = useState<Holdable | null>(null);
  const show = useCallback((next: Held | null) => { now.current = next; setHeld(next); }, []);
  const close = useCallback(() => {
    if (!now.current) return;
    const { what, byKey } = now.current;
    clearTimeout(timer.current);
    what.removeAttribute("data-held");
    show(null);
    if (byKey) what.focus({ preventScroll: true });
  }, [show]);
  useEffect(() => {
    const slide = sliding(CHOICES);
    const hold = (what: HTMLElement, at: { x: number; y: number } | null) => {
      close();
      const it = read(what, at?.y ?? null), { of } = it;
      what.setAttribute("data-held", "");
      show(it);
      if (!of) return;
      if (at) slide.began(at);
      const add = (more: Partial<Held>) => { if (now.current?.id === it.id) show({ ...now.current, ...more }); };
      timer.current = setTimeout(() => add({ open: true }), PATIENCE);
      api<About>(`library/held?${new URLSearchParams({ item: of.item, ...(of.show && { show: of.show }), ...(of.seconds && { length: String(of.seconds) }) })}`).then((about) => add({ about, open: true }), () => add({ open: true }));
    };
    const { end, isEnding: _, ...on } = holding({
      find: titled, held: (what, at) => { hold(what, at); holdStill(Boolean(now.current?.of)); }, moved: slide.moved, lifted: slide.lifted,
      byKey: (what) => { const has = holdableAt(what) !== undefined; if (has) hold(what, null); return has; },
    });
    const leaving = new AbortController(), signal = leaving.signal, early = { signal, capture: true };
    const inside = (e: Event) => (e.target as Element).closest?.(".hold-menu") != null;
    /** With a menu, what is behind it is not for tapping or scrolling, and it closes by itself. */
    const closeTitle = () => { if (!now.current?.open) close(); };
    document.addEventListener("pointerdown", (e) => { if (inside(e)) return; closeTitle(); on.onPointerDown(e); }, early);
    document.addEventListener("pointermove", on.onPointerMove, { signal, passive: true });
    document.addEventListener("pointerup", (e) => { holdStill(false); on.onPointerUp(e); }, early);
    document.addEventListener("pointercancel", () => { holdStill(false); slide.left(); on.onPointerCancel(); closeTitle(); }, early);
    // Letting go of a picture does not open it. A choice in the menu is a click of its own.
    document.addEventListener("click", (e) => { if (!inside(e)) on.onClickCapture(e); }, early);
    document.addEventListener("contextmenu", on.onContextMenu, early);
    document.addEventListener("scroll", (e) => { if (!inside(e)) close(); }, { ...early, passive: true });
    document.addEventListener("keydown", (e) => { closeTitle(); if (now.current && e.key === "Escape") { e.preventDefault(); close(); } }, early);
    window.addEventListener("resize", close, { signal });
    // Going back with the browser touches nothing here.
    window.addEventListener("popstate", close, { signal });
    return () => { leaving.abort(); end(); holdStill(false); close(); };
  }, [close, show]);
  return (
    <>
      {held && <Above key={held.id} held={held} onClose={close} onPlaylist={() => setKeeping(held.of!)} />}
      {keeping && <KeepIn keep={keeping} onClose={() => setKeeping(null)} />}
    </>
  );
}

function Above({ held: { what, title, more, lang, y, on, of, byKey, about, open }, onPlaylist, onClose }: { held: Held; onPlaylist: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null), lifted = useRef<HTMLDivElement>(null);
  const ceiling = useRef(EDGE);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  /** A row has room of its own around it once it stands out from the others. */
  const middle = (on.left + on.right) / 2, around = what.matches(".episode") ? EDGE : 0;
  const put = useCallback((top: number) => {
    const wide = box.current!.offsetWidth;
    setAt({ top, left: Math.max(EDGE, Math.min(middle - wide / 2, innerWidth - EDGE - wide)) });
  }, [middle]);
  useLayoutEffect(() => {
    // Its size before the animation, which starts small.
    const tall = box.current!.offsetHeight;
    ceiling.current = box.current!.offsetTop;
    const above = Math.min(on.top - EDGE, y - TIP) - tall;
    // Never under the finger. Without room above it, below the hand.
    put(above >= ceiling.current ? above : ceiling.current + tall <= y - TIP ? ceiling.current : Math.max(on.bottom + EDGE, y + HAND));
  }, [on, y, put]);
  useLayoutEffect(() => {
    if (!open) return;
    // Lighter than the page around it, which goes dark behind the menu.
    const copy = liftedOf(what).cloneNode(true) as HTMLElement;
    copy.removeAttribute("href");
    lifted.current!.replaceChildren(copy);
    const { left, top, title, most } = spotFor(on, { menu: menu.current!.offsetHeight, title: box.current!.offsetHeight }, roomFor(ceiling.current));
    Object.assign(menu.current!.style, { left: `${left}px`, top: `${top}px`, maxHeight: `${most}px`, visibility: "visible" });
    put(title);
  }, [open, what, on, put]);
  return (
    <>
      {open && <div className="menu-back hold-back" onClick={onClose} onMouseDown={(e) => e.preventDefault()} />}
      {open && <div ref={lifted} className="hold-lift" aria-hidden inert style={{ left: on.left - around, top: on.top, width: on.right - on.left + 2 * around, height: on.bottom - on.top }} />}
      {/* What it says is read out with the link itself. */}
      <div ref={box} className="full-title" aria-hidden data-at={at ? "" : undefined} style={at ? { ...at, transformOrigin: `${middle - at.left}px ${at.top < y ? "100%" : "0%"}` } : undefined}>
        <strong lang={lang}>{title}</strong>
        {more && <span>{more}</span>}
      </div>
      {open && of && <HoldMenu ref={menu} of={of} about={about} href={what.getAttribute("href") ?? ""} byKey={byKey} onPlaylist={onPlaylist} onClose={onClose} />}
    </>
  );
}
