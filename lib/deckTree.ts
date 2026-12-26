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

export type DueDeck<T> = { deck: T; label: string; branch: Branch };

/**
 * The decks with something to study. One that has nothing of its own beside a
 * single deck inside it is left out, since both would open the same cards. The
 * inner one then says where it is.
 */
export function dueDecks<T extends { name: string; new: number; learning: number; review: number }>(decks: T[]): DueDeck<T>[] {
  const inside = (deck: T, outer: T) => deck.name.startsWith(`${outer.name}::`);
  const same = (a: T, b: T) => a.new === b.new && a.learning === b.learning && a.review === b.review;
  const due = decks.filter((d) => d.new + d.learning + d.review > 0);
  const shown = due.filter((d) => !due.some((o) => inside(o, d) && same(o, d)));
  const labels = shown.map((d) => {
    const around = shown.filter((o) => inside(d, o)).sort((a, b) => b.name.length - a.name.length)[0];
    return d.name.slice(around ? around.name.length + 2 : 0).split("::").join(" \u203a ");
  });
  const names = shown.map((d) => shown.flatMap((o, i) => (o === d || inside(d, o) ? [labels[i]!] : [])).join("::"));
  return branches(names).map((branch, i) => ({ deck: shown[i]!, label: labels[i]!, branch }));
}
