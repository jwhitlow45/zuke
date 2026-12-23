"use client";

import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ReactElement } from "react";
import { isDrawer, useDrawer } from "./Drawer";
import { useVessel, VesselProvider } from "./Lively";

/**
 * Where an open video lives.
 *
 * It belongs to the app and not to its page, because a page is thrown away the
 * moment another tab is opened, and a rebuilt player has lost its place, its
 * scrolling, and whatever was open. One that plays goes on in the corner of
 * other pages. It is the same player, moved by its styles alone, so there are
 * never two. One that is paused waits out of sight. Only going back to the list
 * of videos, or opening another one, puts it away.
 */

type Show = { id: string; element: ReactElement; vessel: string };
type Where = "page" | "corner" | "away";
type Player = { wanted(): boolean; play(): void; pause(): void };

let show: Show | null = null;
let where: Where = "away";
let player: Player | null = null;
/** Where the picture was on screen, for it to move from there. */
let from: DOMRect | null = null;
let listeners: (() => void)[] = [];
const change = (next: Show | null, to: Where) => {
  if (next === show && to === where) return;
  const picture = to !== where && to !== "away" && where !== "away" && next?.id === show?.id ? document.querySelector(".stage .screen:not([data-full]) > .screen-video") : null;
  from = picture?.getBoundingClientRect() ?? from;
  show = next;
  where = to;
  for (const listen of listeners) listen();
};
const subscribe = (listen: () => void) => {
  listeners = [...listeners, listen];
  return () => { listeners = listeners.filter((l) => l !== listen); };
};

export const clearStage = () => change(null, "away");

/** Tells the stage how to ask the open video whether it plays, and how to stop it. */
export function holdPlayer(controls: Player): () => void {
  player = controls;
  return () => { if (player === controls) player = null; };
}

export const inCorner = () => where === "corner";
export const useInCorner = () => useSyncExternalStore(subscribe, inCorner, () => false);
/** For one that starts while it is out of sight, such as from the keys of a headset. */
export const showInCorner = () => { if (show && where === "away") change(show, "corner"); };
export const closeCorner = () => {
  if (where !== "corner") return;
  player?.pause();
  change(show, "away");
};

/** Stops the video for the length of another sound. Gives back what starts it again. */
export function hush(): () => void {
  const was = player;
  if (!was?.wanted()) return () => {};
  was.pause();
  return () => { if (player === was && where !== "away") was.play(); };
}

const WhereContext = createContext<Where>("page");
export const useWhere = () => useContext(WhereContext);
/** Whether the page with the video is the one on screen. */
export const useShown = () => useWhere() === "page";

/** Moves the picture over from where it was, between its page and the corner. */
function fly(from: DOMRect) {
  const frame = document.querySelector<HTMLElement>(".stage .screen");
  const picture = frame?.querySelector(".screen-video");
  if (!frame || !picture || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const at = frame.getBoundingClientRect(), to = picture.getBoundingClientRect();
  const scale = from.width / to.width;
  const [x, y] = [from.left - at.left - (to.left - at.left) * scale, from.top - at.top - (to.top - at.top) * scale];
  if (!Number.isFinite(scale)) return;
  frame.toggleAttribute("data-flying", true);
  const animation = frame.animate([{ transformOrigin: "0 0", transform: `translate(${x}px, ${y}px) scale(${scale})` }, { transformOrigin: "0 0", transform: "none" }], { duration: 360, easing: "cubic-bezier(.3, 1.2, .5, 1)" });
  const done = () => frame.toggleAttribute("data-flying", false);
  animation.finished.then(done, done);
}

export function Stage() {
  const current = useSyncExternalStore(subscribe, () => show, () => null);
  const at = useSyncExternalStore(subscribe, () => where, () => "away" as const);
  useLayoutEffect(() => {
    if (from) fly(from);
    from = null;
  }, [at]);
  const stage = useRef<HTMLDivElement>(null);
  useDrawer(stage, current?.id, at === "page");
  if (!current) return null;
  return (
    <VesselProvider value={current.vessel}>
      <WhereContext value={at}>
        <div ref={stage} className="shell stage" role={at === "page" ? "main" : "region"} aria-label={at === "page" ? undefined : "Player"} hidden={at === "away"} data-corner={at === "corner" || undefined} data-phone={isDrawer() || undefined} key={current.id}>
          <div className="above" aria-hidden>{Array.from({ length: 8 }, (_, i) => <i key={i} />)}</div>
          <div className="drawer"><div className="pull" aria-hidden />{current.element}</div>
        </div>
      </WhereContext>
    </VesselProvider>
  );
}

/** Put on a page in place of the video, which then appears on the stage for as long as the page is open. */
export function OnStage({ id, children }: { id: string; children: ReactElement }) {
  const vessel = useVessel();
  // Before the browser paints, so moving between pages never shows both or neither.
  useLayoutEffect(() => change({ id, element: children, vessel }, "page"), [id, children, vessel]);
  useLayoutEffect(() => () => change(show, player?.wanted() ? "corner" : "away"), []);
  return null;
}
