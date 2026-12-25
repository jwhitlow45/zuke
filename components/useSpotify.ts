"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Now } from "@/lib/songs";
import { api } from "./api";

/** How often Spotify is asked, in milliseconds. In between, the clock here runs on by itself. */
const PLAYING = 5000, IDLE = 5000, IDLE_MOST = 30_000, FAILED_MOST = 60_000;
/** After the end of a song, for the next one to have begun. */
const NEXT_SONG = 700;
/** Spotify is never exact to the moment. A line that lights up, goes out, and lights up again is worse than one a blink too early. */
const CLOSE_ENOUGH = 0.4;
/** For this long after a jump, Spotify can still say where it was before. */
const LANDING = 1500;

/** These need somebody to do something first, so asking again by itself is no use. */
const FOR_GOOD = ["no-spotify", "sign-in", "refused"];

/** What Spotify plays and how far it is, for as long as `open` and somebody can see it. Null until the first answer. */
export function useSpotify(open: boolean) {
  const [now, setNow] = useState<Now | null>(null);
  const [trouble, setTrouble] = useState<Now["trouble"]>();
  const clock = useRef({ song: "", position: 0, at: 0, running: false });
  const landing = useRef(0);
  const again = useRef<(after: number) => void>(() => {});

  /** In seconds. */
  const time = useCallback(() => { const { position, at, running } = clock.current; return position + (running ? (Date.now() - at) / 1000 : 0); }, []);

  useEffect(() => {
    if (!open) return;
    let gone = false, asking = false, failures = 0, idle = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = (after: number) => { clearTimeout(timer); timer = setTimeout(ask, after); };
    const ask = async () => {
      if (asking || document.visibilityState === "hidden") return;
      clearTimeout(timer);
      asking = true;
      const asked = Date.now();
      const said = await api<Now>("song/now").catch((): Now => ({ song: null, playing: false, position: 0, jumps: false, trouble: "silent" }));
      asking = false;
      if (gone) return;
      if (said.trouble) {
        failures++;
        // Once is nothing to worry anybody with, since the lines go on without an answer.
        if (FOR_GOOD.includes(said.trouble) || failures > 1) setTrouble(said.trouble);
        if (!FOR_GOOD.includes(said.trouble)) later(Math.min(FAILED_MOST, PLAYING * 2 ** failures));
        return;
      }
      failures = 0;
      setTrouble(undefined);
      if (asked < landing.current) return later(LANDING);
      const song = said.song?.id ?? "", { running } = clock.current;
      const same = song === clock.current.song && running === said.playing && Math.abs(said.position - time()) < CLOSE_ENOUGH;
      if (!same) clock.current = { song, position: said.position, at: Date.now(), running: said.playing };
      setNow(said);
      idle = said.playing ? 0 : idle + 1;
      const left = said.song && said.playing ? (said.song.seconds - said.position) * 1000 + NEXT_SONG : Infinity;
      later(said.playing ? Math.max(1000, Math.min(PLAYING, left)) : Math.min(IDLE_MOST, IDLE * (1 + idle / 6)));
    };
    again.current = later;
    // The phone was in Spotify, where anything may have happened.
    const seen = () => { if (document.visibilityState === "visible") { idle = 0; void ask(); } };
    void ask();
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("online", seen);
    return () => { gone = true; clearTimeout(timer); again.current = () => {}; document.removeEventListener("visibilitychange", seen); window.removeEventListener("online", seen); };
  }, [open, time]);

  /** Goes to a moment of the song that plays. */
  const jump = useCallback(async (to: number) => {
    clock.current = { ...clock.current, position: to, at: Date.now() };
    landing.current = Date.now() + LANDING;
    try {
      await api("song/jump", { body: { to } });
    } finally {
      landing.current = Date.now() + LANDING / 2;
      again.current(LANDING);
    }
  }, []);

  return { now, trouble, time, jump };
}
