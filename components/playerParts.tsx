"use client";

import { useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { chapterAt, type Chapter } from "@/lib/chapters";
import { clock } from "@/lib/format";
import { PlayerMenu } from "./PlayerMenu";
import { SPEEDS } from "./playerKeys";
import type { VideoControls } from "./Reader";
import { useTicking, type Ticking } from "./ticking";

/** What a player has over the picture, in place of it while somebody only listens, or both. */

export const glyph = (d: string, fill = false) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);
const PLAY = "M8 5.5v13l10.5-6.5z";
const PAUSE = "M8 5v14M16 5v14";
const BACK = "M11 6L5 12l6 6M19 6l-6 6 6 6";
const AHEAD = "M13 6l6 6-6 6M5 6l6 6-6 6";
export const playGlyph = (paused: boolean) => glyph(paused ? PLAY : PAUSE, paused);

export const PlayButton = ({ paused, onClick }: { paused: boolean; onClick: () => void }) => <button type="button" className="player-big" aria-label={paused ? "Play" : "Pause"} onClick={onClick}>{playGlyph(paused)}</button>;

const SKIP = 10;
export const SkipButton = ({ way, skip }: { way: -1 | 1; skip: (by: number) => void }) => <button type="button" className="player-skip" aria-label={`${way < 0 ? "Back" : "Ahead"} ${SKIP} seconds`} onClick={() => skip(way * SKIP)}>{glyph(way < 0 ? BACK : AHEAD)}<span>{SKIP}</span></button>;

export const speedName = (rate: number) => `${rate}×`;
export const SpeedMenu = ({ rate, onChoose }: { rate: number; onChoose: (to: number) => void }) => (
  <PlayerMenu name="Playback speed" says={`Speed: ${speedName(rate)}`} className="player-speed" value={rate} options={SPEEDS.map((value) => ({ value, name: speedName(value), face: speedName(value) }))} onChoose={onChoose}>{speedName(rate)}</PlayerMenu>
);

/**
 * Every way to move a video by hand: to a place, by some seconds, to a share of
 * all of it, and with the bar, which the video does not follow while it is
 * dragged. `dragged` is where the finger is, and null while there is none.
 */
export function useSeeking({ go }: VideoControls, position: Ticking, total: number, touched?: () => void) {
  const [dragged, setDragged] = useState<number | null>(null);
  const at = useRef<number | null>(null);
  const seek = (to: number) => { go(to); touched?.(); };
  const move = (to: number | null) => { if ((at.current === null) !== (to === null)) touched?.(); at.current = to; setDragged(to); };
  return {
    dragged, seek,
    skip: (by: number) => seek(Math.min(Math.max(0, position.now() + by), total || Infinity)),
    toShare: (share: number) => seek(share * total),
    drags: { onDrag: move, onDrop: () => { if (at.current !== null) go(at.current); move(null); }, onStep: seek },
  };
}

/**
 * How far the video is. It moves apart from the buttons, which do not. While
 * they are away it goes by the second, because each step costs a layout. The
 * browser's own slider is there for the keyboard and for screen readers. A
 * finger needs more room than the line has, on both sides of the edge of the
 * picture that it lies on, so where that is gets measured here.
 */
export function SeekBar({ position, dragged, total, loaded, chapters, shown = true, onDrag, onDrop, onStep }: {
  position: Ticking; dragged: number | null; total: number; loaded: number; chapters: Chapter[]; shown?: boolean;
} & ReturnType<typeof useSeeking>["drags"]) {
  const at = useTicking(position, (now) => (shown ? now : Math.floor(now)));
  /** Where a mouse rests on it. */
  const [over, setOver] = useState<number | null>(null);
  const now = dragged ?? at, says = dragged ?? over;
  const share = (seconds: number) => (total ? Math.min(1, seconds / total) : 0), percent = (seconds: number) => `${share(seconds) * 100}%`;
  const starts = useMemo(() => chapters.slice(1).map((c) => c.start), [chapters]);
  const gaps = starts.length ? `linear-gradient(to right, ${starts.map((s) => `#000 calc(${percent(s)} - var(--gap)), #0000 0 calc(${percent(s)} + var(--gap)), #000 0`).join(", ")})` : undefined;
  const chapter = says !== null && chapters.length ? chapterAt(chapters, says) : null, last = chapter === chapters.length - 1;
  // Its own measure, which is right also where the page is turned on its side.
  const under = (e: PointerEvent<HTMLElement>) => Math.min(1, Math.max(0, e.nativeEvent.offsetX / e.currentTarget.offsetWidth)) * total;
  return (
    <div
      className="player-seek" data-dragged={dragged !== null || undefined} style={{ "--played": percent(now), "--loaded": percent(Math.max(loaded, now)), "--says": share(says ?? 0), "--gaps": gaps } as CSSProperties}
      onPointerDown={(e) => { if (e.button || !total) return; e.currentTarget.setPointerCapture(e.pointerId); setOver(null); onDrag(under(e)); }}
      onPointerMove={(e) => { if (dragged !== null) onDrag(under(e)); else if (e.pointerType === "mouse") setOver(under(e)); }}
      onPointerUp={onDrop} onPointerCancel={() => onDrag(null)} onPointerLeave={() => setOver(null)}
    >
      <input type="range" min={0} max={total || 1} step="any" value={Math.min(now, total || 1)} aria-label="Position" aria-valuetext={`${clock(now)} of ${clock(total)}`} onChange={(e) => onStep(Number(e.target.value))} />
      <span className="seek-line" />
      {chapter !== null && <span className="seek-line seek-part" style={{ clipPath: `inset(-20px ${last ? 0 : 100 - share(starts[chapter]!) * 100}% 0 ${percent(chapters[chapter]!.start)} round 0 0 ${last ? "var(--corner)" : 0} ${chapter ? 0 : "var(--corner)"})` }} />}
      <span className="seek-at" />
      {says !== null && <span className="seek-says">{chapter !== null && <small className="one-line">{chapters[chapter]!.title}</small>}{clock(says)}</span>}
    </div>
  );
}
