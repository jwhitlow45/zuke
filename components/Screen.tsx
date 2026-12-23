"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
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

/** YouTube's player and a library's video are both this shape on screen, whatever box they are given. */
const SHAPE = 16 / 9;
/** Where a picture is on screen: its center, how wide it is, and how far it is turned, in degrees. */
type Spot = { x: number; y: number; width: number; turn: number };

const center = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
/** Upright, a frame that fills the page lies on its side. */
const onItsSide = (frame: HTMLElement) => frame.dataset.full === "window" && matchMedia(UPRIGHT).matches;
const pictureIn = (frame: HTMLElement): Spot => {
  const box = frame.querySelector<HTMLElement>(".screen-video")!;
  return { ...center(box.getBoundingClientRect()), width: Math.min(box.offsetWidth, box.offsetHeight * SHAPE), turn: onItsSide(frame) ? 90 : 0 };
};

/**
 * Moves the frame so its picture goes from one spot to another. Only the
 * compositor works on it, so the video keeps playing through it.
 */
function glide(frame: HTMLElement, from: Spot, to: Spot, duration: number, easing: string) {
  const box = frame.querySelector<HTMLElement>(".screen-video")!;
  const [w, h] = [frame.offsetWidth, frame.offsetHeight];
  const width = Math.min(box.offsetWidth, box.offsetHeight * SHAPE);
  const middle = frame.dataset.full === "window" ? { x: w / 2, y: h / 2 } : center(frame.getBoundingClientRect());
  // How far the picture is from the middle of its frame, which subtitles under it push it away from.
  const off = { x: box.offsetLeft + box.offsetWidth / 2 - w / 2, y: box.offsetTop + box.offsetHeight / 2 - h / 2 };
  const pose = (s: Spot) => {
    const scale = s.width / width, a = (s.turn * Math.PI) / 180;
    const [x, y] = [off.x * scale, off.y * scale];
    return `translate(${s.x - middle.x - (x * Math.cos(a) - y * Math.sin(a))}px, ${s.y - middle.y - (x * Math.sin(a) + y * Math.cos(a))}px) rotate(${s.turn}deg) scale(${scale})`;
  };
  const animation = frame.animate([{ transform: pose(from), transformOrigin: "50% 50%" }, { transform: pose(to), transformOrigin: "50% 50%" }], { duration, easing, fill: "both" });
  // Safari may count from the last frame it drew, which is long ago on a page that stood still, and be done at once.
  animation.startTime = performance.now();
  return animation;
}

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
  /** Ends the move under way at once, for another one to begin. */
  const settle = useRef<(() => void) | null>(null);
  const move = useCallback((from: Spot, to: Spot, duration: number, easing: string, then?: () => void) => {
    const el = frame.current!;
    el.toggleAttribute("data-moving", true);
    const animation = glide(el, from, to, duration, easing);
    const done = () => {
      if (settle.current !== done) return;
      settle.current = null;
      then?.();
      animation.cancel();
      el.toggleAttribute("data-moving", false);
    };
    settle.current = done;
    animation.finished.then(done, done);
  }, [frame]);
  /** `byTurning` is after the phone already turned the page, so the picture grows where it is instead of turning. */
  const fill = useCallback((byTurning: boolean) => {
    const el = frame.current;
    if (!el) return;
    settle.current?.();
    const from = pictureIn(el);
    flushSync(() => setFull("window"));
    if (calm()) return;
    const to = pictureIn(el);
    move(byTurning ? { ...to, width: to.width * 0.62 } : from, to, 300, "cubic-bezier(.2, .85, .25, 1)");
  }, [frame, move]);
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
      else return fill(byTurning);
    } catch {
      return fill(byTurning);
    }
    // A phone held upright turns sideways. One already sideways is left free, so turning it upright leaves again.
    // A computer refuses, which changes nothing.
    if (!byTurning && matchMedia(UPRIGHT).matches) (screen.orientation as Lockable | undefined)?.lock?.("landscape").catch(() => {});
    if (holdEscape) keyboard()?.lock?.(["Escape"]).catch(() => {});
  }, [frame, holdEscape, fill]);

  const exit = useCallback((byTurning = false) => {
    const el = frame.current;
    if (fullNow.current === "window" && el) {
      // Another page is open, and its scrolling is its own.
      if (!followTurns) return setFull(null);
      settle.current?.();
      const leave = () => { flushSync(() => setFull(null)); toTop(el); };
      if (calm()) return leave();
      if (byTurning) {
        leave();
        return move({ x: innerWidth / 2, y: innerHeight / 2, width: innerWidth, turn: 0 }, pictureIn(el), 300, "cubic-bezier(.2, .85, .25, 1)");
      }
      const place = el.parentElement!.getBoundingClientRect();
      return move(pictureIn(el), { ...center(place), width: place.width, turn: 0 }, 260, "cubic-bezier(.3, .7, .3, 1)", leave);
    }
    setFull(null);
    if (!fullscreenElement()) return;
    const doc = document as Doc;
    void (document.exitFullscreen ? document.exitFullscreen().catch(() => {}) : doc.webkitExitFullscreen?.());
  }, [frame, move, followTurns]);

  // Black above and below the video in the home screen app, where the page's own color would show as a strip.
  useEffect(() => {
    if (full !== "window") return;
    const tags = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
    const was = tags.map((t) => t.content);
    for (const t of tags) t.content = "#000000";
    return () => tags.forEach((t, i) => { t.content = was[i]!; });
  }, [full]);

  // iOS pushes the picture inside another site's frame aside by as much as the notch takes, and what no longer
  // fits is cut off. It leaves it alone on a page that stays clear of the notch.
  useLayoutEffect(() => {
    const tag = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (full !== "window" || !tag || !frame.current?.querySelector("iframe")) return;
    const was = tag.content;
    tag.content = was.replace(/,\s*viewport-fit=cover/, "");
    return () => { tag.content = was; };
  }, [full, frame]);

  // Read from the screen rather than the page's shape, which a keyboard coming up also changes. Only on a phone:
  // a tablet held sideways has room for the transcript beside the video.
  useEffect(() => {
    const orientation = screen.orientation as ScreenOrientation | undefined;
    if (!followTurns || !orientation || Math.min(screen.width, screen.height) >= PHONE_WIDTH) return;
    const turned = () => {
      if (!orientation.type.startsWith("portrait")) { if (!fullNow.current) void enter(true); }
      else if (fullNow.current) exit(true);
    };
    // The page's shape changes before it is drawn again, so the page never shows sideways for a moment first.
    // Not where the browser fills the display, which it refuses until the phone says it has turned.
    const shape = matchMedia(UPRIGHT);
    if (!document.fullscreenEnabled && !(document as Doc).webkitFullscreenEnabled) shape.addEventListener("change", turned);
    orientation.addEventListener("change", turned);
    return () => { shape.removeEventListener("change", turned); orientation.removeEventListener("change", turned); };
  }, [followTurns, enter, exit]);

  const toggle = useCallback(() => { if (full) exit(); else void enter(); }, [full, enter, exit]);
  return { full, toggle, exit };
}

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * An iPhone can leave the page scrolled when it turns upright, with the top of
 * the video out of sight, and only once it has settled at its new size.
 */
function toTop(frame: HTMLElement) {
  const up = () => { if (frame.checkVisibility()) scrollTo({ top: 0, behavior: "instant" }); };
  up();
  addEventListener("resize", up);
  setTimeout(() => { removeEventListener("resize", up); up(); }, 700);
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
  // A slider or a switch keeps focus after a click, and takes no letters.
  return Boolean(el?.closest("input:not([type=range], [type=checkbox]), textarea, select, [contenteditable]"));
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
