"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { showSaving } from "./SavedMark";

/**
 * Saves the newest value by itself, a moment after the last change.
 *
 * One request at a time: two on their way together can arrive in the wrong
 * order, and then the older value would be the one that stays.
 */
export function useSaver<T>(send: (value: T) => Promise<unknown>, wait = 0) {
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = useRef<{ value: T } | null>(null);
  const sending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const flush = async () => {
    if (sending.current) return;
    sending.current = true;
    const over = showSaving();
    try {
      while (next.current) {
        const { value } = next.current;
        next.current = null;
        try {
          await send(value);
        } catch (err) {
          // One that changed meanwhile still has to go, and stands in for this one.
          if (!next.current) throw err;
        }
      }
      setSaved(true);
      over(true);
      setError(null);
      router.refresh();
    } catch (err) {
      over(false);
      setError((err as Error).message);
    } finally {
      sending.current = false;
    }
  };
  const save = (value: T) => {
    next.current = { value };
    setSaved(false);
    clearTimeout(timer.current);
    // Not cancelled when leaving the page, so the last change is never lost.
    timer.current = setTimeout(() => void flush(), wait);
  };
  return { save, saved, error };
}

/**
 * For settings that change one by one. Only what changed is sent, so a page
 * left open cannot undo what was chosen on another device. What did not arrive
 * goes along with the next change. `join` says what two changes come to.
 */
export function useChanges<T extends object>(send: (changed: T) => Promise<unknown>, wait = 0, join = (before: T, after: T): T => ({ ...before, ...after })) {
  const unsent = useRef({} as T);
  const { save, error } = useSaver(async () => {
    const sent = unsent.current;
    unsent.current = {} as T;
    try {
      await send(sent);
    } catch (err) {
      unsent.current = join(sent, unsent.current);
      throw err;
    }
  }, wait);
  return { change: (to: T) => { unsent.current = join(unsent.current, to); save(undefined); }, error };
}
