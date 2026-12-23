"use client";

import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { useShown } from "./Stage";

const FAR_ENOUGH = 80;
/** Pixels per millisecond over the last moment before letting go. One touch event alone is too jumpy to judge by. */
const FAST_ENOUGH = 0.35;
const LAST_MOMENT = 100;

/**
 * A menu from the bottom of a phone's screen. It follows a finger that pulls it
 * down, from the grabber or from content that is scrolled to its top, and
 * closes when let go far or fast enough. Wide screens show it in place instead.
 */
export function BottomSheet({ label, about, modal, onSlide, onClose, children }: {
  label: string;
  /** Asks something before anything else can go on. Wide screens show it in the middle, over the page. */
  modal?: boolean;
  /** What it shows now. Something else opened while it slides away keeps it open. */
  about?: string;
  /** How far down a finger has pulled it, or "away" as it starts to leave. For anything that moves along with it. */
  onSlide?: (pulled: number | "away") => void;
  onClose: () => void;
  /** As a function, it is given what closes the menu the way a swipe does. */
  children: ReactNode | ((leave: () => void) => ReactNode);
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const sheet = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const done = useRef(onClose);
  done.current = onClose;
  const slide = useRef(onSlide);
  slide.current = onSlide;

  const leaving = useRef<Animation | null>(null);
  useEffect(() => {
    const el = sheet.current!;
    return () => { leaving.current?.cancel(); leaving.current = null; el.style.transform = ""; slide.current?.(0); };
  }, [about]);

  const leave = useCallback(() => {
    const el = sheet.current;
    if (leaving.current) return;
    const inPlace = !el || getComputedStyle(el).position !== "fixed" || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (inPlace) return done.current();
    slide.current?.("away");
    leaving.current = el.animate({ transform: "translateY(100%)" }, { duration: 160, easing: "ease-in", fill: "forwards" });
    leaving.current.finished.then(() => done.current(), () => {});
  }, []);

  useEffect(() => {
    const el = sheet.current!;
    let from: { y: number; x: number; top: boolean } | null = null;
    let pulled = 0;
    let path: { y: number; at: number }[] = [];
    const start = (e: TouchEvent) => {
      const t = e.touches[0]!;
      from = { y: t.clientY, x: t.clientX, top: !body.current!.contains(e.target as Node) || body.current!.scrollTop <= 0 };
      pulled = 0;
      path = [{ y: t.clientY, at: e.timeStamp }];
    };
    const move = (e: TouchEvent) => {
      if (!from?.top || getComputedStyle(el).position !== "fixed") return;
      const { clientX: x, clientY: y } = e.touches[0]!;
      const dy = y - from.y;
      path = [...path.filter((p) => e.timeStamp - p.at < LAST_MOMENT), { y, at: e.timeStamp }];
      // Scrolling up through the content first, or sideways, is not a pull.
      if (pulled === 0 && (dy <= 0 || Math.abs(x - from.x) > dy)) { if (dy < -4) from = null; return; }
      e.preventDefault();
      pulled = Math.max(1, dy);
      el.style.transform = `translateY(${pulled}px)`;
      slide.current?.(pulled);
    };
    const end = (e: TouchEvent) => {
      if (from && pulled > 0) {
        // Measured up to the release, so holding still first does not count as a flick.
        const recent = path.filter((p) => e.timeStamp - p.at < LAST_MOMENT);
        const speed = recent.length > 1 ? (recent.at(-1)!.y - recent[0]!.y) / Math.max(1, e.timeStamp - recent[0]!.at) : 0;
        if (pulled > FAR_ENOUGH || (pulled > 24 && speed > FAST_ENOUGH)) leave();
        else {
          el.animate({ transform: [el.style.transform, "none"] }, { duration: 180, easing: "ease-out" });
          el.style.transform = "";
          slide.current?.(0);
        }
      }
      from = null;
      pulled = 0;
    };
    el.addEventListener("touchstart", start, { passive: true });
    // Not passive, because the page would otherwise scroll along with the pull.
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => { el.removeEventListener("touchstart", start); el.removeEventListener("touchmove", move); el.removeEventListener("touchend", end); el.removeEventListener("touchcancel", end); };
  }, [leave]);

  // One left open beside a video stays there while another page is in front, and that page's keys are not meant for it.
  const shown = useShown();
  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && leave();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [leave, shown]);

  const content = (
    <aside ref={sheet} className="sheet" aria-label={modal ? undefined : label} role={modal ? "presentation" : undefined}>
      <div className="grabber" aria-hidden />
      <button type="button" className="round sheet-close" aria-label="Close" onClick={leave}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
      <div ref={body} className="sheet-body">{typeof children === "function" ? children(leave) : children}</div>
    </aside>
  );
  if (!modal) return content;
  // Only a press beside the sheet lands on the dialog itself.
  return <dialog ref={dialog} className="over" aria-label={label} onCancel={(e) => { e.preventDefault(); leave(); }} onClick={(e) => { if (e.target === e.currentTarget) leave(); }}>{content}</dialog>;
}
