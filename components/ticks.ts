/**
 * Words somebody ticked as known or not. An answer about the words of a text can have been on its way since before a tick
 * reached the server, and would take it back. So each question is told what was ticked since.
 */
export function ticks() {
  const ticked = new Map<number, { known: boolean; saved: number }>();
  /** Counts what happens, since two things can share a millisecond. */
  let now = 0;
  return {
    tick(id: number, known: boolean) {
      const own = { known, saved: Infinity };
      ticked.set(id, own);
      return {
        saved: () => { own.saved = ++now; },
        failed: () => { if (ticked.get(id) === own) ticked.delete(id); },
      };
    },
    /** To be called as the question is asked, and what it gives back with the answer. */
    ask() {
      const asked = ++now;
      return <W extends { id: number; known: boolean }>(words: W[]): W[] => words.map((w) => { const own = ticked.get(w.id); return own && own.saved > asked ? { ...w, known: own.known } : w; });
    },
  };
}
