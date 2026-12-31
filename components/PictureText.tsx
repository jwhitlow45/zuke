"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import type { Marker } from "@/lib/known";
import { characterAt, cornersOf, linesOf, rowsUnder, type PictureLine, type PictureRow, type RowSpot } from "@/lib/pictureText";
import type { Ruby } from "@/lib/ruby";
import { api } from "./api";
import { focusOn, lost, pressedOrFocused } from "./focus";
import { ICON } from "./Icon";
import { Filling, Quiet } from "./Lively";
import { partsOf, wordAt, type Picked, type PickInLine, type Source } from "./Lookup";
import { FullScreenButton } from "./Screen";
import { Tool } from "./Tools";

/** The text in a picture: the frame a video stopped at. What was read takes the place of the transcript for as long as the picture is open. */

/** The server takes nothing larger. */
const LONGEST_SIDE = 2560, MOST_BYTES = 8_000_000;
/** How sharp it is sent, and how sharp when that is too much. */
const SHARP = 0.92, LESS_SHARP = 0.7;

/** What is on screen now, to show and to send. What it is copied from can go on, and the outlines still fit. */
export function copyOf(what: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const share = Math.min(1, LONGEST_SIDE / Math.max(width, height)), canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [Math.max(1, Math.round(width * share)), Math.max(1, Math.round(height * share))];
  canvas.getContext("2d")!.drawImage(what, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function readText(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<PictureRow[]> {
  const jpeg = (sharp: number) => new Promise<Blob>((done, fail) => canvas.toBlob((made) => (made ? done(made) : fail(new Error("This browser could not copy the picture."))), "image/jpeg", sharp));
  let sent = await jpeg(SHARP);
  if (sent.size > MOST_BYTES) sent = await jpeg(LESS_SHARP);
  return (await api<{ rows: PictureRow[] }>("picture", { raw: sent, signal })).rows;
}

/** How the browser splits Japanese into words, where it can. */
export const wordsOf = () => (typeof Intl.Segmenter === "function" ? new Intl.Segmenter("ja", { granularity: "word" }) : null);

type Taken = {
  /** The video and the sound it was taken from. It ends with either. */
  of: string;
  canvas: HTMLCanvasElement;
  /** What its words remember about where they came from. */
  source: Source;
  /** Whether the video played before. */
  played: boolean;
};
export type Picture = Taken & {
  /** Null while it is read, and when that did not work, which `trouble` says. */
  text: { rows: PictureRow[]; lines: PictureLine[]; spots: RowSpot[] } | null;
  trouble: string | null;
  asking: AbortController;
};

/** The one picture that is open. `of` is what is on screen, and undefined while nothing there can be read. */
export function usePicture(of: string | undefined) {
  const [kept, setKept] = useState<Picture | null>(null);
  /** The same without the wait for the page to be drawn again. */
  const now = useRef<Picture | null>(null);
  const show = useCallback((picture: Picture | null) => { now.current = picture; setKept(picture); }, []);
  const close = useCallback(() => { now.current?.asking.abort(); show(null); }, [show]);
  const open = useCallback((taken: Taken) => {
    now.current?.asking.abort();
    const asked: Picture = { ...taken, text: null, trouble: null, asking: new AbortController() };
    /** Too late once it was closed, or asked for again. */
    const settle = (found: Partial<Picture>) => { if (now.current === asked) show({ ...asked, ...found }); };
    show(asked);
    readText(taken.canvas, asked.asking.signal).then((rows) => settle({ text: { rows, ...linesOf(rows, wordsOf()) } }), (err: Error) => settle({ trouble: err.message }));
  }, [show]);
  useEffect(() => close, [of, close]);
  return { picture: kept?.of === of ? kept : null, now, open, close };
}

/** Where a picture is drawn in a box, as large as fits. */
function drawnIn({ clientWidth: wide, clientHeight: high }: HTMLElement, { width, height }: HTMLCanvasElement) {
  const scale = Math.min(wide / width, high / height), size: [number, number] = [width * scale, height * scale];
  return { left: (wide - size[0]) / 2, top: (high - size[1]) / 2, size };
}

/** A word that is open, and the stretch of its line that is marked. */
type Open = { line: number; range: [from: number, to: number] };

/** Where the word card goes over the picture: beside a column, and otherwise under or over the row, never on it. All in pixels from the corner of `box`, which can be larger than the picture. */
export function besideRow(box: HTMLElement, { canvas, text }: Picture, { line, range }: Open) {
  const { rows, spots } = text!, parts = rowsUnder(rows, spots, line, range), first = parts[0];
  if (!first) return null;
  const { left, top, size } = drawnIn(box.querySelector(".screen-picture")!, canvas);
  const around = (corners: [number, number][]) => {
    const xs = corners.map(([x]) => left + x * size[0]), ys = corners.map(([, y]) => top + y * size[1]);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  const word = around(parts.flatMap((p) => cornersOf(rows[p.row]!, p.from, p.to)));
  const [before, after] = [word.left, box.clientWidth - word.right], [above, under] = [word.top, box.clientHeight - word.bottom];
  const beside = rows[first.row]!.upright && Math.max(before, after) >= ROOM_BESIDE ? (after >= before ? "right" as const : "left" as const) : null;
  return {
    x: beside === "right" ? word.right : beside === "left" ? word.left : (word.left + word.right) / 2,
    above: box.clientHeight - word.top, under: beside ? word.top : word.bottom, below: under >= above, beside,
  };
}
/** A card narrower than this less its gaps is hard to read. */
const ROOM_BESIDE = 262;

/** How far a finger can miss a row. */
const REACH = 24;

/** The picture over the player: all but its text is dimmed, and a tap on that opens the word there. */
export function PictureOver({ picture, rubies, language, segmenter, marker, open, listed, filled, onPick, onMiss, onLeave, onAgain }: {
  picture: Picture; rubies: Ruby[][] | null; language: string; segmenter: Intl.Segmenter | null; marker: Marker | null;
  open: Open | null;
  /** Whether what was read can be seen beside it. If not, it is all here. */
  listed: boolean;
  /** Whether it has the button for full screen. */
  filled: boolean;
  onPick: PickInLine; onMiss: () => void; onLeave: () => void; onAgain: () => void;
}) {
  const { canvas, text, trouble } = picture, { width, height } = canvas, id = useId();
  const holder = useRef<HTMLDivElement>(null), leave = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => { holder.current!.replaceChildren(canvas); }, [canvas]);
  // The player's button it was opened with is gone while it is open.
  useLayoutEffect(() => {
    const from = pressedOrFocused();
    if (!from?.closest(".player")) return;
    focusOn(leave.current!.querySelector<HTMLElement>("button:last-child"));
    return () => { requestAnimationFrame(() => { if (lost()) focusOn(from); }); };
  }, []);

  const outlines = useMemo(() => {
    const drawn = (row: PictureRow, from?: number, to?: number) => `M${cornersOf(row, from, to).map(([x, y]) => `${Math.round(x * width * 10) / 10} ${Math.round(y * height * 10) / 10}`).join("L")}Z`;
    return { drawn, rows: text?.rows.map((r) => drawn(r)) ?? [] };
  }, [text, width, height]);
  /** The word at a character of a row, or the nearest one in that row. */
  const find = (row: number, at: number) => {
    const { rows, lines, spots } = text!, spot = spots[row]!, line = lines[spot.line]!.text, split = partsOf(line, rubies?.[spot.line], language, segmenter);
    // As in the list, for a tap here to ask about the same.
    const word = wordAt(marker?.(line, split) ?? split, spot.at + at, [spot.at, spot.at + rows[row]!.text.length]);
    return word && { line: spot.line, index: word.index };
  };
  const tap = (e: MouseEvent<HTMLElement>) => {
    if (!text) return;
    const { left, top, size } = drawnIn(e.currentTarget, canvas), { offsetX, offsetY } = e.nativeEvent;
    const hit = characterAt(text.rows, [offsetX - left, offsetY - top], size, REACH), word = hit && find(hit.row, hit.at);
    if (word) onPick(word.line, word.index); else onMiss();
  };
  // A little more than the picture, which browsers round to another pixel than what is drawn over it.
  const all = `M-9-9H${width + 9}V${height + 9}H-9Z`;
  const marked = text && open ? rowsUnder(text.rows, text.spots, open.line, open.range) : [];

  return (
    <div className="screen-picture" style={{ "--shape": Math.min(16 / 9, width / height) } as CSSProperties}>
      <div ref={holder} />
      <svg viewBox={`0 0 ${width} ${height}`} aria-hidden={listed || undefined}>
        <mask id={id}><path fill="#fff" d={all} />{outlines.rows.map((d, i) => <path key={i} fill="#000" d={d} />)}</mask>
        <path className="picture-dim" d={all} mask={`url(#${id})`} />
        {text?.rows.map((r, i) => {
          const outline = <path className="picture-row" d={outlines.rows[i]} />, word = !listed && find(i, 0);
          if (listed) return <g key={i}>{outline}</g>;
          const pick = (from: SVGElement) => { if (word) onPick(word.line, word.index, from); };
          const press = (e: KeyboardEvent<SVGElement>) => { if (e.key !== "Enter" && e.key !== " ") return; e.preventDefault(); pick(e.currentTarget); };
          return (
            <g key={i} aria-label={r.text} lang={language} {...(word ? { role: "button", tabIndex: 0, onKeyDown: press, onClick: (e: MouseEvent<SVGElement>) => { e.stopPropagation(); pick(e.currentTarget); } } : { role: "img" })}>{outline}</g>
          );
        })}
        {marked.map(({ row, from, to }) => <path key={row} className="picture-word" d={outlines.drawn(text!.rows[row]!, from, to)} />)}
      </svg>
      {/* On top, for a tap to be measured from its corner, whichever way the screen is turned. */}
      <div className="picture-taps" onClick={tap} />
      {!text && !trouble && <span className="player-waiting" role={listed ? undefined : "status"} aria-label={listed ? undefined : "Reading the picture"} />}
      {!listed && (trouble || text?.rows.length === 0) && <p className="picture-says" role="status">{trouble ? <Trouble about={trouble} onAgain={onAgain} /> : NOTHING}</p>}
      <span ref={leave} className="picture-tools">
        {filled && <FullScreenButton />}
        <Tool name="Close" icon={ICON.cross} onClick={onLeave} />
      </span>
    </div>
  );
}

const NOTHING = "No text found in this\u00a0picture.";
const Trouble = ({ about, onAgain }: { about: string; onAgain: () => void }) => <>{about} <button type="button" className="link" onClick={onAgain}>Try{"\u00a0"}again</button></>;

/** In the place of the lines for as long as there are none. */
export function NoLinesYet({ picture: { text, trouble }, onAgain }: { picture: Picture; onAgain: () => void }) {
  if (!text && !trouble) return <Filling label="Reading the picture" />;
  return <div role="status" style={{ padding: "4px 8px 8px" }}><Quiet>{trouble ? <Trouble about={trouble} onAgain={onAgain} /> : NOTHING}</Quiet></div>;
}

/** What is marked in the text for a word that was picked: what the dictionary matched, and until it has, what was tapped. */
export function markedRange(line: string | undefined, picked: Picked, matched: [number, number] | null, language: string, segmenter: Intl.Segmenter | null): [from: number, to: number] {
  if (matched || line === undefined) return matched ?? [picked.index, picked.index + 1];
  const word = partsOf(line, undefined, language, segmenter).find((p) => p.index + p.text.length > picked.index);
  return [picked.index, word ? word.index + word.text.length : picked.index + 1];
}
