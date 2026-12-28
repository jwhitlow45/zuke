"use client";

import { useCallback, useEffect, useState } from "react";
import { choiceMap, choiceOf } from "@/lib/deckChoices";
import { isInside } from "@/lib/sources/deckLanguages";

const SIZES = ["0.8", "1", "1.25", "1.5", "1.8", "2.2", "2.7"] as const, USUAL = "1";
type Size = (typeof SIZES)[number];
const KEY = "zuke-card-sizes";

const read = (): Record<string, unknown> => { try { return (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown> | null) ?? {}; } catch { return {}; } };

/**
 * How much larger than designed the cards of a deck are drawn. Each deck has its
 * own size, since they are designed in every size there is, and the decks inside
 * follow. Kept on the device, because a phone and a desk want different ones.
 */
export function useCardSize(connection: string, deck: string, card: string) {
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  useEffect(() => setSizes(choiceMap(read()[connection], SIZES)), [connection]);
  // Not every app says of a card that its deck is inside the one that is open.
  const { own, around } = choiceOf({ id: card }, sizes), size = own ?? around?.when ?? sizes[deck] ?? USUAL, step = SIZES.indexOf(size);
  const resize = useCallback((by: number) => {
    const next = SIZES[step + by];
    if (!next) return;
    const { [deck]: _, ...others } = Object.fromEntries(Object.entries(sizes).filter(([d]) => !isInside(d, deck)));
    const all = next === USUAL && !Object.keys(others).some((d) => isInside(deck, d)) ? others : { ...others, [deck]: next };
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [connection]: all }));
    setSizes(all);
  }, [connection, deck, sizes, step]);
  return { size: Number(size), smaller: step > 0 ? () => resize(-1) : undefined, larger: step < SIZES.length - 1 ? () => resize(1) : undefined };
}
