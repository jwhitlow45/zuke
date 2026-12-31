"use client";

import { useCallback, useEffect, useState } from "react";
import type { ListVideo } from "@/lib/blocks";
import type { OpenPlaylist, Part } from "@/lib/playlists";
import { api } from "./api";
import { useKeptSwitch } from "./kept";
import { isWanted } from "./Stage";

/** What is in a playlist. `kept` is how it was when it was last seen, to show until its platforms have answered. */
export function usePlaylist(id: string | null, kept: OpenPlaylist | null = null) {
  // Its date is for when YouTube does not answer.
  const [found, setFound] = useState<OpenPlaylist | null>(kept && { ...kept, since: null });
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!id) return;
    let gone = false;
    api<OpenPlaylist>(`playlists/${id}`).then((r) => { if (!gone) setFound(r); }, (err: Error) => { if (!gone) setError(err.message); });
    return () => { gone = true; };
  }, [id, asked]);
  const again = useCallback(() => setAsked((n) => n + 1), []);
  return { found, error, setFound, again };
}

/** All of its videos in a row. `again` is one that was in there before, by itself or in another playlist, and is passed over. */
export type Placed = ListVideo & { again: boolean };
export function videosOf(parts: Part[]): Placed[] {
  const seen = new Set<string>();
  return parts.flatMap((p) => p.videos ?? [p]).map((v) => { const again = seen.has(v.item); seen.add(v.item); return { ...v, again }; });
}

let chosen: { item: string; at?: number; plays: boolean } | null = null;
/** For a link to a video of a playlist. One that has played already is only gone back to when somebody asked for it. It plays when the one before it did. `at` is its place among all of them. */
export const choose = (item: string, at?: number) => { chosen = { item, at, plays: isWanted() }; };
export const choiceOf = (item: string) => (chosen?.item === item ? chosen : null);
export const forgetChoice = () => { chosen = null; };

/** Whether the next video starts by itself. For each device, like the other switches of a player. */
export const useAutoplay = () => useKeptSwitch("zuke-autoplay", true);

/** Few people sit through the credits. */
export const WATCHED = 0.8;

/** How much of a video was watched, up to 1. */
export const shareOf = (v: ListVideo, watched: OpenPlaylist["watched"]) => { const seconds = watched[v.item]?.seconds ?? 0; return v.seconds ? Math.min(1, seconds / v.seconds) : seconds ? 1 : 0; };

/** The one to go on with: what was watched last when it is not over, and otherwise the one after it. */
export function upNext(videos: ListVideo[], watched: OpenPlaylist["watched"]): ListVideo | undefined {
  const last = videos.reduce((best, v, i) => ((watched[v.item]?.at ?? 0) > (watched[videos[best]?.item ?? ""]?.at ?? 0) ? i : best), -1);
  return last < 0 ? undefined : shareOf(videos[last]!, watched) < WATCHED ? videos[last] : videos[last + 1];
}
