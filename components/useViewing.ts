"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Counted } from "@/lib/entries";
import { api, beacon, type ApiError } from "./api";
import { isSameViewing, keepPlace, markOpen, placeIn, stillOpen } from "./places";
import type { Controls } from "./Reader";
import { holdPlayer, showInCorner, useTurn, useWhere } from "./Stage";
import { ticking } from "./ticking";

const REPORT_EVERY = 15;
/** Shorter viewings are not logged. The server decides this too. */
export const LOGS_AFTER = 30;
/** One that starts over and is skipped before this keeps the place it was left at. In seconds. */
const STARTED_OVER = 10;
/** How long a server keeps converting a video that waits out of sight. */
export const KEEP_HIDDEN = 10 * 60_000;

// randomUUID needs https, and this often runs on plain http at home.
export const newSession = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** What the log is told about the subtitles of a video. Nothing while the transcript is on its way, and nothing when it could not be fetched: the video may well have one, so Review asks. */
export const subtitlesOn = (transcript: { language: string } | null | undefined, problem: string | null) => (transcript ? transcript.language : transcript === null && !problem ? "none" : undefined);

type Elsewhere = { position: number; at: number };
/** Where a video was left. The more recent of the two places wins, with a minute of slack, because the server hears about the same viewing a little later and a little less exactly. */
function leftAt(id: string, elsewhere?: Elsewhere | null): number {
  const left = placeIn(id);
  return left && !(elsewhere && elsewhere.at > left.at + 60_000) ? left.position : (elsewhere?.position ?? 0);
}

const NOTHING = {
  session: "", started: 0, position: 0, played: 0, at: 0,
  /** The total the server has. */
  saved: 0,
  /** The position it was last told. */
  sent: 0,
};

type Options = {
  id: string;
  /** Where the Library tab returns to. */
  href: string;
  /** Asked for by the link, in seconds. Zero means wherever it was left. */
  startAt: number;
  /** From the beginning, wherever it was left. */
  fromStart?: boolean;
  /** Where another app left it. */
  elsewhere?: Elsewhere | null;
  tracked: boolean;
  /** Which audio plays. Time with another one is another viewing. */
  audio?: string;
  /** The quality picked for it alone, and when. */
  quality?: string; pickedAt?: number;
  /** Null until the video has loaded and is where it should be. */
  clock: () => { position: number; length: number } | null;
  controls: Controls;
  /** Says what is playing, for the log. */
  describe: () => object;
  /** Reports even when nothing was watched, for a server that also keeps the place and the stream. */
  keepsPlace?: boolean;
};

/** Counts the time a video really plays, logs it, and remembers the place. Shared by every player. */
export function useViewing(options: Options) {
  const latest = useRef(options);
  // Not while drawing: a playlist goes on to its next video in here, and the last words about the one before are said after that.
  useLayoutEffect(() => { latest.current = options; });
  const { id, startAt } = options;
  const router = useRouter();
  const where = useWhere();
  const shown = where === "page", out = where === "away";
  const waits = useRef(false);
  waits.current = useTurn() === "waits";
  const viewing = useRef({ ...NOTHING });
  const live = useRef(false);
  const [playing, showPlaying] = useState(false);
  const [seconds] = useState(ticking);
  const [position] = useState(ticking);
  const [untracked, setUntracked] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<"signed-out" | "unsaved" | null>(null);

  /** Whether where it is now takes the place of where it was left. */
  const counts = useRef(true);
  const keep = useCallback(() => {
    if (!counts.current && placeIn(id)) return;
    const { session, started, position, played, at } = viewing.current;
    if (session) keepPlace(id, { href: latest.current.href, audio: latest.current.audio, quality: latest.current.quality, pickedAt: latest.current.pickedAt, session, started, position, played, at });
  }, [id]);

  useEffect(() => {
    const left = placeIn(id);
    const { startAt, fromStart, elsewhere, audio } = latest.current;
    const again = left && isSameViewing(left) && left.audio === audio;
    const at = startAt || (fromStart ? 0 : leftAt(id, elsewhere));
    counts.current = !fromStart;
    viewing.current = { session: again ? left.session : newSession(), started: again ? left.started : Date.now(), position: at, played: again ? left.played : 0, at: Date.now(), saved: 0, sent: at };
    position.set(at);
    seconds.set(Math.floor(viewing.current.played));
    setUntracked(null);
    // Kept from the moment it opens, so leaving before pressing play comes back here too.
    keep();
    markOpen(id);
  }, [id, keep, position, seconds]);

  const failures = useRef(0);
  const quiet = useRef(0);
  const report = useCallback((how: "normal" | "leaving", state: "playing" | "paused" | "stopped") => {
    const { tracked, keepsPlace, clock, describe } = latest.current;
    const v = viewing.current;
    const before = { ...v };
    const total = tracked ? v.played : 0;
    const seconds = total - v.saved < 1 ? 0 : total;
    if (!seconds && !keepsPlace) return;
    const now = clock();
    // A page that stood still says nothing about the place, which may be further along on another device by now.
    const moved = now && counts.current && Math.abs(now.position - v.sent) > 1;
    const body = { ...describe(), session: v.session, started: v.started, seconds, position: moved ? now.position : 0, length: now?.length ?? 0, state };
    if (moved) v.sent = now.position;
    quiet.current = 0;
    if (how === "leaving") return void beacon("watch", body);
    if (seconds) v.saved = total;
    api<Counted>("watch", { body }).then((r) => {
      failures.current = 0;
      setTrouble(null);
      // Only what was sent with a total says anything about how it is counted.
      if (!seconds) return;
      setUntracked(r.renew ? null : (r.reason ?? null));
      if (r.renew && viewing.current.session === v.session) viewing.current = { ...viewing.current, session: newSession(), started: Date.now(), played: Math.max(0, viewing.current.played - total), saved: 0 };
    }, (err: ApiError) => {
      failures.current++;
      v.saved = Math.min(v.saved, before.saved);
      v.sent = before.sent;
      if (tracked && v.played >= 1) setTrouble(err.status === 401 ? "signed-out" : "unsaved");
    });
  }, []);

  const seen = useRef(!out);
  const hiddenAt = useRef(0);
  /** Whether being out of sight is what stopped the video, so coming back starts it again. */
  const interrupted = useRef(false);

  const setPlaying = useCallback((now: boolean) => {
    const v = viewing.current;
    if (now && !seen.current) {
      if (waits.current) return latest.current.controls.pause();
      // Started just before the page was left, and only now ready to be heard on another one.
      if (Date.now() - hiddenAt.current < 10_000) {
        interrupted.current = true;
        latest.current.controls.pause();
        return;
      }
      showInCorner();
    }
    if (now && !live.current) {
      const kept = placeIn(id);
      // A page left open since yesterday is a new viewing once it plays again.
      if (!isSameViewing(v)) viewing.current = { ...v, session: newSession(), started: Date.now(), played: 0, saved: 0 };
      // The same viewing went on in another tab, so this one adds to that.
      else if (kept?.session === v.session && kept.played > v.played) v.played = kept.played;
      viewing.current.at = Date.now();
    }
    live.current = now;
    showPlaying(now);
  }, [id]);

  /** Counts from here as something new, such as before changing the audio. */
  const restart = useCallback(() => {
    report("normal", live.current ? "playing" : "paused");
    viewing.current = { ...viewing.current, session: newSession(), started: Date.now(), played: 0, saved: 0 };
  }, [report]);

  const move = useCallback((to: number) => {
    viewing.current.position = to;
    viewing.current.at = Date.now();
    position.set(to);
  }, [position]);

  useEffect(() => {
    let last = Date.now();
    let from: number | null = null;
    const tick = setInterval(() => {
      const v = viewing.current;
      const now = Date.now();
      const gone = Math.max(0, now - last) / 1000;
      last = now;
      const at = latest.current.clock()?.position ?? null;
      const moved = at !== null && from !== null ? at - from : 0;
      from = at;
      // Only while the picture really moves. Capped by how far it did, so a laptop waking from sleep does not count the night.
      if (live.current && moved !== 0) v.played += Math.min(gone, Math.max(3, moved));
      seconds.set(Math.floor(v.played));
      quiet.current += gone;
      const unsaved = latest.current.tracked ? v.played - v.saved : 0;
      const holds = latest.current.keepsPlace && (seen.current || now - hiddenAt.current < KEEP_HIDDEN);
      const due = quiet.current >= REPORT_EVERY * Math.min(8, 2 ** failures.current);
      // The moment it says "logged", it should be.
      const first = unsaved >= 1 && v.played >= LOGS_AFTER && v.saved < LOGS_AFTER && failures.current === 0;
      if (first || (due && (holds || unsaved >= (live.current ? REPORT_EVERY : 1)))) report("normal", live.current ? "playing" : "paused");
    }, 1000);
    const hide = () => { if (document.visibilityState === "hidden") { keep(); report("leaving", live.current ? "playing" : "paused"); } };
    const online = () => { failures.current = 0; quiet.current = REPORT_EVERY; };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("online", online);
    return () => { clearInterval(tick); document.removeEventListener("visibilitychange", hide); window.removeEventListener("online", online); };
  }, [id, keep, report, seconds]);

  // Before the page takes the video element away, which is the last moment it can say where it was.
  useLayoutEffect(() => () => { keep(); report("leaving", "stopped"); }, [id, keep, report]);

  useEffect(() => {
    let ticks = 0;
    const timer = setInterval(() => {
      const now = latest.current.clock();
      if (!now) return;
      const v = viewing.current;
      // Within the last few seconds it is finished, and starts over next time.
      const at = now.length && now.position > now.length - 5 ? 0 : now.position;
      // A stream opened again lands a little beside where it was, which is not somebody moving it.
      if (live.current || Math.abs(at - v.position) > 1) { v.position = at; v.at = Date.now(); }
      if (now.position >= STARTED_OVER) counts.current = true;
      position.set(now.position);
      if (live.current && ++ticks % 8 === 0) keep();
    }, 250);
    return () => clearInterval(timer);
  }, [id, keep, position]);

  // Of several players in a playlist, the one whose turn it is.
  useLayoutEffect(() => (out ? undefined : holdPlayer(options.controls)), [out, options.controls]);
  useEffect(() => { if (!shown) stillOpen(id); }, [shown, id]);
  useEffect(() => {
    if (out !== seen.current) return;
    seen.current = !out;
    const { controls } = latest.current;
    if (out) {
      hiddenAt.current = Date.now();
      interrupted.current = false;
      controls.pause();
      keep();
      report("leaving", "paused");
    } else if (interrupted.current) {
      interrupted.current = false;
      controls.play();
    }
  }, [out, id, keep, report]);

  // A link to a moment of the video, which may be open already.
  const asked = useRef(startAt);
  useEffect(() => {
    if (shown && startAt && startAt !== asked.current) latest.current.controls.seek(startAt);
    asked.current = startAt;
    // Used once. Left in the address, reloading would jump back to it, and the same link would do nothing the second time.
    if (shown && startAt) router.replace(latest.current.href, { scroll: false });
  }, [startAt, shown, router]);

  /** Read when the player loads, not while drawing. */
  const place = useCallback(() => viewing.current.position, []);
  return { playing, setPlaying, seconds, position, move, untracked, trouble, place, restart };
}
