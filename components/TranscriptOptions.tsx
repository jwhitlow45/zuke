"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { jumped, listen, type AfterLine, type Listening } from "@/lib/afterLine";
import type { Ruby } from "@/lib/ruby";
import type { Line } from "@/lib/transcripts";
import { api } from "./api";
import { Segmented } from "./Choice";
import type { Controls } from "./Reader";
import { useTicking, type Ticking } from "./ticking";
import type { Marking } from "./WordCard";

/** How a transcript is read and listened to, or a book is read. What the video itself needs, such as other subtitles, goes under it. */

const SIZES = [17, 19, 22, 25, 29, 34];
const SIZE_KEY = "zuke-transcript-size";

/** Kept on the device rather than the account, because a phone and a desk want different sizes. */
export function useTextSize() {
  const [step, setStep] = useState(2);
  useEffect(() => { const kept = SIZES.indexOf(Number(localStorage.getItem(SIZE_KEY))); if (kept >= 0) setStep(kept); }, []);
  const change = (by: number) => setStep((s) => { const next = Math.min(SIZES.length - 1, Math.max(0, s + by)); localStorage.setItem(SIZE_KEY, String(SIZES[next])); return next; });
  return { size: SIZES[step]!, change, smallest: step === 0, largest: step === SIZES.length - 1 };
}

const FURIGANA_KEY = "zuke-furigana", IN_BOOKS_KEY = "zuke-furigana-books";
/** "own" leaves only what is printed in a book, which nothing else has. */
export type Furigana = "off" | "own" | "new" | "all";
const HERE: { value: Furigana; label: string }[] = [{ value: "off", label: "Off" }, { value: "new", label: "New\u00a0words" }, { value: "all", label: "All" }];
const IN_BOOKS: typeof HERE = [{ value: "off", label: "Off" }, { value: "own", label: "Original\u00a0only" }, { value: "all", label: "On" }];

/**
 * The kana over the kanji of each line, over all or only where `known` has no word. `before` is called just before the lines change their height.
 * `printed` is for text that can have its own, and says where it is from. That one starts out as the book was printed.
 */
export function useFurigana(lines: Pick<Line, "text">[] | null | undefined, language: string, before: RefObject<() => void>, known: Map<number, [from: number, to: number][]> | null, printed?: { book: string; chapter: number }) {
  const own = printed !== undefined, book = printed?.book, chapter = printed?.chapter;
  const [mode, setMode] = useState<Furigana>(own ? "own" : "off");
  const [all, setAll] = useState<Ruby[][] | null>(null);
  useEffect(() => {
    const kept = localStorage.getItem(FURIGANA_KEY), inBooks = localStorage.getItem(IN_BOOKS_KEY);
    // "on" is from when it was only on or off.
    const usual = kept === "new" ? "new" : kept === "all" || kept === "on" ? "all" : "off";
    // Books had the same setting at first, and showed their own with it off.
    setMode(!own ? usual : inBooks ? IN_BOOKS.find((o) => o.value === inBooks)?.value ?? "own" : usual === "off" ? "own" : "all");
  }, [own]);
  const on = mode === "new" || mode === "all";
  // Lines that only moved in time are read the same.
  const said = useMemo(() => (on && language === "ja" && lines?.length ? JSON.stringify({ lines: lines.map((l) => l.text), book, chapter }) : null), [on, language, lines, book, chapter]);
  useEffect(() => {
    if (!said) { before.current(); return setAll(null); }
    let gone = false;
    api<{ rubies: Ruby[][] }>("furigana", { body: JSON.parse(said) as object })
      .then((r) => { if (!gone) { before.current(); setAll(r.rubies); } })
      // The lines are there all the same, and turning it on again asks again.
      .catch(() => {});
    return () => { gone = true; };
  }, [said, before]);
  const rubies = useMemo(() => (mode === "new" && known ? (all?.map((line, i) => { const words = known.get(i); return words ? line.filter(([at]) => !words.some(([from, to]) => at >= from && at < to)) : line; }) ?? null) : all), [mode, all, known]);
  return { mode, rubies, options: own ? IN_BOOKS : HERE, choose: (next: Furigana) => { localStorage.setItem(own ? IN_BOOKS_KEY : FURIGANA_KEY, next); before.current(); setMode(next); } };
}

const VEIL_KEY = "zuke-listen-first";
const NONE: ReadonlySet<number> = new Set();

/** Lines blurred until they are tapped, to listen before reading. `lines` starts it over, since a number means another line in another file. */
export function useVeil(lines: Line[] | null | undefined) {
  const [on, setOn] = useState(false);
  const [lifted, setLifted] = useState(NONE);
  useEffect(() => setOn(localStorage.getItem(VEIL_KEY) === "on"), []);
  const count = lines?.length;
  useEffect(() => setLifted(NONE), [count]);
  return {
    on,
    toggle: () => { localStorage.setItem(VEIL_KEY, on ? "off" : "on"); setOn(!on); setLifted(NONE); },
    lift: useCallback((line: number) => setLifted((all) => new Set(all).add(line)), []),
    covers: useCallback((line: number) => on && !lifted.has(line), [on, lifted]),
  };
}

type Switch = { on: boolean; toggle: () => void };

/** On until somebody turns it off, and kept on the device. */
function useSwitch(key: string): Switch {
  const [on, setOn] = useState(true);
  useEffect(() => setOn(localStorage.getItem(key) !== "off"), [key]);
  return { on, toggle: () => { localStorage.setItem(key, on ? "off" : "on"); setOn(!on); } };
}

/** Whether the video stops while a word is open. */
export const useWordPauses = () => useSwitch("zuke-word-pauses");
/** Whether a word opens at its line on a computer, rather than under the video. */
export const usePopup = () => useSwitch("zuke-word-popup");

/**
 * Stops after each line, or says it again and again. Not kept for the next
 * video, which would seem broken to whoever forgot. `line` is the one it is
 * about, or -1 while the video plays on as usual.
 */
export function useAfterLine(lines: Line[] | null | undefined, controls: Controls, position: Ticking, running: boolean) {
  const [mode, setMode] = useState<AfterLine>("continue");
  const [line, setLine] = useState(-1);
  const now = useRef<Listening | null>(null);
  /** Looked at again whenever somebody moves it. While it plays, every frame looks. */
  const rests = useTicking(position, (now) => (running ? null : now));
  const active = mode !== "continue" && Boolean(lines?.length);
  const follow = useCallback((at: Listening) => { now.current = at; setLine(at.line); }, []);

  useEffect(() => {
    now.current = null;
    if (!active) setLine(-1);
  }, [active, lines]);
  useEffect(() => {
    if (!active) return;
    const time = () => controls.time?.() ?? position.now();
    // Stopped after a line, that line stays the one it is about, though the next can have begun by a hair.
    if (!running) { if (jumped(now.current, time())) follow(listen(lines!, null, time()).now); return; }
    let frame = requestAnimationFrame(function tick() {
      frame = requestAnimationFrame(tick);
      const heard = listen(lines!, now.current, time());
      follow(heard.now);
      if (!heard.ended) return;
      if (mode === "pause") return controls.pause();
      const { start } = lines![heard.now.line]!;
      follow({ ...heard.now, done: false, seen: start });
      controls.seek(start);
    });
    return () => cancelAnimationFrame(frame);
  }, [active, running, mode, lines, controls, follow, position, rests]);

  /** A line somebody tapped, which can be so close that it does not look like a jump. */
  const from = useCallback((at: number) => { if (now.current) follow({ line: at, done: false, seen: lines![at]!.start }); }, [lines, follow]);
  return { mode, setMode, line, from };
}

/** Two sizes of a letter, as readers of books mark how a page looks. */
export const LettersIcon = () => <svg width="24" height="20" viewBox="0 0 26 22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M2 18L8 4l6 14M4.2 13h7.6M17 18l3.7-8.5L24.4 18M18.4 15h4.7" /></svg>;

/** One control in two halves, so the two letters read as a pair and not as stray text. */
export function TextSize({ label, thing, smaller, larger }: { label: string; thing: string; smaller?: () => void; larger?: () => void }) {
  return (
    <span className="text-size" role="group" aria-label={label}>
      <button type="button" aria-label={`Smaller ${thing}`} title={`Smaller ${thing}`} disabled={!smaller} onClick={smaller} style={{ fontSize: 13 }}>A</button>
      <button type="button" aria-label={`Larger ${thing}`} title={`Larger ${thing}`} disabled={!larger} onClick={larger} style={{ fontSize: 19 }}>A</button>
    </span>
  );
}

export function TranscriptOptions({ text, marks, furigana, popup, veil, pauses, after, onKeys, children }: {
  text: { larger?: () => void; smaller?: () => void };
  /** Left out when there are no saved words in this language to highlight. */
  marks: { mode: Marking; choose: (mode: Marking) => void } | null;
  /** Left out for other languages than Japanese. */
  furigana: { mode: Furigana; options: { value: Furigana; label: string }[]; choose: (mode: Furigana) => void } | null;
  /** Left out where a word has one place to open. */
  popup?: Switch;
  /** These three are left out for a book, which nobody listens to. */
  veil?: Switch;
  /** Left out for a song too, which goes on in any case. */
  pauses?: Switch;
  after?: { mode: AfterLine; setMode: (mode: AfterLine) => void };
  /** Opens the list of keys, on a computer. */
  onKeys?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="options">
      <div className="switch-row" style={{ paddingRight: "var(--close-room, 46px)" }}>
        Text size
        <TextSize label="Text size" thing="text" {...text} />
      </div>
      {marks && (
        <div className="switch-row" style={{ flexWrap: "wrap", rowGap: 4, paddingBottom: 6 }}>
          Highlight saved{"\u00a0"}words
          <Segmented fill style={{ flexBasis: "100%" }} label="Highlight saved words" value={marks.mode} onChange={marks.choose} options={[{ value: "off", label: "Off" }, { value: "here", label: "Where\u00a0saved" }, { value: "all", label: "Everywhere" }]} />
        </div>
      )}
      {furigana && (
        <div className="switch-row" style={{ flexWrap: "wrap", rowGap: 4 }}>
          Furigana
          <Segmented label="Furigana" value={furigana.mode} onChange={furigana.choose} options={furigana.options} />
        </div>
      )}
      {popup && <label className="switch-row">Open words in a{"\u00a0"}pop-up<input type="checkbox" role="switch" className="switch" checked={popup.on} onChange={popup.toggle} /></label>}
      {veil && <label className="switch-row">Blur lines until{"\u00a0"}tapped<input type="checkbox" role="switch" className="switch" checked={veil.on} onChange={veil.toggle} /></label>}
      {pauses && <label className="switch-row">Pause while a word is{"\u00a0"}open<input type="checkbox" role="switch" className="switch" checked={pauses.on} onChange={pauses.toggle} /></label>}
      {after && <div className="switch-row" style={{ flexWrap: "wrap", rowGap: 4, paddingBottom: 6 }}>
        After each{"\u00a0"}line
        <Segmented label="After each line" value={after.mode} onChange={after.setMode} options={[{ value: "continue", label: "Continue" }, { value: "pause", label: "Pause" }, { value: "repeat", label: "Repeat" }]} />
      </div>}
      {children}
      {onKeys && <button type="button" className="switch-row row-button" onClick={onKeys}>Keys<kbd>?</kbd></button>}
    </div>
  );
}
