"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { calm } from "./calm";
import { byKeys, focusMatters, focusOn, lost, pressedOrFocused } from "./focus";
import { useShown } from "./Stage";
import { ICON } from "./Icon";
import { Tool } from "./Tools";

const FAR_ENOUGH = 80;
/** Pixels per millisecond over the last moment before letting go. One touch event alone is too jumpy to judge by. */
const FAST_ENOUGH = 0.35;
const LAST_MOMENT = 100;

/** Growing by less than this shows nothing worth a pull. */
const WORTH_IT = 24;

const AFTER_TURNING = 450;

/** How a menu gets taller. `kept` is whether it is, for one that something else takes the place of for a while. */
export type Growing = {
  /** How far up the screen it can reach. */
  top: () => number;
  /** Pulled up from its content as well. Where that is for reading beside the page, only the grabber does it. */
  anywhere?: boolean;
  kept?: { current: boolean };
};

/**
 * A menu from the bottom of a phone's screen. It follows a finger that pulls it
 * down, from the grabber or from content that is scrolled to its top, and
 * closes when let go far or fast enough. One with more to show than fits can be
 * pulled up too. Wide screens show it in place instead.
 */
export function BottomSheet({ label, about, modal, grows, onSlide, onClose, children }: {
  label: string;
  /** Asks something before anything else can go on. Wide screens show it in the middle, over the page. */
  modal?: boolean;
  /** What it shows now. Something else opened while it slides away keeps it open. */
  about?: string;
  grows?: Growing;
  /** How far down a finger has pulled it, or "away" as it starts to leave. For anything that moves along with it. */
  onSlide?: (pulled: number | "away") => void;
  onClose: () => void;
  /** As a function, it is given what closes the menu the way a swipe does. */
  children: ReactNode | ((leave: () => void) => ReactNode);
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = sheet.current!, from = pressedOrFocused();
    // Opened with a mouse, it can still be closed with a key. Without a place to go back to, the page would jump to a row far down.
    if (from && !el.contains(from) && (modal || focusMatters())) opener.current = from;
    if (dialog.current) {
      if (dialog.current.open) return;
      dialog.current.showModal();
      // The browser has given the first button the focus, which Safari draws a ring around even after a tap.
      if (!byKeys()) focusOn(document.activeElement as HTMLElement | null);
    }
    // Without anything pressed, it was still open when somebody came back to the page.
    else if (from) focusOn(byKeys() ? el.querySelector<HTMLElement>(":scope > .sheet-close") : el);
  }, [about, modal]);
  useEffect(() => () => {
    const from = opener.current;
    requestAnimationFrame(() => { if (lost()) focusOn(from); });
  }, []);
  const body = useRef<HTMLDivElement>(null);
  const done = useRef(onClose);
  done.current = onClose;
  const slide = useRef(onSlide);
  slide.current = onSlide;
  const growing = useRef(grows);
  growing.current = grows;

  const leaving = useRef<Animation | null>(null);
  useEffect(() => {
    const el = sheet.current!;
    return () => { leaving.current?.cancel(); leaving.current = null; el.style.transform = ""; slide.current?.(0); };
  }, [about]);

  const leave = useCallback(() => {
    const el = sheet.current;
    if (leaving.current) return;
    const inPlace = !el || getComputedStyle(el).position !== "fixed" || calm();
    if (inPlace) return done.current();
    slide.current?.("away");
    leaving.current = el.animate({ transform: "translateY(100%)" }, { duration: 160, easing: "ease-in", fill: "forwards" });
    leaving.current.finished.then(() => done.current(), () => {});
  }, []);

  /** How much taller it can get here and now, up to all of its content. Tells the styles too. */
  const measure = useCallback(() => {
    const el = sheet.current!, box = body.current!, { top } = growing.current ?? {};
    if (!top || getComputedStyle(el).position !== "fixed") return 0;
    const tall = el.hasAttribute("data-tall");
    el.removeAttribute("data-tall");
    const usual = el.offsetHeight, free = innerHeight - top() - usual;
    // On a phone on its side the video leaves nothing.
    const more = Math.min(box.scrollHeight - box.clientHeight, free > 2 * WORTH_IT ? free : innerHeight * 0.85 - usual);
    if (more < WORTH_IT) return 0;
    el.style.setProperty("--tall", `${usual + more}px`);
    el.toggleAttribute("data-tall", tall);
    return more;
  }, []);

  const settling = useRef<Animation | null>(null);
  /** Slides to its usual height or the taller one, from wherever it was let go. It keeps the taller one while it moves, so only its place changes. */
  const settle = useCallback((tall: boolean, more: number) => {
    const el = sheet.current!, grown = el.hasAttribute("data-tall");
    const from = el.style.transform || "none";
    el.style.transform = "";
    slide.current?.(0);
    if (growing.current?.kept) growing.current.kept.current = tall;
    const slid = settling.current = el.animate({ transform: [from, !tall && grown ? `translateY(${more}px)` : "none"] }, { duration: calm() ? 0 : 200, easing: "ease-out", fill: "forwards" });
    slid.finished.then(() => {
      el.toggleAttribute("data-tall", tall);
      slid.cancel();
      // Finished again by the next touch, a cancelled one would come back and hold the menu where it ended.
      if (settling.current === slid) settling.current = null;
    }, () => {});
  }, []);

  useLayoutEffect(() => {
    const el = sheet.current!;
    if (growing.current?.kept?.current && measure() > 0) el.toggleAttribute("data-tall", true);
    let turned: ReturnType<typeof setTimeout> | undefined;
    const again = () => { if (el.hasAttribute("data-tall")) measure(); };
    // A video still moves to its place for a moment after a phone was turned.
    const resized = () => { again(); clearTimeout(turned); turned = setTimeout(again, AFTER_TURNING); };
    window.addEventListener("resize", resized);
    return () => { window.removeEventListener("resize", resized); clearTimeout(turned); };
  }, [measure]);

  const press = () => {
    const el = sheet.current!, more = measure(), tall = el.hasAttribute("data-tall");
    if (more === 0) return;
    if (!tall) { el.toggleAttribute("data-tall", true); el.style.transform = `translateY(${more}px)`; }
    settle(!tall, more);
  };

  useEffect(() => {
    const el = sheet.current!, box = body.current!;
    let from: { y: number; x: number; head: boolean; scrolled: number } | null = null;
    let pull: { tall: boolean; more: number; at: number } | null = null;
    let path: { y: number; at: number }[] = [];
    const start = (e: TouchEvent) => {
      settling.current?.finish();
      const t = e.touches[0]!, head = !box.contains(e.target as Node);
      from = { y: t.clientY, x: t.clientX, head, scrolled: head ? 0 : Math.max(0, box.scrollTop) };
      pull = null;
      path = [{ y: t.clientY, at: e.timeStamp }];
    };
    const move = (e: TouchEvent) => {
      if (!from || getComputedStyle(el).position !== "fixed") return;
      const { clientX: x, clientY: y } = e.touches[0]!;
      const dy = y - from.y;
      path = [...path.filter((p) => e.timeStamp - p.at < LAST_MOMENT), { y, at: e.timeStamp }];
      if (!pull) {
        // Scrolling up through the content first, or sideways, is not a pull.
        if (dy === 0 || Math.abs(x - from.x) > Math.abs(dy)) return;
        const more = measure(), tall = el.hasAttribute("data-tall");
        if (dy < 0 ? tall || more === 0 || !(from.head || growing.current?.anywhere) : from.scrolled > 0) { if (Math.abs(dy) > 4) from = null; return; }
        pull = { tall, more, at: 0 };
      }
      e.preventDefault();
      const { tall, more } = pull;
      /** Counted from where its usual height puts it: below that it leaves, above it grows. */
      const to = dy - (tall ? more : 0);
      pull.at = Math.max(-more, to);
      if (pull.at < 0) el.toggleAttribute("data-tall", true);
      el.style.transform = `translateY(${pull.at + (el.hasAttribute("data-tall") ? more : 0)}px)`;
      // A finger that goes on once it is all the way up scrolls what is in it.
      if (!from.head && !tall) box.scrollTop = from.scrolled + Math.max(0, -more - to);
      slide.current?.(Math.max(0, pull.at));
    };
    const end = (e: TouchEvent) => {
      if (from && pull) {
        const { tall, more, at } = pull;
        // Measured up to the release, so holding still first does not count as a flick.
        const recent = path.filter((p) => e.timeStamp - p.at < LAST_MOMENT);
        const speed = recent.length > 1 ? (recent.at(-1)!.y - recent[0]!.y) / Math.max(1, e.timeStamp - recent[0]!.at) : 0;
        const down = at + (tall ? more : 0);
        if (at > FAR_ENOUGH || (down > 24 && speed > FAST_ENOUGH)) leave();
        else settle(at < 0 && (speed < -FAST_ENOUGH || at < -(tall ? more / 2 : Math.min(FAR_ENOUGH, more / 2))), more);
      }
      from = null;
      pull = null;
    };
    el.addEventListener("touchstart", start, { passive: true });
    // Not passive, because the page would otherwise scroll along with the pull.
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => { el.removeEventListener("touchstart", start); el.removeEventListener("touchmove", move); el.removeEventListener("touchend", end); el.removeEventListener("touchcancel", end); };
  }, [leave, measure, settle]);

  // One left open beside a video stays there while another page is in front, and that page's keys are not meant for it.
  const shown = useShown();
  useEffect(() => {
    if (!shown) return;
    // One that opened over this one goes first.
    const key = (e: KeyboardEvent) => e.key === "Escape" && (modal || !(e.target as Element).closest?.("dialog")) && leave();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [leave, shown, modal]);

  const content = (
    <div ref={sheet} className="sheet" aria-label={modal ? undefined : label} role={modal ? undefined : "dialog"} tabIndex={modal ? undefined : -1}>
      <div className="grabber" aria-hidden onClick={grows && press} />
      <Tool name="Close" icon={ICON.cross} className="sheet-close" onClick={leave} />
      <div ref={body} className="sheet-body">{typeof children === "function" ? children(leave) : children}</div>
    </div>
  );
  if (!modal) return content;
  // Only a press beside the sheet lands on the dialog itself.
  return <dialog ref={dialog} className="over" aria-label={label} onCancel={(e) => { e.preventDefault(); leave(); }} onClick={(e) => { if (e.target === e.currentTarget) leave(); }}>{content}</dialog>;
}
