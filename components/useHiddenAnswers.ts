"use client";

import { useMemo } from "react";
import { parsed, readKept, useKept } from "./kept";

const KEY = "zuke-hidden-answers";

/** The answers of an app that get no button, by what they are called there. Kept on the device, because a phone has less room for them than a desk, where there are keys too. */
export function useHiddenAnswers(connection: string) {
  const [kept, keep] = useKept(KEY);
  const hidden = useMemo(() => { const own = parsed<Record<string, unknown>>(kept)?.[connection]; return Array.isArray(own) ? own.filter((label) => typeof label === "string") : []; }, [kept, connection]);
  const hide = (labels: string[]) => keep(JSON.stringify({ ...readKept<object>(KEY), [connection]: labels }));
  return [hidden, hide] as const;
}
