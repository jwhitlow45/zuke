import { ACCENT_CARDS, type AccentCards } from "./deckAccents";
import { KANA, type Kana } from "./deckKana";
import { PLAYS, type Play } from "./deckPlay";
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

type Shown = { play: Play; kana: Kana; accents: AccentCards };
export type ShownKind = keyof Shown;

/** All that people choose about how Zuke shows the cards of a deck: under which key a connection keeps it, what there is to choose from, and what it is where nobody chose anything. */
export const SHOWN: { [K in ShownKind]: { kept: string; among: readonly Shown[K][]; usual: Shown[K] } } = {
  play: { kept: "play", among: PLAYS, usual: "usual" },
  kana: { kept: "kana", among: KANA, usual: "usual" },
  /** Kept as `pitch`, since that was all there was at first. */
  accents: { kept: "pitch", among: ACCENT_CARDS, usual: "zuke" },
};

export const shownChoices = <K extends ShownKind>(config: Record<string, unknown>, kind: K): Record<string, Shown[K]> => choiceMap(config[SHOWN[kind].kept], SHOWN[kind].among);

/** What holds for a deck: its own choice, or else that of the nearest deck around it, or else the usual. */
export function shownIn<K extends ShownKind>(deck: Pick<Deck, "id" | "around">, choices: Record<string, Shown[K]>, kind: K): Shown[K] {
  const { own, around } = choiceOf(deck, choices);
  return own ?? around?.when ?? SHOWN[kind].usual;
}

/** Decks somebody chose any of it for. */
export const decksWithChoices = (config: Record<string, unknown>): string[] => (Object.keys(SHOWN) as ShownKind[]).flatMap((kind) => Object.keys(shownChoices(config, kind)));

/** The keys under which a connection keeps something by deck: the languages they count as, and how their cards are shown. */
export const KEPT_BY_DECK = ["decks", ...Object.values(SHOWN).map((s) => s.kept)];
