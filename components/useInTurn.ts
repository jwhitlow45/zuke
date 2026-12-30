import { useCallback, useRef } from "react";

/** Sends one thing after the other. Two on their way together can arrive in the wrong order, and then the older one would have the last word. */
export function useInTurn() {
  const last = useRef<Promise<unknown>>(Promise.resolve());
  return useCallback(<T>(send: () => Promise<T>): Promise<T> => {
    const sent = last.current.then(send);
    last.current = sent.catch(() => {});
    return sent;
  }, []);
}
