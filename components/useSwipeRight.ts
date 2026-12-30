"use client";

import { useEffect, useRef, type RefObject } from "react";
import { calm } from "./calm";

/** The edge of the screen, where a swipe goes back a page. */
const ITS_EDGE = 24;
/** Pixels until it is clear which way a finger goes. */
const DECIDED = 8;
const FAR_ENOUGH = 76;
/** Pixels per millisecond. */
const FAST_ENOUGH = 0.4;
/** A finger that rested first is marking text. */
const RESTED = 400;
/** A swipe ends in a click on whatever is under the finger, which nobody meant. */
const ITS_CLICK = 400;

/**
 * Pulls a card to the right with a finger. `act` is what that does, and without
 * one the card stays where it is. `hint` stands behind it and shows while it is
 * pulled. `ready` says when the card is on the page.
 */
export function useSwipeRight(card: RefObject<HTMLElement | null>, hint: RefObject<HTMLElement | null>, ready: boolean, act: (() => Promise<unknown>) | null) {
  const latest = useRef(act);
  latest.current = act;
  useEffect(() => {
    const el = card.current;
    if (!ready || !el) return;
    let from: { x: number; y: number; at: number } | null = null, going = false, pulled = 0, swiped = -Infinity;
    const show = (by: number) => {
      el.style.transform = by ? `translateX(${by}px) rotate(${by / 45}deg)` : "";
      // Without a layer of its own, Safari paints the whole card again for every step of the finger.
      el.style.willChange = by ? "transform" : "";
      const sign = hint.current;
      if (!sign) return;
      sign.style.opacity = latest.current ? String(Math.min(1, by / FAR_ENOUGH)) : "";
      sign.toggleAttribute("data-far", by >= FAR_ENOUGH);
    };
    const settle = () => {
      const { transform } = el.style;
      show(0);
      if (transform && !calm()) el.animate({ transform: [transform, "none"] }, { duration: 260, easing: "cubic-bezier(.3, 1.5, .5, 1)" });
    };
    const down = (e: TouchEvent) => {
      const t = e.touches[0]!, within = e.composedPath().slice(0, e.composedPath().indexOf(el) + 1);
      going = false;
      pulled = 0;
      const taken = within.some((n) => n instanceof Element && (n.scrollLeft > 0 || n.matches("input, audio, video")));
      from = e.touches.length === 1 && t.clientX > ITS_EDGE && !taken && (window.visualViewport?.scale ?? 1) < 1.01 ? { x: t.clientX, y: t.clientY, at: e.timeStamp } : null;
    };
    const move = (e: TouchEvent) => {
      if (!from) return;
      const dx = e.touches[0]!.clientX - from.x, dy = e.touches[0]!.clientY - from.y;
      if (!going) {
        if (Math.hypot(dx, dy) < DECIDED) return;
        if (!latest.current || dx < Math.abs(dy) || e.timeStamp - from.at > RESTED) { from = null; return; }
        going = true;
      }
      if (e.cancelable) e.preventDefault();
      pulled = Math.max(0, dx);
      show(pulled <= FAR_ENOUGH ? pulled : FAR_ENOUGH + (pulled - FAR_ENOUGH) / 2.5);
    };
    const up = (e: TouchEvent) => {
      if (going && from) {
        swiped = performance.now();
        const act = latest.current, fast = pulled > 24 && pulled / Math.max(1, e.timeStamp - from.at) > FAST_ENOUGH;
        if (act && e.type === "touchend" && (pulled >= FAR_ENOUGH || fast)) {
          hint.current?.style.removeProperty("opacity");
          // It goes on from where the finger left it.
          void act().finally(() => { if (el.style.transform) settle(); });
        } else settle();
      }
      from = null;
      going = false;
    };
    const click = (e: MouseEvent) => { if (performance.now() - swiped < ITS_CLICK) { e.preventDefault(); e.stopPropagation(); } };
    el.addEventListener("touchstart", down, { passive: true });
    // Not passive, because the page would otherwise scroll along.
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", up);
    el.addEventListener("touchcancel", up);
    el.addEventListener("click", click, true);
    return () => { show(0); el.removeEventListener("touchstart", down); el.removeEventListener("touchmove", move); el.removeEventListener("touchend", up); el.removeEventListener("touchcancel", up); el.removeEventListener("click", click, true); };
  }, [card, hint, ready]);
}
