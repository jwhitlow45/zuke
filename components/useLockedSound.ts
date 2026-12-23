"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { inSystemWindow } from "./systemWindow";

/** iPhones and iPads. Everywhere else a video is left alone, or cannot be helped this way. */
const isPhone = () => /apple/i.test(navigator.vendor) && navigator.maxTouchPoints > 1;
/** iOS stops the video and says the page is hidden within moments of each other, in no fixed order. */
const TOGETHER_MS = 1500;

type Options = {
  /** The address of the stream from this second on, or null while there is none. */
  source: (from: number) => string | null;
  setPlaying: (playing: boolean) => void;
  /** Starts the video itself again. */
  resume: () => void;
};

/**
 * Keeps the sound going while an iPhone is locked or shows another app. iOS
 * stops every video then, but lets an audio player go on, so one takes over at
 * the same second of the same stream. The video takes over again on return. In a
 * window of its own the video goes on by itself, and a second sound would double it.
 */
export function useLockedSound(video: RefObject<HTMLVideoElement | null>, options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const audio = useRef<HTMLAudioElement | null>(null);
  /** Where the sound is while it plays alone, and null for the rest of the time. */
  const alone = useRef<{ at: number } | null>(null);
  /** Somebody pressed pause, so it was not iOS that stopped the video. */
  const meant = useRef(false);

  const sound = useMemo(() => {
    const player = () => {
      if (audio.current) return audio.current;
      const el = new Audio();
      const says = (playing: boolean) => () => { if (alone.current) latest.current.setPlaying(playing); };
      el.addEventListener("playing", says(true));
      for (const event of ["pause", "waiting", "ended", "error"]) el.addEventListener(event, says(false));
      // The stream names the second to start at, but Safari starts at the beginning of the piece that has it.
      el.addEventListener("loadedmetadata", () => { if (alone.current && Math.abs(el.currentTime - alone.current.at) > 0.3) el.currentTime = alone.current.at; });
      el.addEventListener("timeupdate", () => { if (alone.current && el.readyState) alone.current.at = el.currentTime; });
      return (audio.current = el);
    };
    const begin = () => {
      const from = video.current;
      const source = from && !from.muted && !from.ended && !inSystemWindow(from) ? latest.current.source(from.currentTime) : null;
      if (!from || !source) return;
      // Told to stop as well, or iOS starts it by itself on return, even after a pause on the lock screen.
      from.pause();
      alone.current = { at: from.currentTime };
      const el = player();
      el.src = source;
      el.defaultPlaybackRate = el.playbackRate = from.playbackRate;
      void el.play().catch(() => latest.current.setPlaying(false));
    };
    return {
      /** Whether it plays instead of the video, or should because nobody can see that one. */
      takes: () => alone.current !== null || (isPhone() && document.visibilityState === "hidden" && !(video.current && inSystemWindow(video.current))),
      /** Null until the sound itself has a place to tell, so a jump is not measured from zero. */
      time: () => alone.current?.at ?? null,
      element: () => (alone.current ? audio.current : null),
      begin,
      play: () => { meant.current = false; if (alone.current) void audio.current!.play().catch(() => {}); else begin(); },
      pause: () => { meant.current = true; if (alone.current) audio.current!.pause(); },
      seek: (to: number) => { if (!alone.current) return; alone.current.at = to; audio.current!.currentTime = to; },
      /** Called in a tap, the only time iOS allows a player that has not been heard yet to be started later without one. */
      unlock: () => { meant.current = false; if (!alone.current && isPhone()) player().load(); },
      end: () => {
        const was = alone.current, el = audio.current;
        if (!was || !el) return null;
        const playing = !el.paused && !el.ended;
        alone.current = null;
        el.pause();
        el.removeAttribute("src");
        el.load();
        return { at: was.at, playing };
      },
    };
  }, [video]);

  useEffect(() => {
    const el = video.current;
    if (!el || !isPhone()) return;
    let stopped = 0;
    const hidden = () => document.visibilityState === "hidden";
    const pause = () => {
      if (meant.current || el.ended) return;
      stopped = Date.now();
      if (hidden() && !alone.current) sound.begin();
    };
    const change = () => {
      if (hidden()) { if (!alone.current && !meant.current && el.paused && Date.now() - stopped < TOGETHER_MS) sound.begin(); return; }
      const was = sound.end();
      if (!was) return;
      el.currentTime = was.at;
      if (was.playing) latest.current.resume();
      else latest.current.setPlaying(false);
    };
    el.addEventListener("pause", pause);
    document.addEventListener("visibilitychange", change);
    return () => { el.removeEventListener("pause", pause); document.removeEventListener("visibilitychange", change); sound.end(); };
  }, [video, sound]);
  return sound;
}

/** Fills in the lock screen and the media keys: what is playing, and buttons that do what the page's own do. */
export function useNowPlaying(open: boolean, { title, artist, picture }: { title: string; artist: string; picture: string }, act: { play: () => void; pause: () => void; to: (seconds: number) => void; time: () => number | null }) {
  const latest = useRef(act);
  latest.current = act;
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !open) return;
    session.metadata = new MediaMetadata({ title, artist, artwork: [{ src: picture }] });
    const by = (seconds: number) => { const now = latest.current.time(); if (now !== null) latest.current.to(Math.max(0, now + seconds)); };
    const actions: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => latest.current.play()], ["pause", () => latest.current.pause()],
      ["seekbackward", (d) => by(-(d.seekOffset || 10))], ["seekforward", (d) => by(d.seekOffset || 10)], ["seekto", (d) => { if (d.seekTime !== undefined) latest.current.to(d.seekTime); }],
    ];
    const set = (name: MediaSessionAction, handler: MediaSessionActionHandler | null) => { try { session.setActionHandler(name, handler); } catch { /* A browser that does not know this one. */ } };
    for (const [name, handler] of actions) set(name, handler);
    return () => { for (const [name] of actions) set(name, null); session.metadata = null; };
  }, [open, title, artist, picture]);
}
