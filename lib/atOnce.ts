/** Lets only so many of something run at the same time. The rest wait, in the order they came. Whoever waits leaves the line when `gone` says so. */
export function atOnce(most: number) {
  const waiting: (() => void)[] = [];
  let running = 0;
  return async <T>(work: () => Promise<T>, gone?: AbortSignal): Promise<T> => {
    gone?.throwIfAborted();
    if (running < most) running++;
    else await new Promise<void>((begin, leave) => {
      waiting.push(begin);
      gone?.addEventListener("abort", () => {
        const place = waiting.indexOf(begin);
        if (place < 0) return;
        waiting.splice(place, 1);
        leave(gone.reason);
      }, { once: true });
    });
    try {
      return await work();
    } finally {
      // Its place goes to the next in line, so nobody who comes in between can take it.
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
