import { choiceMap, type Choice } from "./deckChoices";

/** When the cards of a deck play their audio in Zuke. Chosen for single decks, by the id the app gives them, and followed by the decks inside. */

/** `usual` is what the app itself does. It is a choice too, for a deck inside one that was changed. */
export const PLAYS = ["usual", "before", "after"] as const;
export type Play = (typeof PLAYS)[number];
export const PLAY_LABELS: Record<Play, string> = { usual: "As in\u00a0Anki", before: "Before the\u00a0answer", after: "After the\u00a0answer" };

export const playMap = (config: Record<string, unknown>): Record<string, Play> => choiceMap(config.play, PLAYS);
export const playsWhen = ({ own, around }: Choice<Play>): Play => own ?? around?.when ?? "usual";
