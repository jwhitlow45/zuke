"use client";

import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type Ref, type RefObject } from "react";
import { lettersIn, spreadsOf, type BookLine, type Pictures } from "@/lib/bookText";
import { BookPicture } from "./BookPicture";
import { coveredBySheet } from "./Lookup";
import { typing } from "./playerKeys";
import type { OnScreen } from "./useReading";

/** A manga, one page at a time or two where they fit side by side. A tap near an edge turns the page, and so does a swipe. */

/** Where the browser's own swipe back begins. */
const ITS_EDGE = 24;
/** How far a finger goes before it is clear which way, and how far or fast it has to go to turn the page. */
const DECIDED = 8, FAR_ENOUGH = 0.2, FAST_ENOUGH = 0.35;
/** The part at each side that turns the page. */
const SIDE = 0.34;
const GAP = 8;

export type PagesHandle = { show: (page: number) => void };

/**
 * How much room the pages have while no sheet is open, and how much is left of
 * it. A sheet covers their lower part instead of making them smaller, which
 * would move the bubble that was just tapped.
 */
function useRoom(box: RefObject<HTMLElement | null>, ruler: RefObject<HTMLElement | null>, bubble: number | null) {
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [open, setOpen] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const el = box.current, whole = ruler.current;
      if (!el || !whole) return;
      const above = el.getBoundingClientRect().top - whole.getBoundingClientRect().top;
      setRoom((was) => { const now = { width: el.clientWidth, height: Math.floor(whole.offsetHeight - above) }; return was.width === now.width && was.height === now.height ? was : now; });
      setOpen(el.clientHeight - coveredBySheet(el));
    };
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(box.current!);
    watcher.observe(ruler.current!);
    return () => watcher.disconnect();
  }, [box, ruler, bubble]);
  return { ...room, open };
}

export function BookPages({ book, lines, counted, pictures, title, language, rightToLeft, start, bubble, onBubble, onPage, screen, handle, ruler }: {
  book: string; lines: BookLine[];
  /** How many of the lines are the volume's own. What Zuke read comes after them, and changes nothing about how much there is to read. */
  counted: number;
  pictures: Pictures; title: string; language: string; rightToLeft: boolean; start: number;
  /** The one that is open, by the number of its line. */
  bubble: number | null; onBubble: (line: number | null) => void;
  onPage: (pages: number[]) => void;
  screen: RefObject<() => OnScreen | null>; handle: Ref<PagesHandle>;
  /** As tall as the frame around everything is without a sheet. */
  ruler: RefObject<HTMLElement | null>;
}) {
  const box = useRef<HTMLDivElement>(null), track = useRef<HTMLDivElement>(null);
  const { width, height, open } = useRoom(box, ruler, bubble);
  // Two pages are shown where each one is still as tall as the room is. Most are about 7 by 10.
  const two = width > 0 && width / height > 1.25;
  const spreads = useMemo(() => spreadsOf(pictures, two), [pictures, two]);
  const [page, setPage] = useState(start);
  const at = Math.max(0, spreads.findIndex((s) => s.includes(page)));
  const bubbles = useMemo(() => {
    const all = new Map<number, number[]>();
    lines.forEach((l, i) => { if (l.box) all.set(l.page!, [...(all.get(l.page!) ?? []), i]); });
    return all;
  }, [lines]);

  // Pages next to each other slide. To one far away there is nothing in between to slide past.
  const [slides, setSlides] = useState(false);
  const go = useCallback((to: number) => {
    const spread = spreads[to];
    if (!spread) return;
    setSlides(Math.abs(to - at) === 1);
    setPage(spread[0]!);
    onBubble(null);
  }, [spreads, at, onBubble]);
  useImperativeHandle(handle, () => ({ show: (to: number) => { setSlides(false); setPage(Math.min(Math.max(0, to), pictures.length - 1)); } }), [pictures.length]);
  const spread = spreads[at]!;
  const told = useRef(onPage);
  told.current = onPage;
  useEffect(() => told.current(spread), [spread]);
  useLayoutEffect(() => {
    screen.current = () => ({ place: spread[0]!, to: spread.at(-1)! + 1, seen: spread.map((p) => ({ place: p, letters: (bubbles.get(p) ?? []).reduce((sum, i) => sum + (i < counted ? lettersIn(lines[i]!.text) : 0), 0) })) });
    return () => { screen.current = () => null; };
  }, [screen, spread, bubbles, lines, counted]);

  /** On to the next pages is a step to the left in a book that is read from the right. */
  const forward = rightToLeft ? -1 : 1;
  const latest = useRef({ at, go, forward });
  latest.current = { at, go, forward };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const { at, go, forward } = latest.current;
      const by = ({ ArrowRight: forward, ArrowLeft: -forward, PageDown: 1, PageUp: -1 } as Record<string, number>)[e.key];
      // The arrows move a slider while it has the focus.
      if (!by || typing(e) || (e.target as HTMLElement).closest("input")) return;
      e.preventDefault();
      go(at + by);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  /** A swipe ends in a click on whatever is under the finger, which nobody meant. */
  const swiped = useRef(0);
  useEffect(() => {
    const el = box.current!;
    let from: { x: number; y: number; at: number } | null = null, going = false, by = 0;
    const pull = (px: number) => track.current?.style.setProperty("--pull", `${px}px`);
    const down = (e: TouchEvent) => {
      const t = e.touches[0]!;
      going = false;
      by = 0;
      // Two fingers make the page bigger, and once it is, one finger moves it around.
      from = e.touches.length === 1 && t.clientX > ITS_EDGE && (window.visualViewport?.scale ?? 1) < 1.01 ? { x: t.clientX, y: t.clientY, at: e.timeStamp } : null;
    };
    const move = (e: TouchEvent) => {
      if (!from || e.touches.length > 1) return;
      const dx = e.touches[0]!.clientX - from.x, dy = e.touches[0]!.clientY - from.y;
      if (!going) {
        if (Math.hypot(dx, dy) < DECIDED) return;
        if (Math.abs(dy) > Math.abs(dx)) { from = null; return; }
        going = true;
        track.current?.toggleAttribute("data-held", true);
      }
      e.preventDefault();
      const { at, forward } = latest.current, to = at - Math.sign(dx) * forward;
      // There is nothing beyond the first and the last page, so there it gives way only a little.
      by = to < 0 || to >= spreads.length ? dx / 4 : dx;
      pull(by);
    };
    const up = (e: TouchEvent) => {
      if (going && from) {
        swiped.current = Date.now();
        const { at, go, forward } = latest.current, speed = Math.abs(by) / Math.max(1, e.timeStamp - from.at);
        track.current?.toggleAttribute("data-held", false);
        pull(0);
        if (e.type === "touchend" && (Math.abs(by) > el.clientWidth * FAR_ENOUGH || (Math.abs(by) > 24 && speed > FAST_ENOUGH))) go(at - Math.sign(by) * forward);
      }
      from = null;
      going = false;
    };
    el.addEventListener("touchstart", down, { passive: true });
    // Not passive, because the page would otherwise scroll along.
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", up);
    el.addEventListener("touchcancel", up);
    return () => { el.removeEventListener("touchstart", down); el.removeEventListener("touchmove", move); el.removeEventListener("touchend", up); el.removeEventListener("touchcancel", up); };
  }, [spreads]);

  const tap = (e: MouseEvent<HTMLElement>) => {
    if (Date.now() - swiped.current < 400) return;
    const hit = (e.target as HTMLElement).closest<HTMLElement>("[data-bubble]");
    if (hit) return onBubble(Number(hit.dataset.bubble));
    if (bubble !== null) return onBubble(null);
    const { left, width } = box.current!.getBoundingClientRect(), x = (e.clientX - left) / width;
    if (x < SIDE) go(at - forward);
    else if (x > 1 - SIDE) go(at + forward);
  };

  const sizes = (spread: number[]) => {
    const shapes = spread.map((p) => pictures[p]![0] / pictures[p]![1]), across = shapes.reduce((sum, s) => sum + s, 0);
    const tall = Math.min(height, width / across);
    return shapes.map((s) => ({ width: Math.floor(tall * s), height: Math.floor(tall) }));
  };
  // Up just far enough for the bubble that is open to stay above the sheet.
  const openAt = bubble === null ? undefined : lines[bubble];
  const pageHeight = openAt?.box ? sizes(spread)[0]!.height : 0;
  const lowest = openAt?.box ? (height - pageHeight) / 2 + openAt.box[3] * pageHeight + 14 : 0;
  const lift = Math.max(0, Math.min(lowest - open, height - open));

  return (
    <div ref={box} className="book-pages" onClick={tap}>
      <div ref={track} className="book-track" data-slides={slides || undefined} style={{ height, "--at": -at * forward, "--lift": `${-lift}px` } as React.CSSProperties}>
        {height > 0 && spreads.slice(Math.max(0, at - 1), at + 3).map((s) => {
          const index = spreads.indexOf(s), fits = sizes(s);
          return (
            <div key={s[0]} className="book-spread" aria-hidden={index !== at} style={{ left: `calc(${index * forward} * (100% + ${GAP}px))`, flexDirection: rightToLeft ? "row-reverse" : "row" }}>
              {s.map((p, i) => (
                <div key={p} className="book-sheet" role="group" aria-label={`${title}, page ${p + 1}`} style={fits[i]}>
                  <BookPicture book={book} number={p} width={pictures[p]![0]} height={pictures[p]![1]} eager />
                  {(bubbles.get(p) ?? []).map((n) => {
                    const [left, top, right, bottom] = lines[n]!.box!;
                    return (
                      <button
                        key={n} type="button" className="bubble" data-bubble={n} data-found={n >= counted || undefined} aria-pressed={bubble === n} tabIndex={index === at ? 0 : -1} lang={language} aria-label={lines[n]!.text}
                        style={{ left: `${left * 100}%`, top: `${top * 100}%`, width: `${(right - left) * 100}%`, height: `${(bottom - top) * 100}%` }}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
