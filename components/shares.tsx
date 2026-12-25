"use client";

import { useEffect, useState } from "react";
import { api } from "./api";

/** How much of a video somebody knows, on its picture in a list. */

/** By `youtube:<id>` or `media:<connection>:<item>`. `soon` are the ones worth having ready before anybody opens them. */
export function useShares(videos: string[], soon: string[] = []): Map<string, number> {
  const [shares, setShares] = useState<Map<string, number>>(() => new Map());
  const asked = JSON.stringify({ videos, soon });
  useEffect(() => {
    if (asked === '{"videos":[],"soon":[]}') return;
    let gone = false;
    api<{ shares: Record<string, number> }>("shares", { body: JSON.parse(asked) as object }).then((r) => { if (!gone) setShares(new Map(Object.entries(r.shares))); }, () => {});
    return () => { gone = true; };
  }, [asked]);
  return shares;
}

export const Share = ({ of }: { of: number | undefined }) => (of === undefined ? null : <span className="picture-share">{of}% known</span>);
