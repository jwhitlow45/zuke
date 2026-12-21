"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { isSameViewing, keepPlace, markOpen, placeIn } from "./places";
import type { Controls } from "./Reader";
import { useShown } from "./Stage";

const REPORT_EVERY = 15;

// randomUUID needs https, and this often runs on plain http at home.
export const newSession = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

type Options = {
  id: string;
  /** Where the Watch tab returns to. */
  href: string;
  /** Asked for by the link, in seconds. Zero means wherever it was left. */
  startAt: number;
  /** Where another app left it. The more recent of the two places wins. */
  elsewhere?: { position: number; at: number } | null;
  tracked: boolean;
  /** Null until the video has loaded. */
  clock: () => { position: number; length: number } | null;
  controls: Controls;
  /** Says what is playing, for the log. */
  describe: () => object;
  /** Reports even when nothing was watched, for a server that also keeps the place. */
  keepsPlace?: boolean;
};

/** Counts the time a video really plays, logs it, and remembers the place. Shared by every player. */
export function useViewing(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const { id, tracked, keepsPlace = false, startAt } = options;
  const shown = useShown();
  const viewing = useRef({ session: "", started: 0, position: 0, played: 0, at: 0 });
  const live = useRef(false);
  const [playing, showPlaying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [position, setPosition] = useState(0);
  const [untracked, setUntracked] = useState<string | null>(null);

  useEffect(() => {
    const left = placeIn(id);
    const again = left && isSameViewing(left);
    const { startAt, elsewhere, href } = latest.current;
    // A minute of slack, because the server hears about the same viewing a little later and a little less exactly.
    const known = left && !(elsewhere && elsewhere.at > left.at + 60_000) ? left.position : (elsewhere?.position ?? 0);
    viewing.current = { session: again ? left.session : newSession(), started: again ? left.started : Date.now(), position: startAt || known, played: again ? left.played : 0, at: Date.now() };
    setPosition(viewing.current.position);
    // Kept from the moment it opens, so leaving before pressing play comes back here too.
    keepPlace(id, { href, ...viewing.current });
    markOpen(id);
  }, [id]);

  const keep = useCallback(() => {
    if (viewing.current.session) keepPlace(id, { href: latest.current.href, ...viewing.current });
  }, [id]);

  const setPlaying = useCallback((now: boolean) => {
    const v = viewing.current;
    // A page left open since yesterday is a new viewing once it plays again.
    if (now && !isSameViewing(v)) viewing.current = { ...v, session: newSession(), started: Date.now(), played: 0 };
    viewing.current.at = Date.now();
    live.current = now;
    showPlaying(now);
  }, []);

  /** Counts from here as something new, such as after changing the audio. */
  const restart = useCallback(() => { viewing.current = { ...viewing.current, session: newSession(), started: Date.now(), played: 0 }; }, []);

  const move = useCallback((to: number) => { viewing.current.position = to; setPosition(to); }, []);

  useEffect(() => {
    let last = performance.now();
    let reported = viewing.current.played;
    let quiet = 0;
    const report = (how: "normal" | "leaving", state = live.current ? "playing" : "paused") => {
      const { session, started, played } = viewing.current;
      if (!tracked && !keepsPlace) return;
      if (played - reported < 1 && !keepsPlace) return;
      reported = played;
      quiet = 0;
      const now = latest.current.clock();
      const body = { ...latest.current.describe(), session, started, seconds: played, position: now?.position ?? 0, length: now?.length ?? 0, state };
      if (how === "leaving") navigator.sendBeacon("/api/watch", new Blob([JSON.stringify(body)], { type: "application/json" }));
      else api<{ tracked: boolean; reason?: string }>("watch", { body }).then((r) => setUntracked(r.reason ?? null), () => { reported = 0; });
    };
    const tick = setInterval(() => {
      const now = performance.now();
      const gone = (now - last) / 1000;
      last = now;
      // Capped, so a laptop waking from sleep does not count the night.
      if (live.current) viewing.current.played += Math.min(3, gone);
      if (viewing.current.played < reported) reported = 0;
      setSeconds(Math.floor(viewing.current.played));
      quiet += gone;
      if (viewing.current.played - reported >= REPORT_EVERY || (keepsPlace && shown && quiet >= REPORT_EVERY)) report("normal");
    }, 1000);
    const hide = () => { if (document.visibilityState === "hidden") { keep(); report("leaving"); } };
    document.addEventListener("visibilitychange", hide);
    return () => { clearInterval(tick); document.removeEventListener("visibilitychange", hide); keep(); report("leaving", shown ? "stopped" : "paused"); };
  }, [id, tracked, keepsPlace, shown, keep]);

  useEffect(() => {
    let ticks = 0;
    const timer = setInterval(() => {
      const now = latest.current.clock();
      // Zero until the video has loaded, which must not erase the place it is about to continue from.
      if (!now?.position) return;
      // Within the last few seconds it is finished, and starts over next time.
      viewing.current.position = now.length && now.position > now.length - 5 ? 0.1 : now.position;
      setPosition(now.position);
      if (!live.current) return;
      viewing.current.at = Date.now();
      if (++ticks % 8 === 0) keep();
    }, 250);
    return () => clearInterval(timer);
  }, [id, keep]);

  // Stops for as long as another page is in front, and carries on after.
  const interrupted = useRef(false);
  useEffect(() => {
    const { controls } = latest.current;
    if (!shown) {
      interrupted.current = live.current;
      if (live.current) controls.pause();
    } else if (interrupted.current) {
      interrupted.current = false;
      controls.play();
    }
  }, [shown]);

  // A link to another moment of the video that is already open.
  const asked = useRef(startAt);
  useEffect(() => {
    if (startAt === asked.current) return;
    asked.current = startAt;
    if (startAt) latest.current.controls.seek(startAt);
  }, [startAt]);

  /** Read when the player loads, not while drawing. */
  const place = useCallback(() => viewing.current.position, []);
  return { playing, setPlaying, seconds, position, move, untracked, place, restart };
}
