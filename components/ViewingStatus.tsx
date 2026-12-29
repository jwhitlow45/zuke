"use client";

import type { ReactNode } from "react";
import { duration } from "@/lib/format";
import { C } from "@/lib/theme";
import { useTicking } from "./ticking";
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
  const total = useTicking(seconds, (now) => (now >= LOGS_AFTER ? duration(now) : null));
  const logged = !uncounted && !trouble && !untracked && total !== null;
  const text: ReactNode = uncounted
    ?? (trouble === "signed-out" ? <><a href={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}>Sign in</a> to{"\u00a0"}save</>
    : trouble ? "Not saved\u00a0yet"
    : untracked ?? (logged ? `${total} logged` : waiting));
  return <span role="status" title={title} style={{ flex: "none", whiteSpace: untracked ? undefined : "nowrap", ...(logged ? { color: C.good, fontWeight: 600 } : null) }}>{text}</span>;
}
