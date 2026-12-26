"use client";

import { useCallback, useState } from "react";
import { focusOn, lost } from "./focus";

/** Tracks one button's work: whether it is running, and what went wrong. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (work: () => Promise<void>) => {
    const button = document.activeElement as HTMLElement | null;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      // A button that cannot be pressed while it works loses the focus meanwhile.
      requestAnimationFrame(() => { if (lost() && button !== document.body && !button?.matches(":disabled")) focusOn(button); });
    }
  }, []);
  return { busy, error, setError, run };
}
