"use client";

import { useEffect, useState } from "react";

/** What a tap on a card does where it hits nothing that has a use of its own, such as a word. */
export const TAPS = { front: ["show", "play"], back: ["nothing", "play", "usual"] } as const;
export type Taps = { [Side in keyof typeof TAPS]: (typeof TAPS)[Side][number] };
type Side = keyof Taps;

const KEY = "zuke-card-taps", USUAL: Taps = { front: "show", back: "play" };
const one = <S extends Side>(side: S, of: Partial<Record<Side, unknown>>) => (TAPS[side] as readonly unknown[]).includes(of[side]) ? of[side] as Taps[S] : USUAL[side];
function read(): Taps {
  try {
    const kept = (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Taps> | null) ?? {};
    return { front: one("front", kept), back: one("back", kept) };
  } catch { return USUAL; }
}

/** Kept on the device, because a finger and a mouse want different ones. */
export function useCardTaps() {
  const [taps, setTaps] = useState(USUAL);
  useEffect(() => setTaps(read()), []);
  const choose = (change: Partial<Taps>) => {
    const next = { ...taps, ...change };
    localStorage.setItem(KEY, JSON.stringify(next));
    setTaps(next);
  };
  return [taps, choose] as const;
}
