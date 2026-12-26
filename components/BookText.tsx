"use client";

import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type Ref, type RefObject } from "react";
import { lettersIn, type BookLine, type Pictures } from "@/lib/bookText";
import type { Ruby } from "@/lib/furigana";
import type { Marker } from "@/lib/known";
import { BookPicture } from "./BookPicture";
import { nearestWord, read, useParts, Words, type Picked, type PickInLine } from "./Lookup";
import { passedOf, type OnScreen } from "./useReading";
import { KEYS, useWordKeys } from "./wordKeys";

/** One chapter to scroll through, in the look of a transcript. */

type Drawing = { book: string; pictures: Pictures; language: string; segmenter: Intl.Segmenter | null; marker: Marker | null; lookup: boolean; onPick: PickInLine };
type Chosen = { picked: Picked | null; matched: [number, number] | null; looking: boolean };

function Piece({ line, number, rubies, chosen, drawing: { language, segmenter, marker, onPick } }: { line: BookLine; number: number; rubies: Ruby[] | undefined; chosen: Chosen | null; drawing: Drawing }) {
  const parts = useParts(line.text, rubies, language, segmenter, marker);
  return <Words parts={parts} rubies={rubies} picked={chosen?.picked?.index ?? null} matched={chosen?.matched ?? null} inList onPick={(index, from) => onPick(number, index, from)} />;
}

/** The lines from one to another, which the book has as one paragraph. Its words are only taken apart `near` the screen: a chapter can have thirty thousand of them. */
const Paragraph = memo(function Paragraph({ lines, from, rubies, near, chosen, found, drawing }: {
  lines: BookLine[]; from: number; rubies: (Ruby[] | undefined)[]; near: boolean; chosen: Chosen | null; found: number | null; drawing: Drawing;
}) {
  const first = lines[0]!, { book, pictures, lookup, language, onPick } = drawing;
  if (first.picture !== undefined) {
    const [width, height] = pictures[first.picture] ?? [4, 3];
    return <div data-line={from} className="book-figure"><BookPicture book={book} number={first.picture} width={width} height={height} /></div>;
  }
  const tap = (e: MouseEvent<HTMLElement>) => {
    // Letting go at the end of a selection is not a tap on a word.
    if (getSelection()?.isCollapsed === false) return;
    const word = nearestWord(e), line = word?.closest<HTMLElement>("[data-line]");
    if (word && line) onPick(Number(line.dataset.line), Number(word.dataset.index));
  };
  const Tag = first.heading ? "h2" : "p";
  return (
    <Tag className="passage" data-gap={first.gap} data-flush={/^[「『（(“"〈《【―…]/.test(first.text) || undefined} onClick={near && lookup ? tap : undefined}>
      {lines.map((line, i) => (
        <span key={i} data-line={from + i} data-found={found === from + i || undefined} data-looking={(chosen?.looking && chosen.picked?.line === from + i) || undefined}>
          {near && lookup ? <Piece line={line} number={from + i} rubies={rubies[i]} chosen={chosen?.picked?.line === from + i ? chosen : null} drawing={drawing} /> : read({ text: line.text, index: 0 }, rubies[i])}
        </span>
      ))}
    </Tag>
  );
});

/** The first of `rows` for which this holds, when it holds for all after it too. */
function firstWhere(rows: HTMLElement[], holds: (row: HTMLElement) => boolean): number {
  let low = 0, high = rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (holds(rows[middle]!)) high = middle;
    else low = middle + 1;
  }
  return low;
}

const NEAR = 24;
/** Room over the line a book opens at, so it does not look cut off. */
const ABOVE = 10;
const FOUND_FOR = 3000;

/** A line that was looked for, or the one somebody left the book at. */
export type Where = { place: number; found?: boolean; resume?: boolean };
export type TextHandle = { show: (to: Where) => void };

export function BookText({ chapter, lines, rubies, size, chosen, screen, list, handle, start, drawing, after }: {
  chapter: number; lines: BookLine[]; rubies: (Ruby[] | undefined)[]; size: number; chosen: Chosen; drawing: Drawing;
  screen: RefObject<() => OnScreen | null>; list: RefObject<HTMLDivElement | null>; handle: Ref<TextHandle>;
  /** Where it opens. */
  start: Where;
  /** What comes at the end of the chapter. */
  after: ReactNode;
}) {
  const paragraphs = useMemo(() => {
    const starts = lines.flatMap((l, i) => (l.on && i ? [] : [i]));
    return starts.map((from, i) => ({ from, lines: lines.slice(from, starts[i + 1]), rubies: rubies.slice(from, starts[i + 1]) }));
  }, [lines, rubies]);
  const [near, setNear] = useState<[number, number]>([start.place - NEAR, start.place + NEAR]);
  const [found, setFound] = useState<number | null>(start.found ? start.place : null);
  useEffect(() => { if (found === null) return; const timer = setTimeout(() => setFound(null), FOUND_FOR); return () => clearTimeout(timer); }, [found]);

  const rows = useRef<HTMLElement[]>([]);
  useLayoutEffect(() => { rows.current = [...list.current!.querySelectorAll<HTMLElement>("[data-line]")]; }, [lines, list]);
  /** The first line on screen, and the first one below it. */
  const inSight = useCallback((): [number, number] => {
    const box = list.current!, top = box.scrollTop + ABOVE + 2, bottom = box.scrollTop + box.clientHeight;
    // One line can begin in the row where another ends. Then it is the later one that is read here, or the place would go back a line each time the book opens.
    const first = Math.max(firstWhere(rows.current, (r) => r.offsetTop + r.offsetHeight > top), firstWhere(rows.current, (r) => r.offsetTop > top) - 1);
    return [first, firstWhere(rows.current, (r) => r.offsetTop >= bottom)];
  }, [list]);
  const look = useCallback(() => {
    if (!list.current) return;
    const [first, end] = inSight();
    setNear((now) => (first - 6 < now[0] || end + 6 > now[1] ? [first - NEAR, end + NEAR] : now));
  }, [list, inSight]);

  const show = useCallback(({ place: line, found, resume }: Where) => {
    const box = list.current, row = rows.current[Math.min(line, rows.current.length - 1)];
    if (!box || !row) return;
    const passed = resume ? passedOf(drawing.book, chapter, line) : 0;
    // The start of the chapter has room of its own.
    box.scrollTop = line === 0 && !passed ? 0 : row.offsetTop + passed * row.offsetHeight - (found ? box.clientHeight / 4 : ABOVE);
    if (found) setFound(line);
    look();
  }, [list, look, drawing.book, chapter]);
  useImperativeHandle(handle, () => ({ show }), [show]);
  // Out of sight until it is there. The page arrives with the chapter at its beginning.
  const begin = useRef(start);
  const [placed, setPlaced] = useState(start.place === 0);
  useLayoutEffect(() => { show(begin.current); setPlaced(true); }, [show]);
  useEffect(() => {
    const box = list.current!;
    let asked = 0;
    const scroll = () => { asked ||= requestAnimationFrame(() => { asked = 0; look(); }); };
    box.addEventListener("scroll", scroll, { passive: true });
    const resized = new ResizeObserver(look);
    resized.observe(box);
    return () => { cancelAnimationFrame(asked); resized.disconnect(); box.removeEventListener("scroll", scroll); };
  }, [list, look]);

  useLayoutEffect(() => {
    screen.current = () => {
      const box = list.current;
      if (!box?.clientHeight || !rows.current.length) return null;
      const [first, end] = inSight(), top = box.scrollTop, bottom = top + box.clientHeight;
      const seen = rows.current.slice(first, end).flatMap((r, i) => {
        const shows = Math.min(bottom, r.offsetTop + r.offsetHeight) - Math.max(top, r.offsetTop);
        return shows >= Math.min(r.offsetHeight, box.clientHeight) / 2 ? [{ place: first + i, letters: lettersIn(lines[first + i]!.text) }] : [];
      });
      const place = Math.min(first, lines.length - 1), row = rows.current[place]!;
      return { place, passed: Math.max(0, top + ABOVE - row.offsetTop) / Math.max(1, row.offsetHeight), to: seen.length ? seen.at(-1)!.place + 1 : place, seen };
    };
    return () => { screen.current = () => null; };
  }, [screen, list, inSight, lines]);

  useWordKeys(list, true);
  const raised = rubies.some((r) => r?.length);
  return (
    <div ref={list} className="transcript book-text" role="group" aria-label="Text" lang={drawing.language} tabIndex={0} aria-description={KEYS} data-read={raised || undefined} style={{ "--size": `${size}px`, visibility: placed ? undefined : "hidden" } as React.CSSProperties}>
      {paragraphs.map(({ from, lines: pieces, rubies }) => {
        const to = from + pieces.length, open = chosen.picked && chosen.picked.line >= from && chosen.picked.line < to;
        return <Paragraph key={from} lines={pieces} from={from} rubies={rubies} near={Boolean(open) || (to > near[0] && from < near[1])} chosen={open ? chosen : null} found={found !== null && found >= from && found < to ? found : null} drawing={drawing} />;
      })}
      {after}
    </div>
  );
}
