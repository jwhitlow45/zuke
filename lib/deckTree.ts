/** Where one deck stands among the others, for the lines drawn from a deck to those inside it. */
export type Branch = {
  /** How many decks this one is inside. */
  depth: number;
  /** Levels whose line runs on past this deck, to one further down. */
  through: number[];
  /** Whether the deck after it is inside it. */
  parent: boolean;
};

/** Anki writes a deck inside another as "Outer::Inner", and lists the outer one first. */
export function branches(names: string[]): Branch[] {
  return names.map((name, i) => {
    const parts = name.split("::");
    const through = parts.slice(1).flatMap((_, level) => {
      const around = `${parts.slice(0, level + 1).join("::")}::`, own = parts.slice(0, level + 2).join("::");
      return names.slice(i + 1).some((other) => other.startsWith(around) && other !== own && !other.startsWith(`${own}::`)) ? [level] : [];
    });
    return { depth: parts.length - 1, through, parent: names[i + 1]?.startsWith(`${name}::`) ?? false };
  });
}

export const leafOf = (name: string) => name.split("::").at(-1)!;
export const deckLabel = (name: string) => name.split("::").join(" \u203a ");
