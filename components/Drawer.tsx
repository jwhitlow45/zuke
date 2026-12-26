"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { isBefore } from "./above";
import { calm } from "./calm";
import { onPhone } from "./Screen";

/**
 * On a phone held upright, a video's page is a drawer over the Library page:
 * pulled down far or fast enough, it goes away.
 *
 * The pull is the phone's own scrolling, through empty space above the page. A
 * page never hears of a finger on another site's player, and nothing may lie
 * over YouTube's, but a phone scrolls what is around it all the same. The
 * styles make the page a drawer, so everywhere else there is no such space.
 */

/** Goes by the device and never by the size of the page, which is that of a tablet for a moment while a phone turns. */
export const isDrawer = () => onPhone() && matchMedia("(pointer: coarse)").matches;

/** Let go this far down, or this fast, in pixels and pixels per millisecond, and it leaves. As with the menus at the bottom. */
const FAR_ENOUGH = 80, FAST_ENOUGH = 0.35;
const LAST_MOMENT = 100;
/** No finger pulls this far between two frames. Then it was the layout that lost the place. */
const TOO_FAR = 400;
/** Older browsers do not say when scrolling ends. Without news for this long, it has. */
const SETTLED = 150;

/** How the page underneath hears of a pull: how much of the screen it uncovers, from 0 to 1. */
let uncover: (share: number) => void = () => {};

/** `shown` is whether the video is on its own page, and not in the corner of another one. */
export function useDrawer(stage: RefObject<HTMLElement | null>, id: string | undefined, shown: boolean) {
  const router = useRouter();
  const close = useRef(() => {});
  // Next would show what is fetched ahead of a pull to anybody who comes back within minutes. The refresh makes it forget that.
  close.current = () => { if (isBefore("/watch")) return router.back(); router.replace("/watch"); router.refresh(); };
  const prepare = useRef(() => {});
  prepare.current = () => router.prefetch("/watch", { kind: "full" });

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || !shown) return;
    const above = el.firstElementChild as HTMLElement, drawer = el.lastElementChild as HTMLElement;
    let pulling = false, leaving = false, touching = false;
    let slide: Animation | undefined;
    let settled: ReturnType<typeof setTimeout> | undefined;
    let path: { at: number; pulled: number }[] = [];
    const rest = () => { el.scrollTop = above.offsetHeight; };
    const pulledBy = () => above.offsetHeight - el.scrollTop;
    const show = (pulled: number) => { el.toggleAttribute("data-pulled", pulled > 0); uncover(Math.min(1, pulled / innerHeight)); };
    const gone = () => { leaving = true; close.current(); };

    const leave = (speed: number) => {
      if (leaving) return;
      leaving = true;
      const left = innerHeight - pulledBy();
      // The scrolling stops here, and the page goes on by itself from where it is.
      el.toggleAttribute("data-leaving", true);
      slide = drawer.animate({ transform: ["none", `translateY(${left}px)`] }, { duration: calm() ? 0 : Math.min(240, Math.max(120, left / Math.max(speed, 0.01))), easing: speed > FAST_ENOUGH ? "ease-out" : "ease-in", fill: "forwards" });
      uncover(1);
      slide.finished.then(gone, () => {});
    };
    // A finger on another site's player lets go unheard. The styles have the page snap to the nearest of a few places
    // on its way down, and it leaves from there.
    const ended = () => { if (!touching && !leaving && pulling && pulledBy() > FAR_ENOUGH) leave(0); };
    const scrolled = () => {
      if (leaving || !above.offsetHeight) return;
      const pulled = pulledBy(), at = performance.now();
      clearTimeout(settled);
      if (!pulling && pulled > TOO_FAR) return rest();
      if (pulled < 1) { pulling = false; path = []; return show(0); }
      if (!pulling) { pulling = true; prepare.current(); }
      path = [...path.filter((p) => at - p.at < LAST_MOMENT), { at, pulled }];
      show(pulled);
      if (pulled >= innerHeight) return gone();
      if (!("onscrollend" in window)) settled = setTimeout(ended, SETTLED);
    };
    const start = () => { touching = true; };
    const end = (e: TouchEvent) => {
      touching = e.touches.length > 0;
      if (touching || !pulling || leaving) return;
      const at = performance.now(), recent = path.filter((p) => at - p.at < LAST_MOMENT);
      const speed = recent.length > 1 ? (recent.at(-1)!.pulled - recent[0]!.pulled) / Math.max(1, at - recent[0]!.at) : 0;
      if (pulledBy() > FAR_ENOUGH || (pulledBy() > 24 && speed > FAST_ENOUGH)) leave(speed);
    };
    rest();
    el.addEventListener("scroll", scrolled);
    el.addEventListener("scrollend", ended);
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchend", end, { passive: true });
    el.addEventListener("touchcancel", end, { passive: true });
    // Held sideways and out of full screen, the page has no such space, and the place in it is lost.
    const again = new ResizeObserver(() => { if (!pulling && !leaving) rest(); });
    again.observe(above);
    return () => {
      clearTimeout(settled);
      el.removeEventListener("scroll", scrolled);
      el.removeEventListener("scrollend", ended);
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
      again.disconnect();
      slide?.cancel();
      el.toggleAttribute("data-leaving", false);
      show(0);
    };
  }, [stage, id, shown]);
}

/** The page under the drawer. It is only built once a pull begins to uncover it, and only to be looked at. */
export function Beneath({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [built, setBuilt] = useState(false);
  useEffect(() => {
    const hear = (share: number) => {
      if (share > 0) setBuilt(true);
      box.current?.toggleAttribute("data-uncovered", share > 0);
      box.current?.style.setProperty("--uncovered", String(share));
    };
    uncover = hear;
    return () => { if (uncover === hear) uncover = () => {}; };
  }, []);
  return <div ref={box} className="shell beneath" inert>{built && children}</div>;
}
