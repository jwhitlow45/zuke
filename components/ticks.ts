/**
 * Words somebody ticked as known or not. An answer about the words of a text can have been on its way since before a tick
 * reached the server, and would take it back. So each question is told what was ticked since.
 */
type Tick = { known: boolean; saved: number; failed?: true; before?: Tick };

export function ticks() {
  const ticked = new Map<number, Tick>();
  /** Counts what happens, since two things can share a millisecond. */
  let now = 0;
  return {
    tick(id: number, known: boolean) {
      const own: Tick = { known, saved: Infinity, before: ticked.get(id) };
      ticked.set(id, own);
      return {
        saved: () => { own.saved = ++now; delete own.before; },
        // What was ticked before it still holds.
        failed: () => {
          own.failed = true;
          let last = ticked.get(id);
          while (last?.failed) last = last.before;
          if (last) ticked.set(id, last); else ticked.delete(id);
        },
      };
    },
    /** To be called as the question is asked, and what it gives back with the answer. */
    ask() {
      const asked = ++now;
      return <W extends { id: number; known: boolean }>(words: W[]): W[] => words.map((w) => { const own = ticked.get(w.id); return own && own.saved > asked ? { ...w, known: own.known } : w; });
    },
  };
}
