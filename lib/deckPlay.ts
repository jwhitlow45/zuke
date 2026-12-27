import { deckAncestors } from "./sources/deckLanguages";
import type { Deck } from "./sources/types";

/** When the cards of a deck play their audio in Zuke. Chosen for single decks, by the id the app gives them, and followed by the decks inside. */

/** `usual` is what the app itself does. It is a choice too, for a deck inside one that was changed. */
export const PLAYS = ["usual", "before", "after"] as const;
export type Play = (typeof PLAYS)[number];
export const PLAY_LABELS: Record<Play, string> = { usual: "As in\u00a0Anki", before: "Before the\u00a0answer", after: "After the\u00a0answer" };
export const isPlay = (value: unknown): value is Play => PLAYS.includes(value as Play);

export const playMap = (config: Record<string, unknown>): Record<string, Play> =>
  Object.fromEntries(Object.entries((config.play && typeof config.play === "object" ? config.play : {}) as Record<string, unknown>).filter((e): e is [string, Play] => isPlay(e[1])));

/** What was chosen for the deck itself, and the nearest one around it that decides otherwise. */
export type PlayView = { own: Play | null; around: { deck: string; when: Play } | null };

export function playOf(deck: Pick<Deck, "id" | "around">, plays: Record<string, Play>): PlayView {
  const near = deckAncestors(deck).find((id) => plays[id]);
  return { own: plays[deck.id] ?? null, around: near === undefined ? null : { deck: near, when: plays[near]! } };
}

export const playsWhen = ({ own, around }: PlayView): Play => own ?? around?.when ?? "usual";
