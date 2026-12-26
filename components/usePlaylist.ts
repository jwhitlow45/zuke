"use client";

import { useEffect, useState } from "react";
import type { OpenPlaylist } from "@/lib/saved";
import { api } from "./api";

/** What is in a playlist from YouTube. `kept` is how it was when it was last seen, to show until YouTube has answered. */
export function usePlaylist(id: string | null, kept: OpenPlaylist | null = null): { found: OpenPlaylist | null; error: string | null } {
  // Its date is for when YouTube does not answer.
  const [found, setFound] = useState<OpenPlaylist | null>(kept && { ...kept, since: null });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    let gone = false;
    api<OpenPlaylist>(`youtube/playlist/${id}`).then((r) => { if (!gone) setFound(r); }, (err: Error) => { if (!gone) setError(err.message); });
    return () => { gone = true; };
  }, [id]);
  return { found, error };
}

let chosen: string | null = null;
/** For a link to a video of a playlist. One that has played already is only gone back to when somebody asked for it. */
export const choose = (video: string) => { chosen = video; };
export const isChosen = (video: string) => chosen === video;
export const forgetChoice = () => { chosen = null; };
