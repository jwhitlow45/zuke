"use client";

import type Hls from "hls.js/light";
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { setSpeed } from "./playerKeys";
import { endAtLastPiece } from "./streamEnd";
import { inSystemWindow, toggleSystemWindow } from "./systemWindow";

/** Safari, and every browser on an iPhone. */
export const isApple = () => /apple/i.test(navigator.vendor);
const isAndroid = () => /android/i.test(navigator.userAgent);
/** Phones and tablets. They stop a video that nobody can see, which a computer leaves alone. */
export const isPhone = () => isAndroid() || (isApple() && navigator.maxTouchPoints > 1);
/** Where a player only starts by itself once it was started or loaded in a tap. */
const needsTap = () => isApple() || isAndroid();
/** iOS stops the video and says the page is hidden within moments of each other, in no fixed order. */
const TOGETHER_MS = 1500;
/** Shorter where nobody says whether it was a tap that stopped the video, because the phone may be locked right after one. */
const TOGETHER_FRAMED_MS = 850;

/** Long enough for iOS to notice, and for the sound to have come out of the phone. */
const LISTEN_MS = 400;

/** After this the video that stopped the silence plays, and leaves it alone. */
const AGAIN_MS = 300;

/** What a video may take to start again after a return. */
const STARTING_MS = 5_000;

/** iOS can refuse a sound in the middle of leaving, and gives a page without one about ten seconds. So it is asked again until the sound has started. */
const ASK_AGAIN_MS = 1_500, ASK_AT_MOST = 5;

/** A sound that breaks off while somebody only listens is asked for again, three times as long after each time, which makes a minute in all. A minute of sound starts the count anew. */
const BREAKS_AT_MOST = 4, BREAKS_MS = 60_000;

/** Chrome on Android starts a video again that it stopped itself, within this long of a return. */
const CHROME_STARTS_MS = 1_500;

/** A page out of sight may get to run only once a minute. */
const FEED_AHEAD_S = 90;

/** Before the end of a sound. iOS can take a second to say how far it is. */
const ENDING_S = 3;

/** A pause on the lock screen goes on in silence for this long, since iOS ends a page without a sound after ten seconds, and with it the button to play. As long as a server keeps the stream of a paused video. */
const HELD_MS = 10 * 60_000;

/** What plays while the phone is open, and stops when it locks. */
export type Screen = {
  /** Whether the sound can go on without it. */
  leaves: () => boolean;
  /** Whether it has a sound to go on with, so it is neither muted nor over. */
  heard: () => boolean;
  time: () => number;
  rate: () => number;
  speed: (to: number) => void;
  over: () => boolean;
  stopped: () => boolean;
  /** Makes room for the sound. */
  stop: () => void;
  /**
   * Whether the lock screen is about this one, which has stopped, or about the
   * sound. It prefers a video to a sound, even a stopped one, and would say
   * that nothing plays. It passes over muted ones.
   */
  front: (on: boolean) => void;
  /** Takes over from the sound at this second. */
  go: (to: number) => void;
  /** Calls back whenever it stops, whoever stopped it. */
  onStop: (then: () => void) => () => void;
  /** A player in a frame of its own. It may not get to say that iOS stopped it, and does not say when somebody else did. */
  framed?: boolean;
};

const hidden = () => document.visibilityState === "hidden";

/** In a window of its own a video goes on by itself, and a second sound would double it. */
export const screenOf = (video: RefObject<HTMLVideoElement | null>): Screen => ({
  leaves: () => !(video.current && inSystemWindow(video.current)),
  heard: () => Boolean(video.current && !video.current.muted && !video.current.ended),
  time: () => video.current?.currentTime ?? 0,
  rate: () => video.current?.playbackRate ?? 1,
  speed: (to) => { if (video.current) setSpeed(video.current, to); },
  over: () => video.current?.ended ?? true,
  stopped: () => video.current?.paused ?? true,
  stop: () => {
    if (!video.current) return;
    video.current.pause();
    if (inSystemWindow(video.current)) toggleSystemWindow(video.current);
  },
  front: (on) => { if (video.current) video.current.muted = !on; },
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
/**
 * Plays nothing, until there is something to hear. iOS puts a hidden page
 * without sound to sleep within seconds. From iOS 27.3 on, Safari also lets a
 * hidden page start a sound only if another one of the same page is playing,
 * and a video in a frame does not count. So it already plays next to that.
 */
let silence: HTMLAudioElement | null = null;
let hushed = false, nothing = "";
/** Ends the silence after a pause. */
let holding: ReturnType<typeof setTimeout> | undefined;
/** Tells the lock screen what is playing and where. */
let tell = () => {};
/** The address the speaker was given. Its own one does not tell, once hls.js feeds it. Null once there turned out to be none. */
let given: string | null = "";
/** The address whose sound has been heard. `paused` is no help: it turns false when the sound is asked for. */
let heard: string | null = "";
let feeder: Hls | null = null;
const getFeeder = () => import("hls.js/light").then((m) => m.default);
/**
 * Puts a stream on the speaker. Safari reads one by itself, and starts it only
 * if it is asked to right away. Not every browser on Android does, and hls.js
 * works in all of them.
 */
function give(el: HTMLAudioElement, source: string, from: number, then: () => void) {
  take();
  given = source;
  el.muted = false;
  if (isApple()) { el.src = source; return then(); }
  void getFeeder().then((Feeder) => {
    if (given !== source) return;
    feeder = new Feeder({ startPosition: from, maxBufferLength: FEED_AHEAD_S });
    const over = endAtLastPiece(Feeder, feeder, el);
    feeder.on(Feeder.Events.ERROR, (_, { fatal }) => { if (fatal && !over()) el.dispatchEvent(new Event("error")); });
    feeder.loadSource(source);
    feeder.attachMedia(el);
    then();
  }, () => el.dispatchEvent(new Event("error")));
}
function take() {
  feeder?.destroy();
  feeder = null;
  given = "";
}
function silent() {
  if (silence) return silence;
  const el = (silence = new Audio());
  // On an iPhone it would stand still at its end, even with `loop`.
  el.addEventListener("timeupdate", () => { if (el.duration - el.currentTime < ENDING_S) el.currentTime = 0; });
  // The lock screen shows the place in the silence after a jump, until it is told again.
  el.addEventListener("seeked", () => tell());
  // iOS stops it whenever a video starts.
  el.addEventListener("pause", () => setTimeout(() => { if (hushed && el.paused && !hidden()) void el.play().catch(() => {}); }, AGAIN_MS));
  return el;
}
function hush(on: boolean, note?: (what: string) => void) {
  if (!on) clearTimeout(holding);
  if (on === hushed && !(on && silence?.paused)) return;
  hushed = on;
  const el = silent();
  if (on) {
    el.muted = false;
    el.src = nothing ||= URL.createObjectURL(quiet(10));
    void el.play().then(() => note?.("silence"), (err: Error) => {
      // Stopped before it had begun, and `silent` starts it again.
      if (err.name === "AbortError") return;
      hushed = false;
      note?.(`silence refused: ${err.name}`);
    });
    return;
  }
  el.pause();
  // The lock screen would be about it, stopped at zero, instead of about the sound. Without a source it still is on iOS 27.2.
  el.muted = true;
  el.removeAttribute("src");
  el.load();
}

/** A sound file without a sound. A very short one would not count as playing something to iOS. */
export function quiet(seconds: number): Blob {
  const rate = 8_000, length = rate * seconds, bytes = new Uint8Array(44 + length).fill(128, 44), view = new DataView(bytes.buffer);
  for (const [at, text] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) bytes.set(new TextEncoder().encode(text), at);
  for (const [at, value] of [[4, 36 + length], [16, 16], [24, rate], [28, rate], [40, length]] as const) view.setUint32(at, value, true);
  for (const [at, value] of [[20, 1], [22, 1], [32, 1], [34, 8]] as const) view.setUint16(at, value, true);
  return new Blob([bytes], { type: "audio/wav" });
}

/** An element for such a video. Only one of them plays in a playlist at a time. */
export const elementFor = (inPlaylist: boolean) => (inPlaylist && needsTap() ? (picture ??= document.createElement("video")) : document.createElement("video"));
/** The sound went on to the next video of a playlist, which has a player of its own that has yet to take it over. */
let handedOver: { rests: boolean } | null = null;

/** YouTube's player keeps the taps on it to itself, so any earlier tap in Zuke has to do, such as the one that opened the video. */
export function unlockOnFirstTap() {
  if (!needsTap()) return;
  document.addEventListener("click", () => {
    if (!picture) (picture = document.createElement("video")).load();
    if (!silence && isPhone()) silent().load();
    // Last, because the lock screen is about the one that was touched last.
    if (!speaker && isPhone()) (speaker = new Audio()).load();
  }, { capture: true, once: true });
}

/** What comes after a sound: the video it is of, its address, or null where there is none to be had, and whether it has a player of its own. It starts at its beginning. */
export type NextSound = { of: string; source: string | null; leaves: boolean };
/** Asks for the sound of another video. `paused` says whether somebody has pressed pause since. */
type SkipTo = (paused: () => boolean) => Promise<NextSound | null>;

/** A sound that plays alone: where it is, and of which video. `breaks` is how often it broke off, and `since` when it was heard again after the last time. */
type Alone = { at: number; of: string; breaks: number; since: number | null };
const aloneAt = (at: number, of: string): Alone => ({ at, of, breaks: 0, since: null });

type Options = {
  /** The video on the page. */
  of: string;
  /** Whether somebody chose to only listen, so that the sound also plays alone while the page is open. */
  listens: boolean;
  /** Where that starts. Asked of the page, because the video itself may not have loaded. */
  place: () => number;
  /** The address of the stream from this second on, or null while there is none. */
  source: (from: number) => string | null;
  /** Whether there is going to be one, once that is known. */
  coming?: () => Promise<boolean>;
  setPlaying: (playing: boolean) => void;
  /** Starts the video itself again. */
  resume: () => void;
  /** At the end of the sound: goes on to what comes after it. Null when nothing does. */
  next?: () => NextSound | null;
  /** Back on the page after the sound had ended without going on, or there all the time. Says whether the page goes on. */
  ended: () => boolean;
  /** The sound broke off while somebody only listens. */
  lost?: () => void;
  /** Somebody only wants to listen, and there is nothing to hear. */
  none?: () => void;
  /** Hears each thing that happens to the sound, in a few words. */
  note?: (what: string) => void;
};

/**
 * Keeps the sound going while a phone is locked or shows another app. iOS and
 * Chrome on Android stop every video then, but let an audio player go on, so
 * one takes over at the same second of the same stream. The video takes over
 * again on return, unless somebody chose to only listen.
 */
export function useLockedSound(screen: Screen, options: Options) {
  const latest = useRef(options);
  latest.current = options;
  /** Set once this page has the speaker, and ends what it hears from it. */
  const hearing = useRef<AbortController | null>(null);
  /** The sound while it plays alone, and null for the rest of the time. */
  const alone = useRef<Alone | null>(null);
  /** Whether somebody only listens. Changed in the tap itself, so not while drawing: one for another reason could still say how it was before. */
  const chosen = useRef(options.listens);
  useLayoutEffect(() => { chosen.current = options.listens; }, [options.listens]);
  /** Somebody pressed pause, so it was not the phone that stopped the video. */
  const meant = useRef(false);
  const backAt = useRef(0);
  /** Where the sound of this one ended, when it went on to one with a player of its own. The video still stands where the phone was locked. */
  const endedAt = useRef<number | null>(null);

  const sound = useMemo(() => {
    const note = (what: string) => latest.current.note?.(what);
    const player = () => {
      const el = (speaker ??= new Audio());
      if (hearing.current) return el;
      const { signal } = (hearing.current = new AbortController());
      const says = (playing: boolean) => () => { if (alone.current) latest.current.setPlaying(playing); };
      el.addEventListener("playing", says(true), { signal });
      el.addEventListener("playing", () => {
        if (alone.current && heard !== given && isApple()) listenAgain();
        heard = given;
        if (alone.current) alone.current.since ??= Date.now();
        hush(false);
      }, { signal });
      // By something else, such as a call.
      el.addEventListener("pause", () => { if (alone.current && !el.ended && !meant.current && !waiting) hush(false); }, { signal });
      for (const event of ["pause", "waiting", "error"]) el.addEventListener(event, says(false), { signal });
      for (const event of ["loadedmetadata", "playing", "pause", "waiting", "stalled", "error"]) el.addEventListener(event, () => { if (alone.current) note(`sound ${event}`); }, { signal });
      el.addEventListener("error", () => {
        if (!alone.current || !chosen.current || !given) return;
        if (latest.current.lost) return latest.current.lost();
        take();
        const it = alone.current, lasted = it.since !== null && Date.now() - it.since > BREAKS_MS;
        it.breaks = lasted ? 1 : it.breaks + 1;
        it.since = null;
        // Without an address, a press on play after a pause looks for one as well.
        if (!meant.current) wait(it.breaks);
        el.pause();
      }, { signal });
      el.addEventListener("ended", () => {
        if (!alone.current) return;
        const next = latest.current.next?.();
        if (next) return goOn(el, next);
        hush(false);
        latest.current.setPlaying(false);
        if (!hidden()) latest.current.ended();
      }, { signal });
      // The stream names the second to start at, but Safari starts at the beginning of the piece that has it.
      el.addEventListener("loadedmetadata", () => { if (alone.current && Math.abs(el.currentTime - alone.current.at) > 0.3) el.currentTime = alone.current.at; }, { signal });
      el.addEventListener("timeupdate", () => {
        // Without an address, what it has is still the one before.
        if (!alone.current || !given || !el.readyState) return;
        alone.current.at = el.currentTime;
        // So that there is no gap before what comes next, in which a locked iPhone would not let it start.
        if (!el.paused && el.duration - el.currentTime < ENDING_S) hush(true);
      }, { signal });
      return el;
    };
    const goOn = (el: HTMLAudioElement, { of, source, leaves }: NextSound) => {
      endedAt.current = leaves ? alone.current!.at : null;
      alone.current = leaves ? null : aloneAt(0, of);
      handedOver = leaves ? { rests: meant.current || !source } : null;
      if (source) return give(el, source, 0, () => { if (!meant.current) start(el); });
      take();
      given = null;
      if (!leaves) rest();
    };
    /** Silence for as long as somebody may still want the sound. */
    const hold = () => {
      hush(true, note);
      clearTimeout(holding);
      holding = setTimeout(() => hush(false), HELD_MS);
    };
    /** Stands still until somebody presses play. On a locked iPhone in silence, which Android would take for playing, and which would stop other apps while the page is open. */
    const rest = () => {
      meant.current = true;
      // In this order, because the lock screen is about the one that was touched last.
      if (isApple() && hidden()) hold();
      else hush(false);
      speaker!.pause();
      latest.current.setPlaying(false);
    };
    /** Goes on in silence until there is something to hear, for as long as nobody is back or has pressed pause. Only what was asked for last counts. */
    const until = async <T,>(ask: () => Promise<T | null>, then: (found: T) => void) => {
      const mine = ++asked;
      waiting = true;
      hush(true, note);
      const found = await ask().catch(() => null);
      if (asked !== mine) return;
      note(found ? "sound there" : "no sound to be had");
      if (!found && chosen.current && !hidden() && latest.current.none) return latest.current.none();
      if (!found) given ||= null;
      waiting = false;
      if (found) then(found);
      else rest();
    };
    /** For somebody who only listens and is back: with nothing to hear the picture is, and a sound may have ended meanwhile. Until the page has come to the video that the sound is of, the picture is the one before. */
    const look = () => {
      if (!chosen.current || hidden() || waiting || alone.current?.of !== latest.current.of) return;
      if (given === null) latest.current.none?.();
      else if (given && speaker!.ended) latest.current.ended();
    };
    /** Goes to another video while the phone is locked. */
    const skip = (to: SkipTo) => {
      const el = player();
      clearTimeout(holding);
      meant.current = false;
      void until(() => { el.pause(); return to(() => meant.current); }, (next) => goOn(el, next));
    };
    /**
     * iOS draws its moving waveform from what is heard when it is told that
     * something plays, which was the silence. So it is told that nothing plays,
     * and then again that something does.
     */
    const listenAgain = () => {
      screen.front(true);
      setTimeout(() => { if (alone.current) screen.front(false); }, LISTEN_MS);
    };
    const start = (el: HTMLAudioElement, times = 1) => {
      const source = given;
      if (times === 1) heard = "";
      hush(true, note);
      void el.play().catch((err: Error) => note(`sound refused: ${err.name}`));
      setTimeout(() => {
        if (waiting || given !== source || heard === source || meant.current) return;
        if (times < ASK_AT_MOST) return start(el, times + 1);
        hush(false);
        latest.current.setPlaying(false);
      }, ASK_AGAIN_MS);
    };
    const put = (source: string) => {
      const el = player();
      give(el, source, alone.current!.at, () => {
        setSpeed(el, screen.rate());
        if (!meant.current) start(el);
      });
    };
    const wait = (broke = 0) => {
      const mine = alone.current!;
      void until(async () => {
        if (broke > BREAKS_AT_MOST) return null;
        if (broke) {
          const mine = (retry = asked);
          await new Promise((later) => setTimeout(later, ASK_AGAIN_MS * 3 ** (broke - 1)));
          if (asked !== mine) return null;
        }
        return (await (latest.current.coming?.() ?? true)) ? latest.current.source(mine.at) : null;
      }, put);
    };
    /** `retry` is which of those asked for was for a sound that broke off. */
    let waiting = false, asked = 0, retry = -1;
    /** Whether it is on its way or plays, rather than stopped. */
    const wanted = () => (waiting ? !meant.current : !speaker!.paused && !speaker!.ended);
    const begin = () => {
      // Somebody who chose to only listen wants to hear a video that was muted or is over.
      const audible = chosen.current || screen.heard(), goes = chosen.current || (audible && screen.leaves());
      const at = chosen.current ? latest.current.place() : screen.time(), source = goes ? latest.current.source(at) : null;
      const comes = goes && !source && latest.current.coming !== undefined;
      note(source ? "sound asked for" : comes ? "sound not there yet" : `no sound: ${audible ? "not ready" : "muted or over"}`);
      if (!source && !comes) return;
      alone.current = aloneAt(at, latest.current.of);
      // Told to stop as well, or iOS starts it by itself on return, even after a pause on the lock screen.
      screen.stop();
      if (isApple()) screen.front(false);
      player();
      if (comes) return wait();
      put(source!);
    };
    const end = () => {
      const was = alone.current, el = speaker;
      if (!was || !el) return null;
      const playing = wanted(), over = el.ended && Boolean(given);
      alone.current = null;
      waiting = false;
      asked++;
      clearTimeout(holding);
      // Goes on next to a video in a frame, also while that one is still starting, for whoever leaves again at once.
      hush(playing && isApple() && Boolean(screen.framed));
      el.pause();
      take();
      // Or the lock screen stays with it after a press there, stopped, while the video plays.
      el.muted = true;
      el.removeAttribute("src");
      el.load();
      return { at: was.at, playing, over };
    };
    /** The video takes over again. */
    const giveBack = () => {
      const was = end();
      if (!was) return;
      backAt.current = Date.now();
      hushUnlessPlaying(STARTING_MS);
      if (was.over && latest.current.ended()) return;
      screen.go(was.at);
      if (was.playing) latest.current.resume();
      else latest.current.setPlaying(false);
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hushUnlessPlaying = (after: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (!hidden() && !alone.current && screen.stopped()) hush(false); }, after);
    };
    /** Nothing of it is wanted anymore. */
    const close = () => { end(); clearTimeout(timer); if (!handedOver) hush(false); hearing.current?.abort(); hearing.current = null; };
    /** Follows the video and the phone, for as long as the page has them. Returns what ends that. */
    const attend = () => {
      let stopped = 0;
      const pause = () => {
        if (meant.current) return;
        if (!screen.over()) {
          stopped = Date.now();
          if (hidden() && !alone.current) return begin();
        }
        // Not at once, because iOS can stop the video just before it says that the page is hidden.
        hushUnlessPlaying(TOGETHER_MS);
      };
      const change = () => {
        if (hidden()) {
          const cut = screen.stopped() ? Date.now() - stopped < (screen.framed ? TOGETHER_FRAMED_MS : TOGETHER_MS) : screen.framed;
          if (!alone.current && !meant.current && cut) begin();
          else if (!alone.current) {
            hush(false);
            note(meant.current ? "silent: paused by hand" : `silent: stopped ${Date.now() - stopped} ms before`);
          }
          return;
        }
        endedAt.current = null;
        if (!chosen.current) return giveBack();
        if (!alone.current) return;
        if (!wanted()) hush(false);
        look();
      };
      const deaf = screen.onStop(pause);
      document.addEventListener("visibilitychange", change);
      return () => { deaf(); document.removeEventListener("visibilitychange", change); close(); };
    };
    return {
      attend, begin, end,
      /** Whether it plays instead of the video, or should because nobody can see that one or wants to. */
      takes: () => alone.current !== null || (isPhone() && (chosen.current || (hidden() && screen.leaves()))),
      listens: () => chosen.current,
      /** For somebody who only wants to listen, or to see the video again, which goes on from the same second. */
      listen: (on: boolean) => { chosen.current = on; if (!on) giveBack(); },
      /** Whether it is meant to be playing. Null while the video itself is what plays. */
      wanted: () => (alone.current ? wanted() : null),
      /**
       * Lets go of the sound because its stream is about to end. It goes on from
       * the same second once it is asked to play again.
       */
      leave: () => {
        const was = end();
        if (!was) return;
        screen.go(was.at);
        if (was.playing && isApple() && hidden()) hold();
      },
      /** Null until the sound itself has a place to tell, so a jump is not measured from zero. */
      time: () => alone.current?.at ?? endedAt.current,
      element: () => (alone.current ? speaker : null),
      rate: () => (alone.current && speaker ? speaker.playbackRate : screen.rate()),
      speed: (to: number) => { if (alone.current) setSpeed(speaker!, to); screen.speed(to); },
      /** Takes over what the player before this one started, and ends what is left of another video. */
      adopt: () => {
        endedAt.current = null;
        if (alone.current && alone.current.of !== latest.current.of) end();
        if (handedOver) {
          const el = player();
          const { rests } = handedOver;
          alone.current = aloneAt(0, latest.current.of);
          handedOver = null;
          if (isApple()) screen.front(false);
          // YouTube's player was paused when its turn was over.
          meant.current = rests;
          if (rests) rest(); else latest.current.setPlaying(!el.paused);
        }
        if (given === null) look();
      },
      /** The video says that it plays. False when it should not, and was stopped again. */
      started: () => {
        if (isAndroid() && meant.current && Date.now() - backAt.current < CHROME_STARTS_MS) { screen.stop(); return false; }
        meant.current = false;
        endedAt.current = null;
        if (!isPhone() || !screen.leaves()) return true;
        if (!isApple()) void getFeeder().catch(() => {});
        else if (screen.framed && screen.heard()) hush(true, note);
        return true;
      },
      play: () => { clearTimeout(holding); meant.current = false; if (!alone.current) begin(); else if (waiting) hush(true); else if (!given) wait(); else void speaker!.play().catch(() => {}); },
      pause: () => {
        meant.current = true;
        // A press on play asks for it anew.
        if (waiting && retry === asked) { asked++; waiting = false; }
        if (alone.current) rest();
        else hush(false);
      },
      /** False while the page is open, where the player itself goes to another one. */
      skip: (to: SkipTo) => {
        const goes = alone.current !== null && (hidden() || !chosen.current);
        if (goes) skip(to);
        return goes;
      },
      seek: (to: number) => { if (!alone.current) return; alone.current.at = to; if (!waiting) speaker!.currentTime = to; },
      /** Called in a tap, the only time iOS allows a player that has not been heard yet to be started later without one. */
      unlock: () => {
        meant.current = false;
        if (alone.current || !isPhone()) return;
        if (!silence) silent().load();
        player().load();
      },
    };
  }, [screen]);

  useEffect(() => (isPhone() ? sound.attend() : undefined), [sound]);
  return sound;
}

type Around = { previous?: unknown; next?: unknown; onPrevious: () => void; onNext: () => void; soundTo: (way: "previous" | "next", paused: () => boolean) => Promise<NextSound | null> };
/** The lock screen's buttons for the videos of a playlist around this one. While the phone is locked, only the sound goes there. */
export const stepsWith = (sound: ReturnType<typeof useLockedSound>, around: Around | undefined) => ({
  previous: around?.previous ? () => { if (!sound.skip((paused) => around.soundTo("previous", paused))) around.onPrevious(); } : undefined,
  next: around?.next ? () => { if (!sound.skip((paused) => around.soundTo("next", paused))) around.onNext(); } : undefined,
});

type Act = {
  play: () => void; pause: () => void; to: (seconds: number) => void;
  /** In a playlist, where there is one. */
  previous?: () => void; next?: () => void;
  /** Where it is, or null while nobody knows. */
  clock: () => { position: number; length: number } | null;
  rate: () => number;
};

const TELL_MS = 1_000;

/** What the button for a jump says on an iPhone, which does not tell how far. */
const jump = () => (isApple() ? 15 : 10);

/** Fills in the lock screen and the media keys: what is playing and where, and buttons that do what the page's own do. */
export function useNowPlaying(open: boolean, { title, artist, picture, playing }: { title: string; artist: string; picture: string; playing: boolean }, act: Act) {
  const latest = useRef(act);
  latest.current = act;
  const previous = act.previous !== undefined, next = act.next !== undefined;
  const offer = useRef(() => {});
  /** Left to itself, iOS shows the time and length of the silence before a sound, and takes the end of the silence for a pause. So it is told over and over. */
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !open) return;
    const mine = (tell = () => {
      session.playbackState = playing ? "playing" : "paused";
      const now = latest.current.clock();
      if (now && now.length > 0) session.setPositionState?.({ duration: now.length, position: Math.min(Math.max(0, now.position), now.length), playbackRate: latest.current.rate() || 1 });
    });
    mine();
    const timer = setInterval(mine, TELL_MS);
    return () => { clearInterval(timer); if (tell === mine) tell = () => {}; };
  }, [open, playing]);
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !open) return;
    session.metadata = new MediaMetadata({ title, artist, artwork: [{ src: picture }] });
    const to = (seconds: number) => { latest.current.to(seconds); tell(); };
    const by = (seconds: number) => { const now = latest.current.clock(); if (now) to(Math.max(0, now.position + seconds)); };
    // The iPhone has room for one pair of buttons, and would show those that jump.
    const jumps = !(isApple() && (previous || next));
    const actions: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ["play", () => latest.current.play()], ["pause", () => latest.current.pause()],
      ["seekto", (d) => { if (d.seekTime !== undefined) to(d.seekTime); }],
      ["seekbackward", jumps ? (d) => by(-(d.seekOffset || jump())) : null], ["seekforward", jumps ? (d) => by(d.seekOffset || jump()) : null],
      ["previoustrack", previous ? () => latest.current.previous?.() : null], ["nexttrack", next ? () => latest.current.next?.() : null],
    ];
    const set = (name: MediaSessionAction, handler: MediaSessionActionHandler | null) => { try { session.setActionHandler(name, handler); } catch { /* A browser that does not know this one. */ } };
    offer.current = () => { for (const [name, handler] of actions) set(name, handler); };
    offer.current();
    return () => { offer.current = () => {}; for (const [name] of actions) set(name, null); session.metadata = null; };
  }, [open, title, artist, picture, previous, next]);
  // iOS only hears of the buttons of a page that has a sound by then, and draws its own ones instead.
  useEffect(() => { if (playing) offer.current(); }, [playing]);
  useEffect(() => {
    const session = navigator.mediaSession;
    if (session && open) return () => { session.playbackState = "none"; session.setPositionState?.(); };
  }, [open]);
}
