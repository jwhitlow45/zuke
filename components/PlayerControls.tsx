"use client";

import { useCallback, useEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import { clock } from "@/lib/format";
import type { Controls } from "./Reader";
import { PlayerMenu, SubtitlesMenu } from "./PlayerMenu";
import { FullScreenIcon, HIDE_AFTER, onMouseMoved, typing, useScreen } from "./Screen";
import { useShown } from "./Stage";
import { hasSystemWindow, toggleSystemWindow } from "./systemWindow";
import { useTicking, type Ticking } from "./ticking";
import { Tool } from "./Tools";

/**
 * Buttons over a library video. The browser's own would bring their own full
 * screen, which leaves the subtitles and the dictionary behind.
 */

type AppleVideo = HTMLVideoElement & { webkitShowPlaybackTargetPicker?: () => void };

const icon = (d: string, fill = false) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);
const PLAY = "M8 5.5v13l10.5-6.5z";
const PAUSE = "M8 5v14M16 5v14";
const BACK = "M11 6L5 12l6 6M19 6l-6 6 6 6";
const AHEAD = "M13 6l6 6-6 6M5 6l6 6-6 6";
const AIRPLAY = "M6 17H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-2M12 15l5 6H7z";
const PIP = "M21 11V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M14 14h7v6h-7z";
const SOUND = "M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7";
const SILENT = "M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];
/** How long the buttons stay after the last move while a menu of one is open, for its choices to be read. */
const HIDE_MENU_AFTER = 8000;
const speedName = (rate: number) => `${rate}×`;

/** The bar moves with the video, apart from the buttons, which do not. While nobody sees it, it goes by the second, because each step costs a layout. */
function SeekBar({ position, dragged, total, loaded, shown, ...rest }: { position: Ticking; dragged: number | null; total: number; loaded: number; shown: boolean } & ComponentProps<"input">) {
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

function Time({ position, dragged, total }: { position: Ticking; dragged: number | null; total: number }) {
  const at = useTicking(position, clock);
  return <span className="player-time">{dragged === null ? at : clock(dragged)}<span style={{ opacity: 0.7 }}> / {clock(total)}</span></span>;
}

export function PlayerControls({ video, controls, playing, position, length, onSeek }: {
  video: RefObject<HTMLVideoElement | null>; controls: Controls; playing: boolean;
  /** Where it is, or will start, before it has loaded. */
  position: Ticking;
  /** From the server, until the video says. */
  length: number;
  /** Moves without starting or stopping it. */
  onSeek: (to: number) => void;
}) {
  const screen = useScreen(), full = Boolean(screen?.full);
  const [total, setTotal] = useState(length);
  const [loaded, setLoaded] = useState(0);
  const [paused, setPaused] = useState(true);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [airplay, setAirplay] = useState(false);
  const [pip, setPip] = useState(false);
  const [mouse, setMouse] = useState(false);
  const [dragged, setDragged] = useState<number | null>(null);
  const dragging = useRef(false);
  const [awake, setAwake] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Whether a menu of one of the buttons is open. */
  const menu = useRef(false);
  /** Keyboard focus among the buttons keeps them up. Not in full screen, where nothing may stay over the picture. */
  const focused = useRef(false);
  const filled = useRef(full);
  filled.current = full;
  const pointed = useRef(0);

  const poke = useCallback(() => {
    setAwake(true);
    clearTimeout(hideTimer.current);
    if (filled.current || !focused.current) hideTimer.current = setTimeout(() => {
      setAwake(false);
      // The space bar would press a button that nobody sees anymore, such as the one that leaves full screen.
      const at = document.activeElement;
      if (filled.current && at instanceof HTMLElement && at.closest(".player")) at.blur();
    }, menu.current ? HIDE_MENU_AFTER : HIDE_AFTER);
  }, []);
  const onMenu = useCallback((open: boolean) => { menu.current = open; poke(); }, [poke]);
  useEffect(() => () => clearTimeout(hideTimer.current), []);
  useEffect(() => { if (full && focused.current) poke(); }, [full, poke]);
  // All over the picture, so also on the subtitles. The button for full screen is under the mouse once that is on, so resting there may not keep the buttons up.
  useEffect(() => (video.current ? onMouseMoved(video.current.closest(".screen")!, poke) : undefined), [video, poke]);

  useEffect(() => {
    setMouse(matchMedia("(hover: hover) and (pointer: fine)").matches);
    const el = video.current as AppleVideo | null;
    if (!el) return;
    setPip(hasSystemWindow(el));
    const sync = () => {
      setPaused(el.paused);
      setMuted(el.muted);
      setRate(el.playbackRate);
      if (Number.isFinite(el.duration) && el.duration > 0) setTotal(el.duration);
      setLoaded(el.buffered.length ? el.buffered.end(el.buffered.length - 1) : 0);
    };
    const target = (e: Event) => setAirplay((e as Event & { availability?: string }).availability === "available");
    const events = ["play", "pause", "ended", "emptied", "volumechange", "ratechange", "durationchange", "progress", "loadedmetadata"];
    for (const name of events) el.addEventListener(name, sync);
    el.addEventListener("webkitplaybacktargetavailabilitychanged", target);
    sync();
    return () => {
      for (const name of events) el.removeEventListener(name, sync);
      el.removeEventListener("webkitplaybacktargetavailabilitychanged", target);
    };
  }, [video]);

  const toggle = useCallback(() => { if (video.current && !video.current.paused) controls.pause(); else controls.play(); }, [video, controls]);
  const skip = useCallback((by: number) => { onSeek(Math.min(Math.max(0, position.now() + by), total || Infinity)); poke(); }, [onSeek, position, total, poke]);
  // The default rate too, or loading another part of the video would go back to normal speed.
  const setSpeed = useCallback((to: number) => { const el = video.current; if (el) { el.defaultPlaybackRate = to; el.playbackRate = to; } }, [video]);
  /** For keys, which go one step slower or faster. */
  const stepSpeed = useCallback((by: number) => {
    const at = SPEEDS.indexOf(video.current?.playbackRate ?? 1);
    const to = SPEEDS[Math.min(Math.max(0, (at < 0 ? SPEEDS.indexOf(1) : at) + by), SPEEDS.length - 1)];
    if (to !== undefined) setSpeed(to);
  }, [video, setSpeed]);

  const shown = useShown();
  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const k = e.key.toLowerCase();
      // A button with focus already answers these, and would answer twice.
      if ((k === " " || k === "enter") && (e.target as HTMLElement).closest("button, a, [role=button], [role=switch]")) return;
      const action = { " ": toggle, k: toggle, arrowleft: () => skip(-5), arrowright: () => skip(5), j: () => skip(-10), l: () => skip(10), m: () => { if (video.current) video.current.muted = !video.current.muted; }, "<": () => stepSpeed(-1), ">": () => stepSpeed(1) }[k];
      if (!action || screen?.lookingUp) return;
      e.preventDefault();
      action();
      poke();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [shown, toggle, skip, stepSpeed, poke, video, screen?.lookingUp]);

  const commit = () => {
    if (!dragging.current) return;
    dragging.current = false;
    if (dragged !== null) onSeek(dragged);
    setDragged(null);
    poke();
  };

  const buffering = !paused && !playing;
  const visible = paused || awake || dragged !== null;
  // Subtitles move up out of the way of the buttons. A word opened from them
  // pauses the video, which would bring the buttons back and move the line out
  // from under the word, so they stay where they were until it closes.
  const liftedBefore = useRef(false);
  if (!screen?.lookingUp) liftedBefore.current = visible;
  const lifted = screen?.lookingUp ? liftedBefore.current : visible;
  const away = Boolean(screen?.lookingUp);
  // Also while it loads: a jump can take a server half a minute, and somebody may want to stop it or jump elsewhere.
  const pressable = visible && !away && (!mouse || paused);

  return (
    <div
      className="player" data-shown={(visible && !away) || undefined} data-lift={lifted || undefined} data-resting={(!visible && !away) || undefined}
      // Focus that came from the keyboard brings the buttons up, or it would land on one nobody can see.
      onPointerDownCapture={() => { pointed.current = Date.now(); }}
      onFocus={() => { if (Date.now() - pointed.current > 500) { focused.current = true; poke(); } }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null) && focused.current) { focused.current = false; poke(); } }}
    >
      <div className="player-shade" />
      <div
        className="player-surface"
        onClick={() => {
          // A mouse plays and pauses, as on any computer. A finger shows the buttons first, as on any phone.
          if (mouse) { toggle(); poke(); }
          else if (visible && !paused) { clearTimeout(hideTimer.current); setAwake(false); }
          else poke();
        }}
        // Not for a finger: two taps are how a phone shows the buttons and hides them again.
        onDoubleClick={() => { if (mouse) screen?.toggle(); }}
      />
      {(buffering || pressable) && (
        <div className="player-middle">
          {!mouse && pressable && <button type="button" className="player-skip" aria-label="Back 10 seconds" onClick={() => skip(-10)}>{icon(BACK)}<span>10</span></button>}
          {pressable && <button type="button" className="player-big" aria-label={paused ? "Play" : "Pause"} onClick={() => { toggle(); poke(); }}>{icon(paused ? PLAY : PAUSE, paused)}</button>}
          {buffering && <span className="player-waiting" role="status" aria-label="Loading" />}
          {!mouse && pressable && <button type="button" className="player-skip" aria-label="Ahead 10 seconds" onClick={() => skip(10)}>{icon(AHEAD)}<span>10</span></button>}
        </div>
      )}
      <div className="player-bar">
        <SeekBar
          position={position} dragged={dragged} total={total} loaded={loaded} shown={visible}
          onPointerDown={() => { dragging.current = true; setDragged(position.now()); poke(); }}
          onChange={(e) => { const to = Number(e.target.value); if (dragging.current) setDragged(to); else { onSeek(to); poke(); } }}
          onPointerUp={commit} onPointerCancel={commit} onBlur={commit}
        />
        <div className="player-row">
          {mouse && <Tool name={paused ? "Play" : "Pause"} onClick={toggle}>{icon(paused ? PLAY : PAUSE, paused)}</Tool>}
          <Time position={position} dragged={dragged} total={total} />
          <span style={{ flex: 1 }} />
          <PlayerMenu name="Playback speed" says={`Speed: ${speedName(rate)}`} className="player-speed" value={rate} options={SPEEDS.map((value) => ({ value, name: speedName(value), face: speedName(value) }))} shown={visible} onOpen={onMenu} onChoose={(to) => { setSpeed(to); poke(); }}>{speedName(rate)}</PlayerMenu>
          <SubtitlesMenu shown={visible} onOpen={onMenu} onChoose={poke} />
          {airplay && <Tool name="AirPlay" onClick={() => (video.current as AppleVideo | null)?.webkitShowPlaybackTargetPicker?.()}>{icon(AIRPLAY)}</Tool>}
          {pip && (
            <Tool name="Picture in picture" onClick={() => { if (video.current) toggleSystemWindow(video.current); }}>{icon(PIP)}</Tool>
          )}
          {mouse && <Tool name={muted ? "Sound on" : "Mute"} onClick={() => { if (video.current) video.current.muted = !muted; }}>{icon(muted ? SILENT : SOUND)}</Tool>}
          {screen && <Tool name={full ? "Leave full screen" : "Full screen"} onClick={screen.toggle}><FullScreenIcon full={full} /></Tool>}
        </div>
      </div>
    </div>
  );
}
