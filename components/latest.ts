/**
 * Which answer still counts, when questions overtake each other: the one to the last question, unless something was changed
 * here meanwhile. `of` keeps several things apart, such as the words of two languages.
 */
export function latest() {
  const last = new Map<string, number>(), answered = new Set<string>();
  const next = (of: string) => { const number = (last.get(of) ?? 0) + 1; last.set(of, number); return number; };
  return {
    /** To be called as the question is asked. What it gives back says whether the answer counts. */
    ask(of = "") {
      const own = next(of);
      return () => {
        if (last.get(of) !== own) return false;
        answered.add(of);
        return true;
      };
    },
    /** What is on its way would bring back what was there before. Says whether nothing was answered yet, which then has to be asked again. */
    change(of = "") {
      next(of);
      return !answered.has(of);
    },
  };
}
