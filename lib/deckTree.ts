/** Where one deck stands among the others, for the lines drawn from a deck to those inside it. */
export type Branch = {
  /** How many decks this one is inside. */
  depth: number;
  /** Levels whose line runs on past this deck, to one further down. */
  through: number[];
  /** Whether the deck after it is inside it. */
  parent: boolean;
};

/** For decks that are this many levels down, each after the one around it. */
export function linesOf(depths: number[]): Branch[] {
  return depths.map((depth, i) => {
    const through = Array.from({ length: depth }, (_, level) => level).filter((level) => depths.slice(i + 1).find((d) => d <= level + 1) === level + 1);
    return { depth, through, parent: (depths[i + 1] ?? 0) > depth };
  });
}

/** Anki writes a deck inside another as "Outer::Inner", and lists the outer one first. */
export const branches = (names: string[]): Branch[] => linesOf(names.map((name) => name.split("::").length - 1));

export const leafOf = (name: string) => name.split("::").at(-1)!;
export const deckLabel = (name: string) => name.split("::").join(" \u203a ");
