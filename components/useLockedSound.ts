"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { inSystemWindow } from "./systemWindow";

/** Safari, and every browser on an iPhone. */
export const isApple = () => /apple/i.test(navigator.vendor);
/** iPhones and iPads. Everywhere else a video is left alone, or cannot be helped this way. */
export const isPhone = () => isApple() && navigator.maxTouchPoints > 1;
/** iOS stops the video and says the page is hidden within moments of each other, in no fixed order. */
const TOGETHER_MS = 1500;
/** Shorter where nobody says whether it was a tap that stopped the video, because the phone may be locked right after one. */
const TOGETHER_FRAMED_MS = 600;

/** iOS can refuse a sound in the middle of leaving, and gives a page without one about ten seconds. So it is asked again until the sound has started. */
const ASK_AGAIN_MS = 1_500, ASK_AT_MOST = 5;

/** What plays while the phone is open, and stops when it locks. */
export type Screen = {
  /** Whether the sound can go on without it. */
  leaves: () => boolean;
  /** Whether it has a sound to go on with, so it is neither muted nor over. */
  heard: () => boolean;
  time: () => number;
  rate: () => number;
  over: () => boolean;
  stopped: () => boolean;
  /** Makes room for the sound. */
  stop: () => void;
  /** Takes over from the sound at this second. */
  go: (to: number) => void;
  /** Calls back whenever it stops, whoever stopped it. */
  onStop: (then: () => void) => () => void;
  /** A player in a frame of its own. It may not get to say that iOS stopped it, and does not say when somebody else did. */
  framed?: boolean;
};

/** In a window of its own a video goes on by itself, and a second sound would double it. */
export const screenOf = (video: RefObject<HTMLVideoElement | null>): Screen => ({
  leaves: () => !(video.current && inSystemWindow(video.current)),
  heard: () => Boolean(video.current && !video.current.muted && !video.current.ended),
  time: () => video.current?.currentTime ?? 0,
  rate: () => video.current?.playbackRate ?? 1,
  over: () => video.current?.ended ?? true,
  stopped: () => video.current?.paused ?? true,
  stop: () => {
    if (!video.current) return;
    video.current.pause();
    // The lock screen prefers a video to a sound, even a stopped one, and would say that nothing plays. It passes over muted ones.
    video.current.muted = true;
  },
  go: (to) => {
    if (!video.current) return;
    video.current.muted = false;
    video.current.currentTime = to;
  },
  onStop: (then) => {
    const el = video.current;
    el?.addEventListener("pause", then);
    return () => el?.removeEventListener("pause", then);
  },
});

/**
 * The one player for all sound without a picture. iOS lets it start without a
 * tap only after it was loaded in one, so it is kept once that has happened.
 */
let speaker: HTMLAudioElement | null = null;
/** The same for videos from somebody's own servers, for a playlist to go on to one by itself. */
let picture: HTMLVideoElement | null = null;
/** An element for such a video. Only one of them plays in a playlist at a time. */
export const elementFor = (inPlaylist: boolean) => (inPlaylist && isApple() ? (picture ??= document.createElement("video")) : document.createElement("video"));
/** The sound went on to the next video of a playlist, which has a player of its own that has yet to take it over. */
let handedOver: { at: number } | null = null;

/** YouTube's player keeps the taps on it to itself, so any earlier tap in Zuke has to do, such as the one that opened the video. */
export function unlockOnFirstTap() {
  if (!isApple()) return;
  document.addEventListener("click", () => {
    if (!speaker && isPhone()) (speaker = new Audio()).load();
    if (!picture) (picture = document.createElement("video")).load();
  }, { capture: true, once: true });
}

/** What comes after a sound: its address, and whether it has a player of its own. It starts at its beginning. */
export type NextSound = { source: string; leaves: boolean };

type Options = {
  /** The address of the stream from this second on, or null while there is none. */
  source: (from: number) => string | null;
  setPlaying: (playing: boolean) => void;
  /** Starts the video itself again. */
  resume: () => void;
  /** At the end of the sound: goes on to what comes after it. Null when nothing does. */
  next?: () => NextSound | null;
  /** Back on the page after the sound had ended with nothing to go on to. */
  ended?: () => void;
  /** Hears each thing that happens to the sound, in a few words. */
  note?: (what: string) => void;
};

/**
 * Keeps the sound going while an iPhone is locked or shows another app. iOS
 * stops every video then, but lets an audio player go on, so one takes over at
 * the same second of the same stream. The video takes over again on return.
 */
export function useLockedSound(screen: Screen, options: Options) {
  const latest = useRef(options);
  latest.current = options;
  /** Set once this page has the speaker, and ends what it hears from it. */
  const listening = useRef<AbortController | null>(null);
  /** Where the sound is while it plays alone, and null for the rest of the time. */
  const alone = useRef<{ at: number } | null>(null);
  /** Somebody pressed pause, so it was not iOS that stopped the video. */
  const meant = useRef(false);

  const sound = useMemo(() => {
    const note = (what: string) => latest.current.note?.(what);
    const player = () => {
      const el = (speaker ??= new Audio());
      if (listening.current) return el;
      const { signal } = (listening.current = new AbortController());
      const says = (playing: boolean) => () => { if (alone.current) latest.current.setPlaying(playing); };
      el.addEventListener("playing", says(true), { signal });
      el.addEventListener("playing", () => { heard = el.src; }, { signal });
      for (const event of ["pause", "waiting", "error"]) el.addEventListener(event, says(false), { signal });
      for (const event of ["loadedmetadata", "playing", "pause", "waiting", "stalled", "error"]) el.addEventListener(event, () => { if (alone.current) note(`sound ${event}`); }, { signal });
      el.addEventListener("ended", () => {
        if (!alone.current) return;
        const next = latest.current.next?.();
        if (!next) return latest.current.setPlaying(false);
        // In this event, the last moment at which a locked iPhone lets another sound start.
        alone.current = next.leaves ? null : { at: 0 };
        handedOver = next.leaves ? { at: 0 } : null;
        el.src = next.source;
        start(el);
      }, { signal });
      // The stream names the second to start at, but Safari starts at the beginning of the piece that has it.
      el.addEventListener("loadedmetadata", () => { if (alone.current && Math.abs(el.currentTime - alone.current.at) > 0.3) el.currentTime = alone.current.at; }, { signal });
      el.addEventListener("timeupdate", () => { if (alone.current && el.readyState) alone.current.at = el.currentTime; }, { signal });
      return el;
    };
    /** The address whose sound has been heard. `paused` is no help: it turns false when the sound is asked for. */
    let heard = "";
    const start = (el: HTMLAudioElement, times = 1) => {
      const { src } = el;
      if (times === 1) heard = "";
      void el.play().catch((err: Error) => note(`sound refused: ${err.name}`));
      setTimeout(() => {
        if (el.src !== src || heard === src || meant.current) return;
        if (times < ASK_AT_MOST) start(el, times + 1);
        else latest.current.setPlaying(false);
      }, ASK_AGAIN_MS);
    };
    const begin = () => {
      const audible = screen.heard();
      const source = audible && screen.leaves() ? latest.current.source(screen.time()) : null;
      note(source ? "sound asked for" : `no sound: ${audible ? "not ready" : "muted or over"}`);
      if (!source) return;
      alone.current = { at: screen.time() };
      // Told to stop as well, or iOS starts it by itself on return, even after a pause on the lock screen.
      screen.stop();
      const el = player();
      el.src = source;
      el.defaultPlaybackRate = el.playbackRate = screen.rate();
      start(el);
    };
    return {
      /** Whether it plays instead of the video, or should because nobody can see that one. */
      takes: () => alone.current !== null || (isPhone() && document.visibilityState === "hidden" && screen.leaves()),
      /** Null until the sound itself has a place to tell, so a jump is not measured from zero. */
      time: () => alone.current?.at ?? null,
      element: () => (alone.current ? speaker : null),
      begin,
      /** Takes over what the player before this one started. */
      adopt: () => {
        if (!handedOver) return;
        const el = player();
        alone.current = handedOver;
        handedOver = null;
        latest.current.setPlaying(!el.paused);
      },
      /** Playing again, by its own button. */
      started: () => { meant.current = false; },
      play: () => { meant.current = false; if (alone.current) void speaker!.play().catch(() => {}); else begin(); },
      pause: () => { meant.current = true; if (alone.current) speaker!.pause(); },
      seek: (to: number) => { if (!alone.current) return; alone.current.at = to; speaker!.currentTime = to; },
      /** Called in a tap, the only time iOS allows a player that has not been heard yet to be started later without one. */
      unlock: () => { meant.current = false; if (!alone.current && isPhone()) player().load(); },
      end: () => {
        const was = alone.current, el = speaker;
        if (!was || !el) return null;
        const playing = !el.paused && !el.ended, over = el.ended;
        alone.current = null;
        el.pause();
        el.removeAttribute("src");
        el.load();
        return { at: was.at, playing, over };
      },
    };
  }, [screen]);

  useEffect(() => {
    if (!isPhone()) return;
    let stopped = 0;
    const hidden = () => document.visibilityState === "hidden";
    const pause = () => {
      if (meant.current || screen.over()) return;
      stopped = Date.now();
      if (hidden() && !alone.current) sound.begin();
    };
    const change = () => {
      if (hidden()) {
        const cut = screen.stopped() ? Date.now() - stopped < (screen.framed ? TOGETHER_FRAMED_MS : TOGETHER_MS) : screen.framed;
        if (!alone.current && !meant.current && cut) sound.begin();
        else if (!alone.current) latest.current.note?.(meant.current ? "silent: paused by hand" : `silent: stopped ${Date.now() - stopped} ms before`);
        return;
      }
      const was = sound.end();
      if (!was) return;
      if (was.over && latest.current.ended) return latest.current.ended();
      screen.go(was.at);
      if (was.playing) latest.current.resume();
      else latest.current.setPlaying(false);
    };
    const deaf = screen.onStop(pause);
    document.addEventListener("visibilitychange", change);
    return () => { deaf(); document.removeEventListener("visibilitychange", change); sound.end(); listening.current?.abort(); listening.current = null; };
  }, [screen, sound]);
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
