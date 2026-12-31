/** When the cards of a deck play their audio in Zuke. */

/** `usual` is what the app itself does. It is a choice too, for a deck inside one that was changed. */
export const PLAYS = ["usual", "before", "after"] as const;
export type Play = (typeof PLAYS)[number];
export const PLAY_LABELS: Record<Play, string> = { usual: "As in\u00a0Anki", before: "Before the\u00a0answer", after: "After the\u00a0answer" };
