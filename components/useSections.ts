"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { withHidden, type Section } from "@/lib/sections";
import { api } from "./api";

/**
 * The order of a page somebody puts together, saved under `name`. It changes at
 * once, and what is in a section that was added follows. `usual` is what the
 * page starts with.
 */
export function useSections<Id extends string>(name: "library" | "today", given: Id[], sections: Section<Id>[], usual: readonly Id[]) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const [order, setOrder] = useState(given);
  const saving = useRef(0), saved = given.join();
  // One that was drawn before the last change would put it back for a moment.
  useEffect(() => { if (saving.current === 0) setOrder(saved ? (saved.split(",") as Id[]) : []); }, [saved]);
  /** Null goes back to the usual one. */
  const change = (shown: Id[] | null) => {
    const next = shown && withHidden(shown, order, sections);
    setOrder(next ?? [...usual]);
    setProblem(null);
    saving.current++;
    void api("settings", { body: { [name]: next } }).catch((err: Error) => setProblem(err.message)).then(() => { if (--saving.current === 0) router.refresh(); });
  };
  return { on: order.filter((id) => sections.some((s) => s.id === id)), change, problem };
}
