import { isInside } from "./sources/deckLanguages";

/** Which cards show the pitch accent, the stress, or the tones of their word in Zuke. */

/** Without a choice it is the cards Zuke made, since other decks were designed by somebody else, and some have accents of their own. */
export const ACCENT_CARDS = ["all", "zuke", "none"] as const;
export type AccentCards = (typeof ACCENT_CARDS)[number];
export const ACCENT_CARD_LABELS: Record<AccentCards, string> = { all: "On all\u00a0cards", zuke: "On Zuke's\u00a0cards", none: "Off" };

/** Decks that Zuke makes for saved words. All cards in them are its own. */
export const isZukes = (deck: string) => deck === "Zuke" || isInside(deck, "Zuke");
