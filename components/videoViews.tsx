"use client";

import { useCallback, useState } from "react";
import { flushSync } from "react-dom";
import { keptSize, SUBTITLE_SIZES } from "@/lib/subtitleSize";
import { calm } from "./calm";
import { useKept, useKeptSwitch } from "./kept";

/** How somebody wants a video and its lines to be shown, kept on the device. */

const SIZE_KEY = "zuke-subtitle-size";
const SUBTITLES_KEY = "zuke-subtitles";
const PAGE_KEY = "zuke-subtitles-page";

/** Kept on the device, like the transcript's text size, because a phone and a television want different ones. */
export function useSubtitlePrefs() {
  const { on, turn } = useKeptSwitch(SUBTITLES_KEY, true);
  /** The same outside full screen, where the transcript shows every line already, so there it starts off. */
  const { on: onPage, turn: turnPage } = useKeptSwitch(PAGE_KEY, false);
  const [kept, keep] = useKept(SIZE_KEY);
  const resize = useCallback((to: number) => keep(String(SUBTITLE_SIZES[to]!.share)), [keep]);
  return { on, turn, onPage, turnPage, size: keptSize(kept), resize };
}

const BIG_KEY = "zuke-video-big";

/** Lets the video and its lines grow and slide to where `change` puts them, instead of jumping there. */
export function resizing(change: () => void) {
  const root = document.documentElement;
  if (!document.startViewTransition || calm()) return change();
  // They have names only for this.
  root.toggleAttribute("data-resizing", true);
  document.startViewTransition(() => flushSync(change)).finished.finally(() => root.toggleAttribute("data-resizing", false));
}

/**
 * The video edge to edge, with the transcript right under it and the title out
 * of the way. The styles apply it only while the screen is upright: held
 * sideways, the video and its lines already sit side by side, or the video
 * fills the screen. Kept on the device, because a phone wants it and a
 * computer does not.
 */
export function useBigVideo() {
  const { on: big, turn } = useKeptSwitch(BIG_KEY, false);
  /** Changed here rather than found that way, so the button's icon pops only when pressed. */
  const [pressed, setPressed] = useState(false);
  const toggle = useCallback(() => resizing(() => { setPressed(true); turn(!big); }), [turn, big]);
  return { big, pressed, toggle };
}

/** What a computer shows of the lines: all of them beside the video or below it, or only the one that is said. One at a time, so no line is there twice. */
export type View = "beside" | "below" | "line";

/** Made of what a phone has as two switches, a big video and subtitles on the page. `lines` is where the transcript was last. */
export function useViews(): { chosen: View; lines: View; choose: (view: View) => void } {
  const { on: line, turn: turnLine } = useKeptSwitch(PAGE_KEY, false), { on: big, turn: turnBig } = useKeptSwitch(BIG_KEY, false), lines = big ? "below" : "beside";
  const choose = useCallback((view: View) => resizing(() => {
    turnLine(view === "line");
    if (view !== "line") turnBig(view === "below");
  }), [turnLine, turnBig]);
  return { chosen: line ? "line" : lines, lines, choose };
}

export function BigVideoIcon({ big }: { big: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
      {big ? <path d="M5.5 12h4.7M8 9.8l2.2 2.2L8 14.2M18.5 12h-4.7M16 9.8L13.8 12l2.2 2.2" /> : <path d="M7.5 12h9M9.7 9.8L7.5 12l2.2 2.2M14.3 9.8l2.2 2.2-2.2 2.2" />}
    </svg>
  );
}
