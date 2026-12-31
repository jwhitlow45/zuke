"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { calm } from "./calm";
import { isDrawer, useDrawer } from "./Drawer";
import { hearers } from "./hearers";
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
const { listen, tell } = hearers();
/** Not the one that waits its turn in a playlist. */
const frameOnStage = () => [...document.querySelectorAll<HTMLElement>(".stage .screen")].find((el) => !el.closest(".turn[hidden]"));
const change = (next: Show | null, to: Where) => {
  if (next === show && to === where) return;
  const picture = to !== where && to !== "away" && where !== "away" && next?.id === show?.id ? frameOnStage() : null;
  from = (picture?.dataset.full === undefined ? picture?.querySelector(":scope > .screen-video") : null)?.getBoundingClientRect() ?? from;
  show = next;
  where = to;
  tell();
};

export const clearStage = () => change(null, "away");

/** Tells the stage how to ask the open video whether it plays, and how to stop it. */
export function holdPlayer(controls: Player): () => void {
  player = controls;
  return () => { if (player === controls) player = null; };
}

export const inCorner = () => where === "corner";
export const useInCorner = () => useSyncExternalStore(listen, inCorner, () => false);
/** For one that starts while it is out of sight, such as from the keys of a headset. */
export const showInCorner = () => { if (show && where === "away") change(show, "corner"); };
export const closeCorner = () => {
  if (where !== "corner") return;
  player?.pause();
  change(show, "away");
};

/** Whether the open video plays, or is about to. */
export const isWanted = () => player?.wanted() ?? false;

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

/**
 * One of the players of a playlist whose videos are on several sites. The one
 * whose turn it is not stays on the page, out of sight and as quiet as a video
 * on a page that was left: iOS only lets a player start by itself that somebody
 * has started before, and a new one would have to be tapped again.
 */
export function Turn({ on, children }: { on: boolean; children: ReactNode }) {
  const where = useWhere();
  return <TurnContext value={on ? "on" : "waits"}><WhereContext value={on ? where : "away"}><div className="turn" hidden={!on}>{children}</div></WhereContext></TurnContext>;
}
const TurnContext = createContext<"on" | "waits" | null>(null);
/** Null for a video that is not part of a playlist. */
export const useTurn = () => useContext(TurnContext);

export type Listening = { on: boolean; turn: (on: boolean) => void };
const ListeningContext = createContext<Listening>({ on: false, turn: () => {} });
/** Whether somebody only listens to what is on the stage. That goes on through a playlist, and the next video opened has its picture again. */
export const useListening = () => useContext(ListeningContext);
function ListeningRoom({ children }: { children: ReactNode }) {
  const [on, turn] = useState(false);
  return <ListeningContext value={useMemo(() => ({ on, turn }), [on])}>{children}</ListeningContext>;
}

/** Moves the picture over from where it was, between its page and the corner. */
function fly(from: DOMRect) {
  const frame = frameOnStage();
  const picture = frame?.querySelector(".screen-video");
  if (!frame || !picture || calm()) return;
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
  const current = useSyncExternalStore(listen, () => show, () => null);
  const at = useSyncExternalStore(listen, () => where, () => "away" as const);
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
          <div className="drawer"><div className="pull" aria-hidden /><ListeningRoom>{current.element}</ListeningRoom></div>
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
