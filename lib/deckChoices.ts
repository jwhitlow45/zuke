import { deckAncestors } from "./sources/deckLanguages";
import type { Deck } from "./sources/types";

/** What is chosen for single decks, by the id the app gives them, and followed by the decks inside. */

/** What was chosen for the deck itself, and the nearest one around it that decides otherwise. */
export type Choice<T extends string> = { own: T | null; around: { deck: string; when: T } | null };

export const choiceMap = <T extends string>(kept: unknown, among: readonly T[]): Record<string, T> =>
  Object.fromEntries(Object.entries((kept && typeof kept === "object" ? kept : {}) as Record<string, unknown>).filter((e): e is [string, T] => among.includes(e[1] as T)));

export function choiceOf<T extends string>(deck: Pick<Deck, "id" | "around">, choices: Record<string, T>): Choice<T> {
  const near = deckAncestors(deck).find((id) => choices[id]);
  return { own: choices[deck.id] ?? null, around: near === undefined ? null : { deck: near, when: choices[near]! } };
}
