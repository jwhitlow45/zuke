"use client";

import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

/**
 * How tall sections that are asked for by themselves were on this device, so
 * that each holds its place until it is here and nothing under it moves. Only
 * sizes are kept. One with nothing in it holds none.
 */
const ROOM = "zuke-section-room";
type Room = { width: number; of: Record<string, number> };
const roomsHere = () => JSON.parse(localStorage.getItem(ROOM) ?? "null") as Room | null;
const never = () => () => {};
function roomOf(id: string) {
  const kept = roomsHere(), tall = kept?.of[id];
  return tall === 0 || kept?.width === innerWidth ? tall : undefined;
}
export function useSectionRoom<E extends HTMLElement>(id: string, ready: boolean) {
  const box = useRef<E>(null), room = useSyncExternalStore(never, () => roomOf(id), () => undefined);
  useLayoutEffect(() => {
    if (!ready) return;
    const kept = roomsHere(), of = Object.entries(kept?.of ?? {}).filter(([, tall]) => tall === 0 || kept!.width === innerWidth);
    localStorage.setItem(ROOM, JSON.stringify({ width: innerWidth, of: { ...Object.fromEntries(of), [id]: box.current?.offsetHeight ?? 0 } } satisfies Room));
  });
  return { box, room };
}
