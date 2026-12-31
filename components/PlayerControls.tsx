"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { clock } from "@/lib/format";
import type { Chapter } from "@/lib/chapters";
import { ChaptersMenu } from "./Chapters";
import type { Switch } from "./kept";
import type { Controls } from "./Reader";
import { AirPlayButton, AutoplaySwitch, PlaybackMenu } from "./Playback";
import { SubtitlesMenu } from "./PlayerMenu";
import { nextSpeed, usePlayerKeys } from "./playerKeys";
import { glyph, PlayButton, playGlyph, SeekBar, SkipButton, useDragged } from "./playerParts";
import type { ChosenQuality } from "./Quality";
import { BigVideoButton, FullScreenIcon, HIDE_AFTER, onMouseMoved, useScreen } from "./Screen";
import { useShown } from "./Stage";
import { hasSystemWindow, toggleSystemWindow } from "./systemWindow";
import { useTicking, type Ticking } from "./ticking";
import { Tool } from "./Tools";

/**
 * Buttons over a library video. The browser's own would bring their own full
 * screen, which leaves the subtitles and the dictionary behind.
 */

type AppleVideo = HTMLVideoElement & { webkitShowPlaybackTargetPicker?: () => void };

const SOUND = "M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7";
const SILENT = "M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6";

/** How long the buttons stay after the last move while a menu of one is open, for its choices to be read. */
const HIDE_MENU_AFTER = 8000;

function Time({ position, dragged, total }: { position: Ticking; dragged: number | null; total: number }) {
  const at = useTicking(position, clock);
  return <span className="player-time">{dragged === null ? at : clock(dragged)}<span style={{ opacity: 0.7 }}>{"\u00a0"}/{"\u00a0"}{clock(total)}</span></span>;
}

export function PlayerControls({ video, controls, playing, position, length, chapters, quality, autoplay, onSeek }: {
  video: RefObject<HTMLVideoElement | null>; controls: Controls; playing: boolean;
  /** Where it is, or will start, before it has loaded. */
  position: Ticking;
  /** From the server, until the video says. */
  length: number;
  chapters: Chapter[];
  quality: ChosenQuality;
  /** Only in a playlist. */
  autoplay?: Switch;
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
  // Read while drawing, which is safe because the player only exists in the browser.
  const [mouse] = useState(() => matchMedia("(hover: hover) and (pointer: fine)").matches);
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
  usePlayerKeys(useShown() && !screen?.lookingUp, {
    skip,
    toggle: () => { toggle(); poke(); },
    to: (share) => { onSeek(share * total); poke(); },
    mute: () => { if (video.current) video.current.muted = !video.current.muted; poke(); },
    speed: (by) => { setSpeed(nextSpeed(video.current?.playbackRate ?? 1, by)); poke(); },
  });

  const { dragged, drags } = useDragged(onSeek, poke);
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
  const pressable = visible && !away && dragged === null && (!mouse || paused);

  const airPlay = airplay ? () => (video.current as AppleVideo | null)?.webkitShowPlaybackTargetPicker?.() : undefined;
  const settings = (
    <>
      <SubtitlesMenu shown={visible} onOpen={onMenu} onChoose={poke} />
      <PlaybackMenu
        rate={rate} quality={quality} autoplay={mouse ? autoplay : undefined} shown={visible} onOpen={onMenu} onSpeed={(to) => { setSpeed(to); poke(); }}
        onAirPlay={mouse ? airPlay : undefined}
        onPictureInPicture={pip ? () => { if (video.current) toggleSystemWindow(video.current); } : undefined}
      />
    </>
  );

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
        <div className="player-middle" data-comes-back>
          {!mouse && pressable && <SkipButton way={-1} skip={skip} />}
          {pressable && <PlayButton paused={paused} onClick={() => { toggle(); poke(); }} />}
          {buffering && <span className="player-waiting" role="status" aria-label="Loading" />}
          {!mouse && pressable && <SkipButton way={1} skip={skip} />}
        </div>
      )}
      {/* On a small picture one row has no room for all of them, and these are pressed less than those at the bottom, near the thumb. */}
      {!mouse && (
        <div className="player-row player-top">
          {autoplay && <AutoplaySwitch on={autoplay.on} turn={(to) => { autoplay.turn(to); poke(); }} />}
          {airPlay && <AirPlayButton onClick={airPlay} />}
          {settings}
        </div>
      )}
      <div className="player-bar">
        <div className="player-row">
          {mouse && <Tool name={paused ? "Play" : "Pause"} keys="K" onClick={toggle}>{playGlyph(paused)}</Tool>}
          <Time position={position} dragged={dragged} total={total} />
          {chapters.length > 0 && <ChaptersMenu chapters={chapters} position={position} dragged={dragged} shown={visible} onOpen={onMenu} onChoose={(start) => { onSeek(start); poke(); }} />}
          <span style={{ flex: 1 }} />
          {mouse && settings}
          {mouse && <Tool name={muted ? "Sound on" : "Mute"} keys="M" onClick={() => { if (video.current) video.current.muted = !muted; }}>{glyph(muted ? SILENT : SOUND)}</Tool>}
          <BigVideoButton />
          {screen && <Tool name={full ? "Leave full screen" : "Full screen"} keys="F" onClick={screen.toggle}><FullScreenIcon full={full} /></Tool>}
        </div>
        <SeekBar position={position} dragged={dragged} total={total} loaded={loaded} chapters={chapters} shown={visible} {...drags} />
      </div>
    </div>
  );
}
