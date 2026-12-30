"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { byKeys } from "./focus";
import { SubtitlesMenu } from "./PlayerMenu";
import { FullScreenIcon, HIDE_AFTER, onMouseMoved, useScreen } from "./Screen";
import { Tool } from "./Tools";

/** How long they stay while a menu is open, for its choices to be read. */
const HIDE_MENU_AFTER = 8000;

const ROOM = ["--up", "--shrunk", "--lifted"];

/**
 * Raises the picture, and makes it smaller where that is not enough, until it
 * ends above the buttons, along with the line of subtitles when there is one.
 * Only the compositor works on it, because a new size would have the other
 * site lay out its player again for every step of the way.
 */
function makeRoom(frame: HTMLElement, tools: HTMLElement, wanted: boolean) {
  const { clientWidth, clientHeight: height } = frame;
  // Held upright, there is black under the picture in any case.
  const on = wanted && clientWidth > height;
  frame.toggleAttribute("data-room", on);
  if (!on) return;
  const video = frame.querySelector<HTMLElement>(".screen-video")!, line = frame.querySelector<HTMLElement>(":scope > .subtitles:not([data-note])");
  // The line already stays clear of the edge by its padding, all but 4px of it the space a phone needs there.
  const lifted = line ? height - tools.offsetTop - parseFloat(getComputedStyle(line).paddingBottom) + 4 : 0;
  const over = Math.max(0, video.offsetTop + video.offsetHeight - (line ? line.offsetTop - lifted : tools.offsetTop));
  const up = Math.min(over, video.offsetTop);
  frame.style.setProperty("--up", `${-up}px`);
  frame.style.setProperty("--shrunk", String(1 - (over - up) / video.offsetHeight));
  frame.style.setProperty("--lifted", `${-lifted}px`);
}

/**
 * Zuke's own buttons while another site's player fills the screen. Nothing may
 * cover that player, so they are under its picture, where the subtitles go
 * over them. They come and go like those of Zuke's player: with a move of the
 * mouse, a press, and while the video is paused.
 */
export function SideTools({ frame, playing, busy, pressed, onLeave }: {
  frame: RefObject<HTMLDivElement | null>; playing: boolean;
  /** Something is said beside them that has to stay for a moment. */
  busy: boolean;
  /** Called for a press inside the other site's player. */
  pressed: RefObject<() => void>;
  onLeave: () => void;
}) {
  const screen = useScreen()!, { lookingUp } = screen, lined = screen.subtitles.on;
  const tools = useRef<HTMLDivElement>(null);
  const [awake, setAwake] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuNow = useRef(false), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const poke = useCallback(() => {
    setAwake(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setAwake(false), menuNow.current ? HIDE_MENU_AFTER : HIDE_AFTER);
  }, []);
  const onMenu = useCallback((open: boolean) => { menuNow.current = open; setMenu(open); poke(); }, [poke]);

  const resting = playing && !awake && !busy;
  const shown = !resting && !lookingUp;
  const now = useRef({ shown, playing });
  now.current = { shown, playing };

  useEffect(() => {
    const el = frame.current!;
    pressed.current = poke;
    // The space bar would press the button that filled the screen again.
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const touched = matchMedia("(pointer: coarse)").matches;
    // Without a line under it, the picture of a phone that was just turned would move twice.
    if (!touched || el.querySelector(":scope > .subtitles")) poke();
    const stop = onMouseMoved(el, poke);
    const click = (e: MouseEvent) => {
      if (!(e.target as Element).matches(".screen, .screen-video, .subtitles, .screen-tools")) return;
      if (touched && now.current.shown && now.current.playing) { clearTimeout(timer.current); setAwake(false); } else poke();
    };
    const key = () => poke();
    el.addEventListener("click", click);
    document.addEventListener("keydown", key);
    return () => {
      pressed.current = () => {};
      stop();
      clearTimeout(timer.current);
      el.removeEventListener("click", click);
      document.removeEventListener("keydown", key);
      for (const name of ["data-still", "data-room"]) el.toggleAttribute(name, false);
      for (const name of ROOM) el.style.removeProperty(name);
    };
  }, [frame, poke, pressed]);

  useEffect(() => {
    frame.current!.toggleAttribute("data-still", resting);
    // The space bar would press a button that nobody sees anymore.
    const at = document.activeElement;
    if (resting && at instanceof HTMLElement && tools.current!.contains(at)) frame.current!.focus({ preventScroll: true });
  }, [frame, resting]);

  const wanted = shown && (menu || !lined);
  useLayoutEffect(() => {
    const el = frame.current!, room = () => makeRoom(el, tools.current!, wanted);
    room();
    const resized = new ResizeObserver(room);
    resized.observe(el);
    resized.observe(el.querySelector(".screen-video")!);
    return () => resized.disconnect();
  }, [frame, wanted, lined, screen.subtitles.size]);

  return (
    <div ref={tools} className="screen-tools" data-shown={shown || undefined} onFocus={() => { if (byKeys()) poke(); }}>
      <SubtitlesMenu shown={shown} onOpen={onMenu} onChoose={poke} />
      <Tool name="Leave full screen" keys="F" onClick={onLeave}><FullScreenIcon full /></Tool>
    </div>
  );
}
