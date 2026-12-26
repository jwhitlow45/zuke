import { normalizeLanguage } from "../languages";
import type { Deck } from "./types";

/** Which language the reviews of a deck count as. Chosen for single decks, by the id each app gives them, and followed by the decks inside. */

/** Anki names a deck inside another one "Parent::Child". Decks of other apps are named the same way here. */
export const isInside = (deck: string, parent: string) => deck.startsWith(`${parent}::`);

export const deckMap = (config: Record<string, unknown>): Record<string, string> => {
  const decks: Record<string, string> = {};
  if (config.decks && typeof config.decks === "object") {
    for (const [deck, language] of Object.entries(config.decks)) {
      const code = normalizeLanguage(String(language));
      if (code) decks[deck] = code;
    }
  }
  return decks;
};

/** The ids of the decks one is inside, nearest first. In Anki the id is the name, which says it. */
export function deckAncestors({ id, around }: Pick<Deck, "id" | "around">): string[] {
  const parts = id.split("::");
  return around ?? parts.slice(1).map((_, i) => parts.slice(0, parts.length - 1 - i).join("::"));
}

/** What a deck counts as, and the deck around it that decides this when it has no choice of its own. */
export function deckLanguage(deck: Pick<Deck, "id" | "around">, languages: Record<string, string>): { language: string | null; follows: string | null } {
  if (languages[deck.id]) return { language: languages[deck.id]!, follows: null };
  const follows = deckAncestors(deck).find((id) => languages[id]) ?? null;
  return { language: follows && languages[follows]!, follows };
}
