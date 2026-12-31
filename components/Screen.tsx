"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { keptSize, SUBTITLE_SIZES } from "@/lib/subtitleSize";
import { LAND, onSide, straighten, type Still } from "@/lib/turning";
import { calm } from "./calm";
import { Tool } from "./Tools";
import { HAS_KEYS } from "./useMedia";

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
/** As in globals.css: wider than any phone held upright, so that a keyboard, which makes some pages wider than tall, does not count as a turn. */
const SIDEWAYS = "(orientation: landscape) and (min-width: 500px)";
/** The short side of the largest phones, in CSS pixels, and less than any tablet's. */
const PHONE_WIDTH = 600;

/** YouTube's player and a library's video are both this shape on screen, whatever box they are given. */
const SHAPE = 16 / 9;
/** Without the bounce other things here land with. On something as large as a video it is too much. */
const LANDING = "cubic-bezier(.3, .1, .1, 1)";
/** Where a picture is on screen: its center, how wide it is, and how far it is turned, in degrees. */
type Spot = { x: number; y: number; width: number; turn: number };

const center = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
/** Upright, a frame that fills the page lies on its side. */
export const onItsSide = (frame: HTMLElement) => frame.matches('[data-full="window"]:not([data-turns])') && matchMedia(UPRIGHT).matches;
const pictureIn = (frame: HTMLElement): Spot => {
  const box = frame.querySelector<HTMLElement>(".screen-video")!, seen = box.getBoundingClientRect(), side = onItsSide(frame);
  // Smaller than its place in the layout while it makes room for the buttons under it.
  const scale = (side ? seen.height : seen.width) / box.offsetWidth;
  return { ...center(seen), width: Math.min(box.offsetWidth, box.offsetHeight * SHAPE) * scale, turn: side ? 90 : 0 };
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

/** How far iOS is into turning the page when a script hears of it. */
const HEARD_AFTER = 48;
/** How far an iPhone has the page turned. Undefined elsewhere: Android turns a page in a way of its own. Only Apple's phones and tablets have `standalone`. */
const pageAngle = () => ("standalone" in navigator ? (window as { orientation?: number }).orientation : undefined);

/** Has the frame move against the turn of the page, so its picture goes straight from where it was to where it is now. */
function straightIn(frame: HTMLElement, from: Still, to: Still, began: number) {
  const box = frame.getBoundingClientRect(), steps = 40;
  const animation = frame.animate(Array.from({ length: steps + 1 }, (_, i) => {
    const s = straighten(from, to, [Math.min(screen.width, screen.height), Math.max(screen.width, screen.height)], (i / steps) * LAND);
    return { transform: `translate(${s.x}px, ${s.y}px) rotate(${s.turn}deg) scale(${s.scale})`, transformOrigin: `${to.x - box.left}px ${to.y - box.top}px` };
  }), { duration: LAND, fill: "both" });
  animation.startTime = began;
  return animation;
}

/**
 * Keeps the space an iPhone needs at the bottom, for `--safe-bottom` in globals.css. Without viewport-fit=cover iOS
 * says it needs none there, and the page still reaches the edge of the screen. In Safari, its own buttons are there.
 */
function keepBottom() {
  if (!(navigator as { standalone?: boolean }).standalone) return;
  const probe = document.createElement("div");
  probe.style.cssText = "position: fixed; visibility: hidden; height: env(safe-area-inset-bottom, 0px)";
  document.body.append(probe);
  const said = probe.offsetHeight;
  probe.remove();
  // Sideways it is less than the 34px of a phone held upright, which is what it is kept for.
  if (said) document.documentElement.style.setProperty("--kept-bottom", `${matchMedia(UPRIGHT).matches ? said : 34}px`);
}

/** A tablet held sideways has room for the transcript beside the video, so only a phone fills its screen when turned. */
export const onPhone = () => typeof screen !== "undefined" && Math.min(screen.width, screen.height) < PHONE_WIDTH;
const heldUpright = () => screen.orientation.type.startsWith("portrait");
const fillsDisplay = () => Boolean(document.fullscreenEnabled || (document as Doc).webkitFullscreenEnabled);

/** How long a player's buttons, and the mouse in full screen, stay after the last move. */
export const HIDE_AFTER = 3000;

/** Calls back when a mouse moves over it. Browsers also report a move when something changes under a mouse that rests, which would keep it awake forever. */
export function onMouseMoved(frame: Element, moved: () => void): () => void {
  let at = "";
  const move = (event: Event) => {
    const e = event as PointerEvent, to = `${e.screenX} ${e.screenY}`;
    if (e.pointerType !== "mouse" || to === at) return;
    at = to;
    moved();
  };
  frame.addEventListener("pointermove", move);
  return () => frame.removeEventListener("pointermove", move);
}

const fullscreenElement = () => document.fullscreenElement ?? (document as Doc).webkitFullscreenElement ?? null;
const keyboard = () => (navigator as Navigator & { keyboard?: Keyboard }).keyboard;

/**
 * Has a browser fill the display, and send Escape to the page, which closes an open word before it leaves. Held down,
 * Escape still leaves at once. Firefox and Safari take that along with the request, Chrome only afterward.
 */
async function fillDisplay(el: HTMLElement) {
  const plain: FullscreenOptions = { navigationUI: "hide" };
  // Safari can say no to it, as on some iPads, or leave again when there is no keyboard.
  if (matchMedia(HAS_KEYS).matches) await el.requestFullscreen({ ...plain, keyboardLock: "browser" } as FullscreenOptions).catch((e: DOMException) => { if (e.name !== "NotSupportedError") throw e; return el.requestFullscreen(plain); });
  else await el.requestFullscreen(plain);
  keyboard()?.lock?.(["Escape"]).catch(() => {});
}

/** How a video fills the screen now, and how the next one of a playlist is to do that, in a frame of its own. */
let filling: Full = null, carried: Full = null;
export const carryFull = () => { carried = filling; };

/** A browser lets go of the display along with a frame that goes away, so for a playlist the whole page fills it. The styles have the frame fill the page. */
const ROOTED = "data-rooted";
const isRooted = () => document.documentElement.hasAttribute(ROOTED);
const letGo = () => {
  const doc = document as Doc;
  void (document.exitFullscreen ? document.exitFullscreen().catch(() => {}) : doc.webkitExitFullscreen?.());
};
/** For when no video of the playlist is left to do it. */
export const leaveRooted = () => { if (isRooted()) letGo(); };

/**
 * `foreign` is for a player from another site.
 * `followTurns` fills the screen when a phone turns sideways and leaves when it turns upright again.
 * `inPlaylist` keeps the screen filled from one video to the next.
 */
export function useFullScreen(frame: RefObject<HTMLElement | null>, foreign: boolean, followTurns: boolean, inPlaylist: boolean) {
  const [full, setFull] = useState<Full>(null);
  useLayoutEffect(() => {
    if (!followTurns || !carried) return;
    setFull(carried);
    carried = null;
  }, [followTurns]);
  useLayoutEffect(() => {
    if (!followTurns) return;
    filling = full;
    return () => { filling = null; };
  }, [full, followTurns]);
  const fullNow = useRef(full);
  fullNow.current = full;
  /** Where the picture last stood still, which is no longer to be found once the page has its new shape. */
  const still = useRef<Still | null>(null);
  /** The turn under way: where the picture was before it, where it is going, and when iOS began. */
  const turn = useRef<{ from: Still; to: Still; began: number } | null>(null);
  const look = useCallback(() => {
    const el = frame.current, said = pageAngle();
    if (!el || said === undefined) return (still.current = null);
    // The page can have its new shape before iOS says which way it was turned, and the other way around.
    const sideways = matchMedia(SIDEWAYS).matches, now = { ...pictureIn(el), page: [innerWidth, innerHeight] as [number, number], angle: said };
    return (still.current = onSide(now) === sideways ? now : { ...now, angle: sideways ? 90 : 0 });
  }, [frame]);
  /** Ends the move under way at once, for another one to begin. */
  const settle = useRef<(() => void) | null>(null);
  const run = useCallback((how: "button" | "turn", start: (el: HTMLElement) => Animation, then?: () => void) => {
    const el = frame.current!;
    el.dataset.moving = how;
    const animation = start(el);
    const done = () => {
      if (settle.current !== done) return;
      settle.current = null;
      turn.current = null;
      then?.();
      animation.cancel();
      el.toggleAttribute("data-moving", false);
      look();
    };
    settle.current = done;
    animation.finished.then(done, done);
  }, [frame, look]);
  const move = useCallback((from: Spot, to: Spot, duration: number, easing: string, then?: () => void) => run("button", (el) => glide(el, from, to, duration, easing), then), [run]);
  /** `byTurning` is on a phone held sideways, where the styles already have the picture in place. */
  const fill = useCallback((byTurning: boolean) => {
    const el = frame.current;
    if (!el) return;
    if (byTurning) return setFull("window");
    settle.current?.();
    const from = pictureIn(el);
    flushSync(() => setFull("window"));
    if (!calm()) move(from, pictureIn(el), 380, LANDING);
  }, [frame, move]);
  useEffect(() => {
    const changed = () => {
      const filled = fullscreenElement();
      const on = filled !== null && (filled === frame.current || isRooted());
      setFull((was) => (filled !== null && filled === frame.current ? "screen" : was === "screen" && !on ? null : was));
      if (!filled) document.documentElement.toggleAttribute(ROOTED, false);
      if (!on) keyboard()?.unlock?.();
    };
    document.addEventListener("fullscreenchange", changed);
    document.addEventListener("webkitfullscreenchange", changed);
    return () => { document.removeEventListener("fullscreenchange", changed); document.removeEventListener("webkitfullscreenchange", changed); };
  }, [frame]);

  const enter = useCallback(async (byTurning = false) => {
    const el = frame.current as (HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }) | null;
    if (!el) return;
    const doc = document as Doc, target = inPlaylist ? (document.documentElement as typeof el) : el;
    try {
      if (document.fullscreenEnabled) await fillDisplay(target);
      else if (doc.webkitFullscreenEnabled && target.webkitRequestFullscreen) await target.webkitRequestFullscreen();
      else return fill(byTurning);
    } catch {
      return fill(byTurning);
    }
    if (inPlaylist) { document.documentElement.toggleAttribute(ROOTED, true); setFull("screen"); }
    // A phone held upright turns sideways. One already sideways is left free, so turning it upright leaves again.
    // A computer refuses, which changes nothing.
    if (!byTurning && matchMedia(UPRIGHT).matches) (screen.orientation as Lockable | undefined)?.lock?.("landscape").catch(() => {});
  }, [frame, fill, inPlaylist]);

  const exit = useCallback((byTurning = false) => {
    const el = frame.current;
    if (fullNow.current === "window" && el) {
      // Another page is open, and its scrolling is its own.
      if (!followTurns) return setFull(null);
      if (!byTurning) settle.current?.();
      const leave = () => { flushSync(() => setFull(null)); toTop(el); };
      if (calm() || byTurning) return leave();
      const place = el.parentElement!.getBoundingClientRect();
      return move(pictureIn(el), { ...center(place), width: place.width, turn: 0 }, 360, LANDING, leave);
    }
    setFull(null);
    if (fullscreenElement()) letGo();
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
  // fits is cut off. It leaves it alone on a page that stays clear of the notch. A phone's page does so before it
  // is turned as well, because the whole page moves when that changes.
  const keepClear = foreign && (full === "window" || (followTurns && onPhone() && !fillsDisplay()));
  useLayoutEffect(() => {
    if (!keepClear) return;
    keepBottom();
    const COVER = ", viewport-fit=cover";
    const tags = () => [...document.querySelectorAll<HTMLMetaElement>('meta[name="viewport"]')];
    const clear = () => { for (const t of tags()) if (t.content.includes(COVER)) t.content = t.content.replace(COVER, ""); };
    clear();
    // On the way from one page to another, Next.js puts a tag of its own there after this has run.
    const watcher = new MutationObserver(clear);
    watcher.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ["content"] });
    return () => { watcher.disconnect(); for (const t of tags()) if (!t.content.includes(COVER)) t.content += COVER; };
  }, [keepClear]);

  // A phone draws the turned page before it runs any script, and only then turns what is on screen. So the styles
  // alone lay out the video for how the phone is held, and this catches up unseen. `data-turns` tells them they may:
  // not once somebody chose the other way with the button, which holds until the phone is turned.
  const mark = useCallback((upright: boolean) => {
    frame.current?.toggleAttribute("data-turns", followTurns && onPhone() && Boolean(fullNow.current) !== upright);
  }, [frame, followTurns]);
  useLayoutEffect(() => { if (screen.orientation) mark(heldUpright()); }, [full, mark]);
  useEffect(() => {
    const orientation = screen.orientation as ScreenOrientation | undefined;
    if (!followTurns || !orientation || !onPhone()) return;
    // Read from the screen rather than the page's shape, which a keyboard coming up also changes.
    const turned = () => {
      const upright = heldUpright();
      if (upright && fullNow.current) exit(true);
      else if (!upright && !fullNow.current) void enter(true);
      else mark(upright);
    };
    orientation.addEventListener("change", turned);
    // Heard in the frame that first draws the page in its new shape. That can still change by a few pixels, or be
    // as tall as before for a frame, so what the picture is on its way to is looked up again with every new size.
    const swung = () => {
      const el = frame.current, was = turn.current, before = still.current;
      if (el?.dataset.moving === "button" && (!before || onSide(before) === matchMedia(SIDEWAYS).matches)) return;
      settle.current?.();
      const to = look();
      if (!el || !to || !before) return;
      const going = was && onSide(was.to) === onSide(to) ? was : onSide(before) !== onSide(to) ? { from: before, began: performance.now() - HEARD_AFTER } : null;
      if (!going || !el.matches('[data-turns], [data-full="window"]') || fillsDisplay() || calm()) return;
      run("turn", () => straightIn(el, going.from, to, going.began));
      turn.current = { ...going, to };
    };
    const shape = matchMedia(SIDEWAYS);
    shape.addEventListener("change", swung);
    addEventListener("orientationchange", swung);
    const watched = new ResizeObserver(swung);
    if (frame.current) watched.observe(frame.current);
    // Behind a video that fills the screen, the transcript keeps the size it had. Long ones take a while to wrap
    // anew, which would hold up the turn both ways and lose the line being read.
    const lines = frame.current?.closest(".watch")?.querySelector<HTMLElement>(":scope > section");
    const sized = new ResizeObserver(() => {
      if (!matchMedia(UPRIGHT).matches) return;
      const { width, height } = lines!.getBoundingClientRect();
      lines!.style.setProperty("--kept-width", `${width}px`);
      lines!.style.setProperty("--kept-height", `${height}px`);
    });
    if (lines) sized.observe(lines);
    return () => { orientation.removeEventListener("change", turned); shape.removeEventListener("change", swung); removeEventListener("orientationchange", swung); watched.disconnect(); sized.disconnect(); };
  }, [frame, followTurns, enter, exit, mark, run, look]);

  const toggle = useCallback(() => { if (full) exit(); else void enter(); }, [full, enter, exit]);
  /** For one whose turn in a playlist is over: what fills the screen now is the next one. */
  const drop = useCallback(() => setFull(null), []);
  return { full, toggle, exit, drop };
}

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

const SIZE_KEY = "zuke-subtitle-size";
const SUBTITLES_KEY = "zuke-subtitles";
const PAGE_KEY = "zuke-subtitles-page";

let switched: (() => void)[] = [];
const listen = (heard: () => void) => { switched = [...switched, heard]; return () => { switched = switched.filter((l) => l !== heard); }; };
/** Read straight from storage, since the video only ever draws in the browser, so the page never opens one way and jumps to another. */
const useSwitch = (key: string) => useSyncExternalStore(listen, () => localStorage.getItem(key) === "on", () => false);
const turnSwitch = (key: string, on: boolean) => { localStorage.setItem(key, on ? "on" : "off"); for (const heard of switched) heard(); };

/** Kept on the device, like the transcript's text size, because a phone and a television want different ones. */
export function useSubtitlePrefs() {
  const [on, setOn] = useState(true);
  /** The same outside full screen, where the transcript shows every line already, so there it starts off. */
  const onPage = useSwitch(PAGE_KEY);
  const [size, setSize] = useState(() => keptSize(null));
  useEffect(() => {
    setOn(localStorage.getItem(SUBTITLES_KEY) !== "off");
    setSize(keptSize(localStorage.getItem(SIZE_KEY)));
  }, []);
  const turn = useCallback((to: boolean) => { localStorage.setItem(SUBTITLES_KEY, to ? "on" : "off"); setOn(to); }, []);
  const turnPage = useCallback((to: boolean) => { turnSwitch(PAGE_KEY, to); }, []);
  const resize = useCallback((to: number) => { localStorage.setItem(SIZE_KEY, String(SUBTITLE_SIZES[to]!.share)); setSize(to); }, []);
  return { on, turn, onPage, turnPage, size, resize };
}

const BIG_KEY = "zuke-video-big";

/** Lets the video and its lines grow and slide to where `change` puts them, instead of jumping there. */
function resizing(change: () => void) {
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
  const big = useSwitch(BIG_KEY);
  /** Changed here rather than found that way, so the button's icon pops only when pressed. */
  const [pressed, setPressed] = useState(false);
  const toggle = useCallback(() => resizing(() => { setPressed(true); turnSwitch(BIG_KEY, !big); }), [big]);
  return { big, pressed, toggle };
}

/** What a computer shows of the lines: all of them beside the video or below it, or only the one that is said. One at a time, so no line is there twice. */
export type View = "beside" | "below" | "line";

/** Made of what a phone has as two switches, a big video and subtitles on the page. `lines` is where the transcript was last. */
export function useViews(): { chosen: View; lines: View; choose: (view: View) => void } {
  const line = useSwitch(PAGE_KEY), lines = useSwitch(BIG_KEY) ? "below" : "beside";
  const choose = useCallback((view: View) => resizing(() => {
    turnSwitch(PAGE_KEY, view === "line");
    if (view !== "line") turnSwitch(BIG_KEY, view === "below");
  }), []);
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

export type ScreenState = {
  full: Full;
  toggle: () => void;
  /** A word is open over the video, so the player's own buttons stay out of the way. */
  lookingUp: boolean;
  /** For how the video is shown now, in full screen or on its page. `choose` turns them on in a size, and off with null. */
  subtitles: { on: boolean; size: number; available: boolean; toggle: () => void; choose: (size: number | null) => void };
  /** Whether the video is kept somewhere, and the menu that says where. */
  keeping: { kept: boolean; open: boolean; toggle: () => void } | null;
  /** Null where the page has one way to show the video, as on a phone. `line` is whether there are lines to show one of. */
  views: { now: View; line: boolean; choose: (view: View) => void } | null;
  /** The buttons of the transcript, while it has no title of its own to have them beside. */
  tools: ReactNode;
};

export const ScreenContext = createContext<ScreenState | null>(null);
export const useScreen = () => useContext(ScreenContext);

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
    <Tool name={label} keys="F" onClick={screen.toggle} style={{ flex: "none" }}>
      <FullScreenIcon full={Boolean(screen.full)} />
    </Tool>
  );
}
