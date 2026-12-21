"use client";

import { createContext, useCallback, useContext, useEffect, useState, type RefObject } from "react";

/**
 * Full screen for a video together with its subtitles and a word looked up.
 * Showing the video element alone full screen would leave both behind, so the
 * frame around it goes full screen instead.
 */

/**
 * "screen" fills the display through the browser. "window" fills the page,
 * where the browser lets nothing but a bare video fill the display, as on an iPhone.
 */
export type Full = "screen" | "window" | null;

type Doc = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type Lockable = ScreenOrientation & { lock?: (to: string) => Promise<void> };
type Keyboard = { lock?: (keys: string[]) => Promise<void>; unlock?: () => void };

const fullscreenElement = () => document.fullscreenElement ?? (document as Doc).webkitFullscreenElement ?? null;
const keyboard = () => (navigator as Navigator & { keyboard?: Keyboard }).keyboard;

/** `holdEscape` keeps Escape for closing a word first, where the page itself gets the keys. */
export function useFullScreen(frame: RefObject<HTMLElement | null>, holdEscape: boolean) {
  const [full, setFull] = useState<Full>(null);
  useEffect(() => {
    const changed = () => {
      const on = fullscreenElement() === frame.current && frame.current !== null;
      setFull((was) => (on ? "screen" : was === "screen" ? null : was));
      if (!on) keyboard()?.unlock?.();
    };
    document.addEventListener("fullscreenchange", changed);
    document.addEventListener("webkitfullscreenchange", changed);
    return () => { document.removeEventListener("fullscreenchange", changed); document.removeEventListener("webkitfullscreenchange", changed); };
  }, [frame]);

  const enter = useCallback(async () => {
    const el = frame.current as (HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }) | null;
    if (!el) return;
    const doc = document as Doc;
    try {
      if (document.fullscreenEnabled) await el.requestFullscreen({ navigationUI: "hide" });
      else if (doc.webkitFullscreenEnabled && el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
      else return setFull("window");
    } catch {
      return setFull("window");
    }
    // A phone turns sideways. A computer refuses, which changes nothing.
    (screen.orientation as Lockable | undefined)?.lock?.("landscape").catch(() => {});
    if (holdEscape) keyboard()?.lock?.(["Escape"]).catch(() => {});
  }, [frame, holdEscape]);

  const exit = useCallback(() => {
    setFull(null);
    if (!fullscreenElement()) return;
    const doc = document as Doc;
    void (document.exitFullscreen ? document.exitFullscreen().catch(() => {}) : doc.webkitExitFullscreen?.());
  }, []);

  // Black above and below the video in the home screen app, where the page's own color would show as a strip.
  useEffect(() => {
    if (full !== "window") return;
    const tags = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
    const was = tags.map((t) => t.content);
    for (const t of tags) t.content = "#000000";
    return () => tags.forEach((t, i) => { t.content = was[i]!; });
  }, [full]);

  const toggle = useCallback(() => { if (full) exit(); else void enter(); }, [full, enter, exit]);
  return { full, toggle, exit };
}

const SIZES = [4.4, 5.6, 7.2];
const SIZE_NAMES = ["small", "medium", "large"];
const SIZE_KEY = "zuke-subtitle-size";
const SUBTITLES_KEY = "zuke-subtitles";

/** Kept on the device, like the transcript's text size, because a phone and a television want different ones. */
export function useSubtitlePrefs() {
  const [on, setOn] = useState(true);
  const [step, setStep] = useState(1);
  useEffect(() => {
    setOn(localStorage.getItem(SUBTITLES_KEY) !== "off");
    const kept = Number(localStorage.getItem(SIZE_KEY) ?? NaN);
    if (Number.isInteger(kept) && SIZES[kept] !== undefined) setStep(kept);
  }, []);
  const toggle = useCallback(() => setOn((was) => { localStorage.setItem(SUBTITLES_KEY, was ? "off" : "on"); return !was; }), []);
  const cycleSize = useCallback(() => setStep((s) => { const next = (s + 1) % SIZES.length; localStorage.setItem(SIZE_KEY, String(next)); return next; }), []);
  return { on, toggle, size: SIZES[step]!, sizeName: SIZE_NAMES[step]!, cycleSize };
}

export type ScreenState = {
  full: Full;
  toggle: () => void;
  /** A word is open over the video, so the player's own buttons stay out of the way. */
  lookingUp: boolean;
  subtitles: ReturnType<typeof useSubtitlePrefs> & { available: boolean };
};

export const ScreenContext = createContext<ScreenState | null>(null);
export const useScreen = () => useContext(ScreenContext);

/** Keys typed into a field, or meant for a button that has focus, are not shortcuts. */
export const typing = (e: KeyboardEvent) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return true;
  const el = e.target as HTMLElement | null;
  return Boolean(el?.closest("input, textarea, select, [contenteditable]"));
};

export function FullScreenIcon({ full }: { full: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {full ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
    </svg>
  );
}

export function SubtitlesIcon({ on }: { on: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="M7 12h3M13 12h4M7 15.5h6M15.5 15.5H17" />
      {!on && <path d="M3 3l18 18" />}
    </svg>
  );
}

/** For a player whose own buttons cannot have this one beside them. */
export function FullScreenButton() {
  const screen = useScreen();
  if (!screen) return null;
  const label = screen.full ? "Leave full screen" : "Full screen";
  return (
    <button type="button" className="round" aria-label={label} title={label} onClick={screen.toggle} style={{ flex: "none" }}>
      <FullScreenIcon full={Boolean(screen.full)} />
    </button>
  );
}
