"use client";

import type { ReactNode } from "react";
import { duration } from "@/lib/format";
import { C } from "@/lib/theme";
import { LOGS_AFTER, type useViewing } from "./useViewing";

/** One short phrase about a video or a book: whether its time counts, and whether it is safe. */
export function ViewingStatus({ viewing, uncounted, waiting, title }: {
  viewing: Pick<ReturnType<typeof useViewing>, "seconds" | "untracked" | "trouble">;
  /** Set when this video is known not to count. */
  uncounted: string | null;
  /** Shown before there is anything to log. */
  waiting: string; title?: string;
}) {
  const { seconds, untracked, trouble } = viewing;
  const logged = !uncounted && !trouble && !untracked && seconds >= LOGS_AFTER;
  const text: ReactNode = uncounted
    ?? (trouble === "signed-out" ? <><a href={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}>Sign in</a> to{"\u00a0"}save</>
    : trouble ? "Not saved\u00a0yet"
    : untracked ?? (logged ? `${duration(seconds)} logged` : waiting));
  return <span role="status" title={title} style={{ flex: "none", whiteSpace: untracked ? undefined : "nowrap", ...(logged ? { color: C.good, fontWeight: 600 } : null) }}>{text}</span>;
}
