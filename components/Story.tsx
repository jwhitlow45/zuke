"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { byKeys, focusOn, pressedOrFocused } from "./focus";
import { ICON } from "./Icon";
import { hush } from "./Stage";
import { Tool } from "./Tools";

export type Slide = { key: string; /** What the page behind it is tinted with. */ color: string; show: ReactNode };

/** A finger that moved less than this tapped. */
const A_TAP = 10;
const FAR_ENOUGH = 90;

/**
 * One thing after another, over the whole screen. A tap goes on, and one on the
 * left goes back. Nothing goes on by itself, so everybody reads at their own
 * pace. A swipe down closes it, as with a menu.
 */
export function Story({ label, slides, onClose }: { label: string; slides: Slide[]; onClose: () => void }) {
  const [at, setAt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null), next = useRef<HTMLButtonElement>(null);
  const slide = slides[at]!;
  useEffect(() => {
    const opener = pressedOrFocused();
    if (!dialog.current!.open) dialog.current!.showModal();
    // The browser has given the first button the focus, which Safari draws a ring around even after a tap.
    if (byKeys()) next.current?.focus();
    else focusOn(next.current);
    // YouTube's picture may not be covered, and this covers everything.
    const carryOn = hush();
    return () => { carryOn(); requestAnimationFrame(() => focusOn(opener)); };
  }, []);
  const go = (by: 1 | -1) => (at + by >= slides.length ? onClose() : setAt(Math.max(0, at + by)));

  const finger = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const pull = (y: number) => dialog.current?.style.setProperty("--pulled", `${Math.max(0, y)}px`);
  const touch = {
    onPointerDown: (e: PointerEvent) => { finger.current = { x: e.clientX, y: e.clientY, moved: false }; },
    onPointerMove: (e: PointerEvent) => {
      const from = finger.current;
      if (!from) return;
      // A mouse goes on moving after it was let go, which can also happen outside of the window.
      if (!e.buttons) { finger.current = null; return pull(0); }
      const x = e.clientX - from.x, y = e.clientY - from.y;
      if (Math.hypot(x, y) > A_TAP) from.moved = true;
      if (from.moved && y > Math.abs(x)) pull(y);
    },
    onPointerUp: (e: PointerEvent) => {
      const from = finger.current;
      if (!from?.moved) return;
      const x = e.clientX - from.x, y = e.clientY - from.y;
      if (y > FAR_ENOUGH && y > Math.abs(x)) return onClose();
      pull(0);
      if (Math.abs(x) > FAR_ENOUGH / 2 && Math.abs(x) > Math.abs(y)) go(x < 0 ? 1 : -1);
    },
    onPointerCancel: () => { finger.current = null; pull(0); },
  };
  // A swipe that ends on a button is no tap on it.
  const tap = (by: 1 | -1) => () => { if (!finger.current?.moved) go(by); finger.current = null; };
  return (
    <dialog
      ref={dialog} className="story" aria-label={label} style={{ "--tint": slide.color } as CSSProperties}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); go(e.key === "ArrowRight" ? 1 : -1); } }}
      {...touch}
    >
      <div className="story-steps" role="img" aria-label={`${at + 1} of ${slides.length}`}>{slides.map((s, i) => <span key={s.key} data-seen={i <= at || undefined} />)}</div>
      <button type="button" className="story-side" data-back aria-label="Back" disabled={at === 0} onClick={tap(-1)} />
      <button ref={next} type="button" className="story-side" aria-label={at === slides.length - 1 ? "Done" : "Next"} onClick={tap(1)} />
      <div aria-live="polite" className="story-stage"><div key={slide.key} className="story-page">{slide.show}</div></div>
      <Tool name="Close" icon={ICON.cross} className="story-close" onClick={onClose} />
    </dialog>
  );
}
