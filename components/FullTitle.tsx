"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { holding } from "./holding";

/** Everything in the library with a title that can be cut off. */
const titled = (at: Element) => {
  const what = at.closest<HTMLElement>(":is(.tiles, .episodes) :is(a, button)");
  return what?.querySelector(".clamp, .one-line") && !what.closest("dialog") ? what : null;
};

type Held = { title: string; more: string; lang?: string; /** Where the finger is, and what it is on. */ y: number; on: { top: number; bottom: number; middle: number } };

/** From the edges of the window. */
const EDGE = 8;
/** From where a finger touches to where its tip ends, and to where the hand under it does. */
const TIP = 52, HAND = 96;

function read(what: HTMLElement, y: number): Held {
  const parts = [...what.querySelectorAll<HTMLElement>(".clamp, strong, small, .one-line")].filter((p) => !p.closest(".picture") && p.textContent!.trim());
  const [title, ...more] = parts, { top, bottom, left, width } = what.getBoundingClientRect();
  return { title: title!.textContent!, more: more.map((p) => p.textContent).join("\u00a0\u00b7 "), lang: title!.closest<HTMLElement>("[lang]")?.lang, y, on: { top, bottom, middle: left + width / 2 } };
}

/** The whole title of something in the library while it is held, and after, until anything else is touched. */
export function FullTitle() {
  const [held, setHeld] = useState<Held | null>(null);
  useEffect(() => {
    let mark: HTMLElement | null = null;
    const close = () => { if (!mark) return; mark.removeAttribute("data-held"); mark = null; setHeld(null); };
    const { end, isEnding: _, ...on } = holding({ find: titled, held: (what, { y }) => { mark = what; what.setAttribute("data-held", ""); setHeld(read(what, y)); } });
    const leaving = new AbortController(), signal = leaving.signal, early = { signal, capture: true };
    document.addEventListener("pointerdown", (e) => { close(); on.onPointerDown(e); }, early);
    document.addEventListener("pointermove", on.onPointerMove, { signal, passive: true });
    document.addEventListener("pointerup", on.onPointerUp, early);
    document.addEventListener("pointercancel", () => { on.onPointerCancel(); close(); }, early);
    document.addEventListener("click", on.onClickCapture, early);
    document.addEventListener("contextmenu", on.onContextMenu, early);
    document.addEventListener("scroll", close, { ...early, passive: true });
    document.addEventListener("keydown", close, early);
    window.addEventListener("resize", close, { signal });
    // Going back with the browser touches nothing here.
    window.addEventListener("popstate", close, { signal });
    return () => { leaving.abort(); end(); close(); };
  }, []);
  return held && <Bubble key={`${held.title} ${held.y}`} held={held} />;
}

function Bubble({ held: { title, more, lang, y, on } }: { held: Held }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    // Its size before the animation, which starts small.
    const { offsetWidth: wide, offsetHeight: tall } = box.current!, ceiling = box.current!.offsetTop;
    const above = Math.min(on.top - EDGE, y - TIP) - tall;
    // Never under the finger. Without room above it, below the hand.
    const top = above >= ceiling ? above : ceiling + tall <= y - TIP ? ceiling : Math.max(on.bottom + EDGE, y + HAND);
    setAt({ top, left: Math.max(EDGE, Math.min(on.middle - wide / 2, innerWidth - EDGE - wide)) });
  }, [on, y]);
  return (
    // What it says is read out with the link itself.
    <div ref={box} className="full-title" aria-hidden data-at={at ? "" : undefined} style={at ? { ...at, transformOrigin: `${on.middle - at.left}px ${at.top < y ? "100%" : "0%"}` } : undefined}>
      <strong lang={lang}>{title}</strong>
      {more && <span>{more}</span>}
    </div>
  );
}
