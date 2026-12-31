"use client";

import { useCallback, useMemo } from "react";
import { choiceMap, choiceOf } from "@/lib/deckChoices";
import { isInside } from "@/lib/sources/deckLanguages";
import { parsed, readKept, useKept } from "./kept";

const SIZES = ["0.8", "1", "1.25", "1.5", "1.8", "2.2", "2.7"] as const, USUAL = "1";
type Size = (typeof SIZES)[number];
const KEY = "zuke-card-sizes";

type Sizes = Record<string, unknown>;

/**
 * How much larger than designed the cards of a deck are drawn. Each deck has its
 * own size, since they are designed in every size there is, and the decks inside
 * follow. Kept on the device, because a phone and a desk want different ones.
 */
export function useCardSize(connection: string, deck: string, card: string) {
  const [kept, keep] = useKept(KEY), sizes = useMemo<Record<string, Size>>(() => choiceMap(parsed<Sizes>(kept)?.[connection], SIZES), [kept, connection]);
  // Not every app says of a card that its deck is inside the one that is open.
  const { own, around } = choiceOf({ id: card }, sizes), size = own ?? around?.when ?? sizes[deck] ?? USUAL, step = SIZES.indexOf(size);
  const resize = useCallback((by: number) => {
    const next = SIZES[step + by];
    if (!next) return;
    const { [deck]: _, ...others } = Object.fromEntries(Object.entries(sizes).filter(([d]) => !isInside(d, deck)));
    const all = next === USUAL && !Object.keys(others).some((d) => isInside(deck, d)) ? others : { ...others, [deck]: next };
    keep(JSON.stringify({ ...readKept<Sizes>(KEY), [connection]: all }));
  }, [connection, deck, sizes, step, keep]);
  return { size: Number(size), smaller: step > 0 ? () => resize(-1) : undefined, larger: step < SIZES.length - 1 ? () => resize(1) : undefined };
}
