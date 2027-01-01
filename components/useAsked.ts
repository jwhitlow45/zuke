"use client";

import { useEffect, useState } from "react";
import { api } from "./api";

type Said<T> = { answer: T | null; error: string | null };
const NOTHING_YET = { answer: null, error: null };

/** What the server says at an address, asked for once something opens. An answer for an earlier address does not count for the next one. It is asked again when `turn` is another, and what was said stays until then. */
export function useAsked<T>(path: string, turn = 0): Said<T> {
  const [said, setSaid] = useState<(Said<T> & { path: string }) | null>(null);
  useEffect(() => {
    let gone = false;
    api<T>(path).then((answer) => { if (!gone) setSaid({ path, answer, error: null }); }, (err: Error) => { if (!gone) setSaid({ path, answer: null, error: err.message }); });
    return () => { gone = true; };
  }, [path, turn]);
  return said?.path === path ? said : NOTHING_YET;
}
