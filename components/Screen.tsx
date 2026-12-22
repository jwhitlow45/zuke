"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { flushSync } from "react-dom";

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

const UPRIGHT = "(orientation: portrait)";
/** The short side of the largest phones, in CSS pixels, and less than any tablet's. */
const PHONE_WIDTH = 600;

const fullscreenElement = () => document.fullscreenElement ?? (document as Doc).webkitFullscreenElement ?? null;
const keyboard = () => (navigator as Navigator & { keyboard?: Keyboard }).keyboard;

/**
 * `holdEscape` keeps Escape for closing a word first, where the page itself gets the keys.
 * `followTurns` fills the screen when a phone turns sideways and leaves when it turns upright again.
 */
export function useFullScreen(frame: RefObject<HTMLElement | null>, holdEscape: boolean, followTurns: boolean) {
  const [full, setFull] = useState<Full>(null);
  const fullNow = useRef(full);
  fullNow.current = full;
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

  const enter = useCallback(async (byTurning = false) => {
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
    // A phone held upright turns sideways. One already sideways is left free, so turning it upright leaves again.
    // A computer refuses, which changes nothing.
    if (!byTurning && matchMedia(UPRIGHT).matches) (screen.orientation as Lockable | undefined)?.lock?.("landscape").catch(() => {});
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

  // Read from the screen rather than the page's shape, which a keyboard coming up also changes. Only on a phone:
  // a tablet held sideways has room for the transcript beside the video.
  useEffect(() => {
    const orientation = screen.orientation as ScreenOrientation | undefined;
    if (!followTurns || !orientation || Math.min(screen.width, screen.height) >= PHONE_WIDTH) return;
    const turned = () => {
      if (!orientation.type.startsWith("portrait")) { if (!fullNow.current) void enter(true); }
      else if (fullNow.current) exit();
    };
    orientation.addEventListener("change", turned);
    return () => orientation.removeEventListener("change", turned);
  }, [followTurns, enter, exit]);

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

const BIG_KEY = "zuke-video-big";
let bigListeners: (() => void)[] = [];
const subscribeBig = (listen: () => void) => {
  bigListeners = [...bigListeners, listen];
  return () => { bigListeners = bigListeners.filter((l) => l !== listen); };
};
const subscribeUpright = (listen: () => void) => {
  const query = matchMedia(UPRIGHT);
  query.addEventListener("change", listen);
  return () => query.removeEventListener("change", listen);
};

/**
 * The video edge to edge, with the transcript right under it and the title out
 * of the way. Only while the screen is upright: held sideways, the video and
 * its lines already sit side by side, or the video fills the screen. Kept on
 * the device, like the subtitle size, because a phone wants it and a computer
 * does not. Read straight from storage, since the video only ever draws in the
 * browser, so the page never opens one size and jumps to the other.
 */
export function useBigVideo() {
  const wanted = useSyncExternalStore(subscribeBig, () => localStorage.getItem(BIG_KEY) === "on", () => false);
  const upright = useSyncExternalStore(subscribeUpright, () => matchMedia(UPRIGHT).matches, () => false);
  /** Changed here rather than found that way, so the button's icon pops only when pressed. */
  const [pressed, setPressed] = useState(false);
  const toggle = useCallback(() => {
    const change = () => {
      setPressed(true);
      localStorage.setItem(BIG_KEY, wanted ? "off" : "on");
      for (const listen of bigListeners) listen();
    };
    const root = document.documentElement;
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
    // Names the video and the transcript only for this, so they grow and slide into place instead of jumping.
    root.toggleAttribute("data-resizing", true);
    document.startViewTransition(() => flushSync(change)).finished.finally(() => root.toggleAttribute("data-resizing", false));
  }, [wanted]);
  return { big: wanted && upright, upright, pressed, toggle };
}

export function BigVideoIcon({ big }: { big: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
      {big ? <path d="M5.5 12h4.7M8 9.8l2.2 2.2L8 14.2M18.5 12h-4.7M16 9.8L13.8 12l2.2 2.2" /> : <path d="M7.5 12h9M9.7 9.8L7.5 12l2.2 2.2M14.3 9.8l2.2 2.2-2.2 2.2" />}
    </svg>
  );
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
