"use client";

import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactElement } from "react";
import { useVessel, VesselProvider } from "./Lively";

/**
 * Where an open video lives.
 *
 * It belongs to the app and not to its page, because a page is thrown away the
 * moment another tab is opened, and a rebuilt player has lost its place, its
 * scrolling, and whatever was open. Other pages hide it. Only going back to the
 * list of videos, or opening another one, puts it away.
 */

type Show = { id: string; element: ReactElement; vessel: string };

let show: Show | null = null;
let shown = false;
let listeners: (() => void)[] = [];
const change = (next: Show | null, visible: boolean) => {
  if (next === show && visible === shown) return;
  show = next;
  shown = visible;
  for (const listen of listeners) listen();
};
const subscribe = (listen: () => void) => {
  listeners = [...listeners, listen];
  return () => { listeners = listeners.filter((l) => l !== listen); };
};

export const clearStage = () => change(null, false);

const Shown = createContext(true);
/** Whether the page with the video is the one on screen. */
export const useShown = () => useContext(Shown);

export function Stage() {
  const current = useSyncExternalStore(subscribe, () => show, () => null);
  const visible = useSyncExternalStore(subscribe, () => shown, () => false);
  if (!current) return null;
  return (
    <VesselProvider value={current.vessel}>
      <Shown value={visible}>
        <main className="shell wide stage" hidden={!visible} key={current.id}>{current.element}</main>
      </Shown>
    </VesselProvider>
  );
}

/** Put on a page in place of the video, which then appears on the stage for as long as the page is open. */
export function OnStage({ id, children }: { id: string; children: ReactElement }) {
  const vessel = useVessel();
  // Before the browser paints, so moving between pages never shows both or neither.
  useLayoutEffect(() => change({ id, element: children, vessel }, true), [id, children, vessel]);
  useLayoutEffect(() => () => change(show, false), []);
  return null;
}

