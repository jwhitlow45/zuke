"use client";

import { useRef, useState, type ComponentProps } from "react";
import { clock } from "@/lib/format";
import { PlayerMenu } from "./PlayerMenu";
import { SPEEDS } from "./playerKeys";
import { useTicking, type Ticking } from "./ticking";

/** What a player has in both of its forms: over the picture, and in place of it while somebody only listens. */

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

const speedName = (rate: number) => `${rate}×`;
export const SpeedMenu = ({ rate, shown, onOpen, onChoose }: { rate: number; shown?: boolean; onOpen?: (open: boolean) => void; onChoose: (to: number) => void }) => (
  <PlayerMenu name="Playback speed" says={`Speed: ${speedName(rate)}`} className="player-speed" value={rate} options={SPEEDS.map((value) => ({ value, name: speedName(value), face: speedName(value) }))} shown={shown} onOpen={onOpen} onChoose={onChoose}>{speedName(rate)}</PlayerMenu>
);

/** For the bar to be dragged without the video following each step. `dragged` is where the finger is, and null while there is none. */
export function useDragged(position: Ticking, onSeek: (to: number) => void, touched?: () => void) {
  const [dragged, setDragged] = useState<number | null>(null);
  const dragging = useRef(false);
  const commit = () => {
    if (!dragging.current) return;
    dragging.current = false;
    if (dragged !== null) onSeek(dragged);
    setDragged(null);
    touched?.();
  };
  const drags: ComponentProps<"input"> = {
    onPointerDown: () => { dragging.current = true; setDragged(position.now()); touched?.(); },
    onChange: (e) => { const to = Number(e.target.value); if (dragging.current) setDragged(to); else { onSeek(to); touched?.(); } },
    onPointerUp: commit, onPointerCancel: commit, onBlur: commit,
  };
  return { dragged, drags };
}

/** The bar moves with the video, apart from the buttons, which do not. While nobody sees it, it goes by the second, because each step costs a layout. */
export function SeekBar({ position, dragged, total, loaded, shown = true, ...rest }: { position: Ticking; dragged: number | null; total: number; loaded: number; shown?: boolean } & ComponentProps<"input">) {
  const at = useTicking(position, (now) => (shown ? now : Math.floor(now)));
  const now = dragged ?? at;
  const percent = (seconds: number) => `${total ? Math.min(100, (seconds / total) * 100) : 0}%`;
  return (
    <input
      type="range" className="player-seek" min={0} max={total || 1} step="any" value={Math.min(now, total || 1)} aria-label="Position" aria-valuetext={`${clock(now)} of ${clock(total)}`}
      style={{ "--played": percent(now), "--loaded": percent(Math.max(loaded, now)) } as React.CSSProperties}
      {...rest}
    />
  );
}
