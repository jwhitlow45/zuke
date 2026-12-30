"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { LayoutName } from "@/lib/layouts";
import { api } from "./api";
import { useInTurn } from "./useInTurn";

/** How somebody put a page together. A change shows at once, and what the server has to add to it follows. `sent` is what is saved of it. */
export function useLayout<T>(page: LayoutName, given: T) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const [layout, setLayout] = useState(given);
  const inTurn = useInTurn();
  const saving = useRef(0), saved = JSON.stringify(given);
  // One that was drawn before the last change would put it back for a moment.
  useEffect(() => { if (saving.current === 0) setLayout(JSON.parse(saved) as T); }, [saved]);
  const change = (next: T, sent: unknown = next) => {
    setLayout(next);
    setProblem(null);
    saving.current++;
    void inTurn(() => api("settings", { body: { [page]: sent } })).then(() => setProblem(null), (err: Error) => setProblem(err.message)).then(() => { if (--saving.current === 0) router.refresh(); });
  };
  return { layout, change, problem };
}
