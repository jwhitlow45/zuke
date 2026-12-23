"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Pouring } from "./Lively";

type News = "late" | "saved" | "failed";
const NEWS = "zuke-save";
const tell = (news: News) => window.dispatchEvent(new CustomEvent<News>(NEWS, { detail: news }));

/** Nearly every save is through before this, and then only the check is worth showing. */
const PATIENCE = 400;
/** Saves that are taking long, so the check waits for the last of them. */
const late = new Set<symbol>();

/** For whatever saves by itself, without a button that could say so. Called as a save sets off, and what it returns once it is over, with whether it went through. */
export function showSaving(): (ok: boolean) => void {
  const me = Symbol();
  const timer = setTimeout(() => { late.add(me); tell("late"); }, PATIENCE);
  return (ok) => {
    clearTimeout(timer);
    late.delete(me);
    if (late.size === 0) tell(ok ? "saved" : "failed");
  };
}

/** How long the mark stays once it has its check. One that was already there has less left to show. */
const STAYS = 1075, STAYS_LATE = 850, LEAVES = 180;

type Shown = { key: number; saved: boolean; leaving: boolean; late: boolean; from?: string };

/**
 * One mark for every page, over the end of its title, so nothing has to keep
 * room for it: a check, and what this person fills, filling up. A save that
 * takes long shows it filling over and over, and the check once it is through.
 * It stays in view on a page that is scrolled.
 */
export function SavedMark() {
  const [shown, setShown] = useState<Shown | null>(null);
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const leave = () => {
      setShown((s) => s && { ...s, leaving: true });
      timer = setTimeout(() => setShown(null), LEAVES);
    };
    const hear = (e: Event) => {
      const news = (e as CustomEvent<News>).detail;
      const was = mark.current?.dataset;
      clearTimeout(timer);
      if (news === "failed") return leave();
      // Where it had filled to, so it goes on from there instead of starting over.
      const liquid = mark.current?.querySelector(".filling-liquid");
      const from = liquid ? `${new DOMMatrix(getComputedStyle(liquid).transform).f}px` : undefined;
      setShown((s) => {
        const waiting = s && !s.saved && !s.leaving;
        if (news === "late") return { key: s && !s.leaving ? s.key : (s?.key ?? 0) + 1, saved: false, leaving: false, late: true };
        // A new key plays everything again, for one save right after another.
        return waiting ? { ...s, saved: true, from } : { key: (s?.key ?? 0) + 1, saved: true, leaving: false, late: false };
      });
      if (news === "saved") timer = setTimeout(leave, was && !was.saved && !was.leaving ? STAYS_LATE : STAYS);
    };
    window.addEventListener(NEWS, hear);
    return () => { clearTimeout(timer); window.removeEventListener(NEWS, hear); };
  }, []);
  return (
    <div role="status">
      {shown && (
        <span key={shown.key} ref={mark} className="saved-mark" data-saved={shown.saved || undefined} data-late={shown.late || undefined} data-leaving={shown.leaving || undefined} style={{ "--from": shown.from } as CSSProperties}>
          <Pouring size={25} />
          {shown.saved && <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden className="saved-check"><circle cx="12" cy="12" r="12" fill="var(--good)" /><path d="M6.5 12.6l3.7 3.7 7.3-7.8" pathLength="1" fill="none" stroke="var(--surface)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
          <span className="sr-only">{shown.saved ? "Saved" : "Saving"}</span>
        </span>
      )}
    </div>
  );
}
