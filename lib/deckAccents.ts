import { choiceMap } from "./deckChoices";
import { deckAncestors, isInside } from "./sources/deckLanguages";
import type { Deck } from "./sources/types";

/** Which cards show the pitch accent, the stress, or the tones of their word in Zuke. Chosen for single decks, by the id the app gives them, and followed by the decks inside. */

/** Without a choice it is the cards Zuke made, since other decks were designed by somebody else, and some have accents of their own. */
export const ACCENT_CARDS = ["all", "zuke", "none"] as const;
export type AccentCards = (typeof ACCENT_CARDS)[number];
export const ACCENT_CARD_LABELS: Record<AccentCards, string> = { all: "On all\u00a0cards", zuke: "On Zuke's\u00a0cards", none: "Off" };
export const isAccentCards = (value: unknown): value is AccentCards => ACCENT_CARDS.includes(value as AccentCards);

/** Kept as `pitch`, since that was all there was at first. */
export const accentMap = (config: Record<string, unknown>): Record<string, AccentCards> => choiceMap(config.pitch, ACCENT_CARDS);

/** What holds for a deck: its own choice, or else that of the nearest deck around it. */
export const accentsIn = (deck: Pick<Deck, "id" | "around">, choices: Record<string, AccentCards>): AccentCards =>
  [deck.id, ...deckAncestors(deck)].map((id) => choices[id]).find(Boolean) ?? "zuke";

/** Decks that Zuke makes for saved words. All cards in them are its own. */
export const isZukes = (deck: string) => deck === "Zuke" || isInside(deck, "Zuke");
