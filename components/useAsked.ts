"use client";

import { useEffect, useState } from "react";
import { api } from "./api";

/** What the server says at an address, asked for once something opens. An answer for an earlier address comes too late to count. */
export function useAsked<T>(path: string): { answer: T | null; error: string | null } {
  const [said, setSaid] = useState<{ answer: T | null; error: string | null }>({ answer: null, error: null });
  useEffect(() => {
    let gone = false;
    api<T>(path).then((answer) => { if (!gone) setSaid({ answer, error: null }); }, (err: Error) => { if (!gone) setSaid({ answer: null, error: err.message }); });
    return () => { gone = true; };
  }, [path]);
  return said;
}
