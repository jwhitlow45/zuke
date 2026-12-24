"use client";

import { useEffect, useState } from "react";
import { api } from "./api";

/** How much of a video somebody knows, on its picture in a list. */

/** What was found out before, so that a list somebody comes back to has it at once. */
const seen = new Map<string, number>();

/** By `youtube:<id>` or `media:<connection>:<item>`. `soon` are the ones worth having ready before anybody opens them. */
export function useShares(videos: string[], soon: string[] = []): Map<string, number> {
  const [, drawAgain] = useState(0);
  const asked = JSON.stringify({ videos, soon });
  useEffect(() => {
    if (asked === '{"videos":[],"soon":[]}') return;
    let gone = false;
    api<{ shares: Record<string, number> }>("shares", { body: JSON.parse(asked) as object }).then(({ shares }) => {
      for (const v of (JSON.parse(asked) as { videos: string[] }).videos) if (shares[v] === undefined) seen.delete(v); else seen.set(v, shares[v]);
      if (!gone) drawAgain((n) => n + 1);
    }, () => {});
    return () => { gone = true; };
  }, [asked]);
  return seen;
}

export const Share = ({ of }: { of: number | undefined }) => (of === undefined ? null : <span className="picture-share">{of}% known</span>);
