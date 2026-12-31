"use client";

import { parsed, useKept } from "./kept";

/** What a tap on a card does where it hits nothing that has a use of its own, such as a word. */
export const TAPS = { front: ["show", "play"], back: ["nothing", "play", "usual"] } as const;
export type Taps = { [Side in keyof typeof TAPS]: (typeof TAPS)[Side][number] };
type Side = keyof Taps;

const KEY = "zuke-card-taps", USUAL: Taps = { front: "show", back: "play" };
const one = <S extends Side>(side: S, of: Partial<Record<Side, unknown>>) => (TAPS[side] as readonly unknown[]).includes(of[side]) ? of[side] as Taps[S] : USUAL[side];

/** Kept on the device, because a finger and a mouse want different ones. */
export function useCardTaps() {
  const [kept, keep] = useKept(KEY), of = parsed<Partial<Taps>>(kept) ?? {}, taps: Taps = { front: one("front", of), back: one("back", of) };
  return [taps, (change: Partial<Taps>) => keep(JSON.stringify({ ...taps, ...change }))] as const;
}
