import { deckAncestors, isInside } from "./sources/deckLanguages";
import type { Deck } from "./sources/types";

/** Which cards show the pitch accent of their word in Zuke. Chosen for single decks, by the id the app gives them, and followed by the decks inside. */

/** Without a choice it is the cards Zuke made, since other decks were designed by somebody else, and some have accents of their own. */
export const PITCHES = ["all", "zuke", "none"] as const;
export type PitchCards = (typeof PITCHES)[number];
export const PITCH_LABELS: Record<PitchCards, string> = { all: "On all\u00a0cards", zuke: "On Zuke's\u00a0cards", none: "Off" };
export const isPitch = (value: unknown): value is PitchCards => PITCHES.includes(value as PitchCards);

export const pitchMap = (config: Record<string, unknown>): Record<string, PitchCards> =>
  Object.fromEntries(Object.entries((config.pitch && typeof config.pitch === "object" ? config.pitch : {}) as Record<string, unknown>).filter((e): e is [string, PitchCards] => isPitch(e[1])));

/** What holds for a deck: its own choice, or else that of the nearest deck around it. */
export const pitchIn = (deck: Pick<Deck, "id" | "around">, choices: Record<string, PitchCards>): PitchCards =>
  [deck.id, ...deckAncestors(deck)].map((id) => choices[id]).find(Boolean) ?? "zuke";

/** Decks that Zuke makes for saved words. All cards in them are its own. */
export const isZukes = (deck: string) => deck === "Zuke" || isInside(deck, "Zuke");
