"use client";

import { useEffect, useRef } from "react";
import type { Controls } from "./Reader";

/** The keys of a video, the same for every player. They are the ones YouTube has, since those are what people know. */

/** Whether it is something that letters can be typed into. A slider or a switch keeps focus after a click, and takes none. */
export const inField = (at: EventTarget | null) => at instanceof Element && at.closest("input:not([type=range], [type=checkbox]), textarea, select, [contenteditable]") !== null;
/** Keys typed into a field, or meant for a button that has focus, are not shortcuts. */
export const typing = (e: KeyboardEvent) => e.metaKey || e.ctrlKey || e.altKey || inField(e.target);

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];
/** One step slower or faster. A speed that is not one of these, which YouTube has more of, counts as the normal one. */
export const nextSpeed = (rate: number, by: 1 | -1) => {
  const at = SPEEDS.indexOf(rate);
  return SPEEDS[Math.min(Math.max(0, (at < 0 ? SPEEDS.indexOf(1) : at) + by), SPEEDS.length - 1)]!;
};

/** The default rate too, or loading another part would go back to normal speed. */
export const setSpeed = (el: HTMLMediaElement, to: number) => { el.defaultPlaybackRate = el.playbackRate = to; };

/** Asked whether it is meant to play, since one that still loads does not play yet. */
export const toggle = (of: Pick<Controls, "wanted" | "play" | "pause">) => { if (of.wanted()) of.pause(); else of.play(); };

/** What answers a key by itself while it has the focus, and would answer twice. */
const PRESSED_BY_SPACE = "button, a, summary, [role=button], [role=switch], [role=menuitemradio]";

/** `rests` can also stop them, without the player having to be drawn again. */
export function usePlayerKeys(on: boolean, does: { toggle: () => void; skip: (seconds: number) => void; to: (share: number) => void; mute: () => void; speed: (by: 1 | -1) => void }, rests: () => boolean = () => false) {
  const now = useRef({ ...does, rests });
  now.current = { ...does, rests };
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      const at = e.target as Element, k = e.key.toLowerCase();
      if (typing(e) || now.current.rests() || at.closest("dialog") || (k === " " && at.closest(PRESSED_BY_SPACE))) return;
      const { toggle, skip, to, mute, speed } = now.current;
      const action = /^\d$/.test(k) ? () => to(Number(k) / 10) : { " ": toggle, k: toggle, arrowleft: () => skip(-5), arrowright: () => skip(5), j: () => skip(-10), l: () => skip(10), m: mute, "<": () => speed(-1), ">": () => speed(1) }[k];
      if (!action) return;
      e.preventDefault();
      action();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [on]);
}
