import { choiceMap, type Choice } from "./deckChoices";

/**
 * When a card shows how its kanji are read. Chosen for single decks, like when
 * they play their audio. `usual` leaves that to the deck. `shown` adds kana where
 * the deck has none, `answer` keeps them from the question, and `tap` from both
 * sides, until somebody taps them.
 */
export const KANA = ["usual", "shown", "answer", "tap"] as const;
export type Kana = (typeof KANA)[number];
export const KANA_LABELS: Record<Kana, string> = { usual: "As in\u00a0Anki", shown: "Always", answer: "On the\u00a0answer", tap: "When\u00a0tapped" };

export const kanaMap = (config: Record<string, unknown>): Record<string, Kana> => choiceMap(config.kana, KANA);
export const showsKana = ({ own, around }: Choice<Kana>): Kana => own ?? around?.when ?? "usual";
