"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { OpenBook } from "@/lib/books";
import { asRanges } from "@/lib/bookText";
import type { Counted } from "@/lib/entries";
import { bookItem } from "@/lib/items";
import { api, beacon, type ApiError } from "./api";
import { isSameViewing, keepPlace, markOpen, placeIn, stillOpen } from "./places";
import { ticking } from "./ticking";
import { LOGS_AFTER, newSession } from "./useViewing";

const REPORT_EVERY = 15;
/** Nobody reads one screen for longer without a tap or a scroll, so after this the book only lies there open. */
const READS_FOR = 2 * 60_000;
/** Long enough to have picked up another device meanwhile. */
const AWAY = 60_000;
/** Faster than anybody reads. What was on screen for less was only passed by. */
const LETTERS_A_SECOND = 40, AT_LEAST = 2;
/** A visit from a saved word becomes the new place once somebody has read on from there. */
const SETTLES_AFTER = 120;

export type BookPlace = { chapter: number; place: number };
/** The first line or page on screen and the one after the last, how much of the first has gone past the top, and those that can be read with how long each is. */
export type OnScreen = { place: number; to: number; passed?: number; seen: { place: number; letters: number }[] };

/** Where each book was left on this page, since the server can be a moment behind, and a page the browser goes back to longer than that. */
const left = new Map<string, BookPlace & { at: number }>();

/** Where to go on: here, unless the server has heard something newer from another device. */
export function placeToGoOn(book: Pick<OpenBook, "id" | "chapter" | "place" | "at">): BookPlace {
  const here = left.get(book.id);
  return here && here.at >= book.at ? here : book;
}

/** How much of a line was past the top of the screen when it was left on this device. The server keeps only the line, and one can fill a phone. */
export function passedOf(book: string, chapter: number, line: number): number {
  const kept = placeIn(bookItem(book));
  return kept?.chapter === chapter && Math.floor(kept.position) === line ? kept.position - line : 0;
}

/** Counts the time somebody really reads, logs it with what they read, and keeps the place. */
export function useReading({ book, chapter, tracked, visiting, screen, onMoved }: {
  book: OpenBook; chapter: number; tracked: boolean;
  /** Opened somewhere else than at the place, which then stays for a while. */
  visiting: boolean;
  /** Null while nothing is drawn yet. */
  screen: RefObject<() => OnScreen | null>;
  /** Somebody read on elsewhere while this page was away. */
  onMoved: (to: BookPlace) => void;
}) {
  const { id } = book, name = bookItem(id);
  const latest = useRef({ chapter, tracked, visiting, onMoved });
  latest.current = { chapter, tracked, visiting, onMoved };
  const reading = useRef({ session: "", started: 0, seconds: 0, saved: 0, last: 0, at: book.at, sent: "", here: 0 });
  /** How long each line or page was on screen, by chapter, and those that were read but not reported yet. */
  const looked = useRef(new Map<string, number>());
  const unsaid = useRef(new Map<number, Set<number>>());
  const [seconds] = useState(ticking);
  const [settled, setSettled] = useState(false);
  const [place, setPlace] = useState<number | null>(null);
  // The place in one chapter says nothing in the next.
  useLayoutEffect(() => setPlace(null), [chapter]);
  const [untracked, setUntracked] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<"signed-out" | "unsaved" | null>(null);
  const failures = useRef(0), quiet = useRef(0), busy = useRef(false);

  /** Whether this is where the book was left, rather than somewhere looked up in passing. */
  const isPlace = useCallback(() => !latest.current.visiting || reading.current.here >= SETTLES_AFTER, []);

  const keep = useCallback(() => {
    const { session, started, seconds } = reading.current, at = isPlace() ? screen.current() : null, before = placeIn(name);
    const where = at ? { chapter: latest.current.chapter, position: at.place + Math.min(0.99, at.passed ?? 0) } : { chapter: before?.chapter, position: before?.position ?? 0 };
    if (session) keepPlace(name, { href: `/read?b=${id}`, session, started, played: seconds, ...where, at: Date.now() });
  }, [id, name, screen, isPlace]);
  useEffect(() => {
    const before = placeIn(name), again = before && isSameViewing(before);
    Object.assign(reading.current, { session: again ? before.session : newSession(), started: again ? before.started : Date.now(), seconds: again ? before.played : 0, saved: 0, last: Date.now() });
    keep();
    markOpen(name);
    return () => stillOpen(name);
  }, [name, keep]);

  const report = useCallback(async (leaving = false) => {
    const r = reading.current, { chapter, tracked } = latest.current;
    const at = isPlace() ? screen.current() : null;
    if (at) left.set(id, { chapter, place: at.place, at: r.at });
    const total = tracked ? r.seconds : 0, where = at && `${chapter}/${at.place}/${at.to}`;
    if ((busy.current && !leaving) || (total - r.saved < 1 && (!where || where === r.sent))) return;
    quiet.current = 0;
    // The chapter that is open comes last, because its report carries the place.
    const chapters = [...[...unsaid.current.keys()].filter((c) => c !== chapter && tracked), chapter];
    const bodies = chapters.map((c) => ({
      chapter: c, session: r.session, started: r.started, seconds: Math.floor(total), read: asRanges(unsaid.current.get(c) ?? []),
      ...(c === chapter && at && { place: at.place, to: at.to }),
    }));
    if (leaving) return void bodies.forEach((body) => beacon(`books/${id}/reading`, body));
    busy.current = true;
    try {
      for (const body of bodies) {
        const answer = await api<Counted & { at: number }>(`books/${id}/reading`, { body });
        r.at = answer.at;
        // Too short to be logged, it was not marked as read either, and is said again with the next report.
        if (body.seconds >= LOGS_AFTER) {
          const rest = unsaid.current.get(body.chapter);
          for (const [from, to] of body.read) for (let i = from; i < to; i++) rest?.delete(i);
          if (!rest?.size) unsaid.current.delete(body.chapter);
          setUntracked(answer.renew ? null : (answer.reason ?? null));
        }
        if (answer.renew) Object.assign(r, { session: newSession(), started: Date.now(), seconds: Math.max(0, r.seconds - total), saved: 0 });
        else r.saved = total;
      }
      if (where) r.sent = where;
      failures.current = 0;
      setTrouble(null);
    } catch (err) {
      failures.current++;
      if (tracked && r.seconds >= 1) setTrouble((err as ApiError).status === 401 ? "signed-out" : "unsaved");
    } finally {
      busy.current = false;
    }
  }, [id, screen, isPlace]);

  const activeAt = useRef(Date.now());
  /** Another device can have gone on with the book while this one lay aside. */
  const catchUp = useCallback(async () => {
    const there = await api<BookPlace & { at: number }>(`books/${id}/place`).catch(() => null), r = reading.current;
    if (!there || there.at <= r.at) return;
    r.at = there.at;
    const here = screen.current();
    if (!isPlace() || (there.chapter === latest.current.chapter && here && there.place >= here.place && there.place <= here.to)) return;
    r.sent = "";
    latest.current.onMoved(there);
  }, [id, screen, isPlace]);

  useEffect(() => {
    let last = Date.now(), ticks = 0;
    const tick = setInterval(() => {
      const r = reading.current, now = Date.now();
      // Capped, so a laptop waking from sleep does not count the night.
      const gone = Math.min(2, Math.max(0, now - last) / 1000);
      last = now;
      quiet.current += gone;
      if (document.visibilityState === "visible" && now - activeAt.current < READS_FOR) {
        // A book left open since yesterday is a new entry once somebody reads on.
        if (!isSameViewing({ at: r.last })) Object.assign(r, { session: newSession(), started: now, seconds: 0, saved: 0 });
        r.last = now;
        r.seconds += gone;
        r.here += gone;
        const { chapter } = latest.current, on = screen.current();
        for (const { place, letters } of on?.seen ?? []) {
          const key = `${chapter}/${place}`, long = (looked.current.get(key) ?? 0) + gone;
          looked.current.set(key, long);
          if (long < Math.max(AT_LEAST, letters / LETTERS_A_SECOND) || long - gone >= Math.max(AT_LEAST, letters / LETTERS_A_SECOND)) continue;
          unsaid.current.set(chapter, (unsaid.current.get(chapter) ?? new Set()).add(place));
        }
        setPlace(on?.place ?? null);
        if (latest.current.visiting && isPlace()) setSettled(true);
        seconds.set(Math.floor(r.seconds));
        if (++ticks % 8 === 0) keep();
      }
      const first = latest.current.tracked && r.seconds >= LOGS_AFTER && r.saved < LOGS_AFTER && failures.current === 0;
      if (first || quiet.current >= REPORT_EVERY * Math.min(8, 2 ** failures.current)) void report();
    }, 1000);

    let hiddenAt = 0;
    const active = () => {
      const idle = Date.now() - activeAt.current;
      activeAt.current = Date.now();
      if (idle > AWAY) void catchUp();
    };
    const seen = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); keep(); void report(true); return; }
      activeAt.current = Date.now();
      if (hiddenAt && Date.now() - hiddenAt > AWAY) void catchUp();
    };
    const online = () => { failures.current = 0; quiet.current = REPORT_EVERY; };
    const signs = ["scroll", "pointerdown", "touchmove", "wheel", "keydown"] as const;
    for (const sign of signs) window.addEventListener(sign, active, { capture: true, passive: true });
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("online", online);
    return () => {
      clearInterval(tick);
      for (const sign of signs) window.removeEventListener(sign, active, { capture: true });
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("online", online);
    };
  }, [id, name, keep, report, catchUp, screen, isPlace, seconds]);

  // Before the page takes the text away, which is the last moment it can say what was on screen.
  useLayoutEffect(() => () => { keep(); void report(true); }, [keep, report]);

  return { seconds, untracked, trouble, settled, place };
}
