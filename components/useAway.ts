"use client";

import { useEffect } from "react";

/** So far down before the bar leaves, and so far up until it is back. */
const DOWN = 40, UP = 14;
/** With less than this left to scroll it stays, because the end of a page has room for it. */
const NEAR_END = 160;
/** What moves the page this long after a finger or a wheel is Zuke itself, such as a transcript that follows the video. */
const OWN_MS = 150;
/** As long as the bar takes to come back. Only then is its room taken from the page, or it would come up over an empty strip. */
const COMES_MS = 340;

/** What somebody reads on: the page, or the transcript or book in it, which scroll by themselves and get the room of the bar. */
const isPage = (el: Element) => el === document.scrollingElement || Boolean(el.closest(".watch, .book") && !el.closest("dialog, .sheet, .screen"));

/** Takes the bar at the bottom of a phone out of the way while somebody scrolls down, and brings it back on the way up. Each `page` starts with it. */
export function useAway(on: boolean, page: string): void {
  useEffect(() => {
    if (!on) return;
    const root = document.documentElement, listening = new AbortController(), options = { capture: true, passive: true, signal: listening.signal };
    let by = -Infinity, scroller: Element | null = null, at = 0, turned = 0, down = false, room: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      if (!root.hasAttribute("data-bar-away")) return;
      root.removeAttribute("data-bar-away");
      room = setTimeout(() => root.removeAttribute("data-bar-gone"), COMES_MS);
    };
    const hide = () => {
      clearTimeout(room);
      root.setAttribute("data-bar-away", "");
      root.setAttribute("data-bar-gone", "");
    };
    const scrolled = (e: Event) => {
      const el = e.target === document ? document.scrollingElement! : (e.target as Element), end = el.scrollHeight - el.clientHeight;
      // Safari goes past both ends and back, which is not scrolling the other way.
      const y = Math.min(Math.max(0, el.scrollTop), end);
      if (el !== scroller) {
        if (!isPage(el)) return;
        [scroller, at, turned] = [el, y, y];
      }
      if (e.timeStamp - by > OWN_MS) { at = turned = y; return; }
      by = e.timeStamp;
      if (y === at) return;
      if (y > at !== down) { down = y > at; turned = at; }
      at = y;
      if (y <= 0 || y >= end - 1 || turned - y > UP) show();
      else if (y - turned > DOWN && end - y > NEAR_END) hide();
    };
    // Parts that scroll inside the page tell the document only on the way down to them.
    document.addEventListener("scroll", scrolled, options);
    for (const type of ["touchstart", "touchmove", "touchend", "wheel", "keydown"]) document.addEventListener(type, (e) => { by = e.timeStamp; }, options);
    return () => { listening.abort(); clearTimeout(room); root.removeAttribute("data-bar-away"); root.removeAttribute("data-bar-gone"); };
  }, [on, page]);
}
