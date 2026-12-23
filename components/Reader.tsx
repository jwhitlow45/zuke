"use client";

import Link from "next/link";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { DeckChoice } from "@/lib/decks";
import type { LookupResult } from "@/lib/dictionary";
import { clock } from "@/lib/format";
import { cut, matchedRange } from "@/lib/matched";
import { markerFor, sameWord, videoOf, writtenInKana, type KnownWord, type Marker, type Part } from "@/lib/known";
import { hasDictionary, languageName, usesLatinScript } from "@/lib/languages";
import { lineAt } from "@/lib/subtitles";
import { C, R } from "@/lib/theme";
import type { Line } from "@/lib/transcripts";
import { whenSaid } from "@/lib/whenSaid";
import { api, type ApiError } from "./api";
import { BottomSheet } from "./BottomSheet";
import { Conjugated } from "./Conjugated";
import { ConjugationTable, TableButton } from "./ConjugationTable";
import { Icon, ICON } from "./Icon";
import { MarkButton } from "./MarkButton";
import { Filling, Quiet, Soon } from "./Lively";
import { BigVideoIcon, FullScreenIcon, ScreenContext, SubtitlesIcon, onItsSide, typing, useBigVideo, useFullScreen, useSubtitlePrefs, type ScreenState } from "./Screen";
import { closeCorner, useShown, useWhere } from "./Stage";
import { Card, Empty, Notice, Readings } from "./ui";

/**
 * A video with its transcript: follows along, and looks up any word tapped.
 * Knows nothing about where the video comes from.
 */

/** Splits a line into tappable words. Browsers know where words break well enough to tap one, even in Japanese. */
function words(text: string, language: string, segmenter: Intl.Segmenter | null): Part[] {
  if (!segmenter) return [{ text, index: 0, isWord: true }];
  // English words inside another script are not worth looking up.
  const skip = usesLatinScript(language) ? /^\p{N}+$/u : /^[\p{Script=Latin}\p{N}]+$/u;
  return [...segmenter.segment(text)].map((s) => ({ text: s.segment, index: s.index, isWord: Boolean(s.isWordLike) && !skip.test(s.segment) }));
}

/** `text` is the line as it was tapped, since another file can put a different one in its place. */
type Picked = { line: number; index: number; text: string };
/** `from` is the word a key opened it from, where focus goes back to after. */
type Pick = (index: number, from?: HTMLElement) => void;
type PickInLine = (line: number, index: number, from?: HTMLElement) => void;

/**
 * A finger often lands beside a short word, so anywhere on a line counts as the
 * word closest to it. `turned` is for a video turned on its side, where rows of
 * text run up and down the screen.
 */
/** The line after `line`, as far as a word tapped at the end of `line` can run on into it, when words run across lines at all. */
const following = (lines: Line[], line: number, across: boolean) => (across ? (lines[line + 1]?.text ?? "") : "");

function nearestWord(e: MouseEvent<HTMLElement>, turned = false): HTMLElement | null {
  const hit = (e.target as HTMLElement).closest<HTMLElement>(".word");
  if (hit) return hit;
  let best: { word: HTMLElement; far: number } | null = null;
  for (const word of e.currentTarget.querySelectorAll<HTMLElement>(".word")) {
    for (const r of word.getClientRects()) {
      const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
      const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
      // Another row of text is further away than another word on the same one.
      const far = turned ? dx * 3 + dy : dx + dy * 3;
      if (!best || far < best.far) best = { word, far };
    }
  }
  return best && best.far < 40 ? best.word : null;
}

/** The words, cut where the match starts and ends inside one. */
const pieces = <T extends Part>(parts: T[], picked: number | null, matched: [number, number] | null) => (picked !== null && matched ? cut(parts, ...matched) : parts);

/**
 * The words of a line, each one a button where it can be looked up. `matched` is
 * the part of the line the dictionary matched from the word picked, which is
 * often more or less than the browser takes for one word: どうしたの against どうし.
 */
function Words({ parts, picked, matched, onPick }: { parts: ReturnType<Marker>; picked: number | null; matched: [number, number] | null; onPick: Pick }) {
  const active = (p: Part) => picked !== null && (matched ? p.index >= matched[0] && p.index < matched[1] : p.index === picked);
  return pieces(parts, picked, matched).map((p) =>
    p.isWord ? (
      <span key={p.index} role="button" tabIndex={0} className="word" data-saved={p.saved || undefined} data-index={p.index} data-active={active(p)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(p.index, e.currentTarget); } }}>
        {p.text}
      </span>
    ) : (
      <span key={p.index} data-saved={p.saved || undefined} data-active={active(p) || undefined}>{p.text}</span>
    ),
  );
}

const TranscriptLine = memo(function TranscriptLine({ line, number, current, picked, matched, segmenter, marker, onSeek, onPick, lookup, language }: {
  line: Line; number: number; current: boolean; picked: Picked | null; matched: [number, number] | null; segmenter: Intl.Segmenter | null; marker: Marker | null; lookup: boolean; language: string;
  onSeek: (seconds: number, line: number) => void; onPick: PickInLine;
}) {
  const split = useMemo(() => words(line.text, language, segmenter), [line.text, language, segmenter]);
  const parts = useMemo(() => (marker ? marker(line.text, split) : split) as ReturnType<Marker>, [line.text, split, marker]);
  return (
    <li data-line={number} data-current={current || undefined} className="line">
      <button type="button" onClick={() => onSeek(line.start, number)} aria-label={`Play from ${clock(line.start)}`}>{clock(line.start)}</button>
      <p lang={language} onClick={lookup ? (e) => { const word = nearestWord(e); if (word) onPick(number, Number(word.dataset.index)); } : undefined}>
        {lookup ? <Words parts={parts} picked={picked?.index ?? null} matched={matched} onPick={(index, from) => onPick(number, index, from)} /> : line.text}
      </p>
    </li>
  );
});

/** About how many letters wide a text is, counting a kanji or kana as one. */
const letters = (text: string) => [...text].reduce((sum, c) => sum + (c >= "\u1100" ? 1 : 0.56), 0);

/**
 * Makes the rows of a subtitle about equally long: as narrow as it gets without
 * taking another row. Safari ignores `text-wrap: balance` where each row has a
 * background of its own.
 */
function evenOut(line: HTMLElement) {
  line.style.maxWidth = "";
  if (line.lastElementChild!.getClientRects().length < 2) return;
  const height = line.offsetHeight;
  let fits = line.offsetWidth, tooNarrow = 0;
  while (fits - tooNarrow > 1) {
    const width = Math.round((fits + tooNarrow) / 2);
    line.style.maxWidth = `${width}px`;
    if (line.offsetHeight > height || line.scrollWidth > line.clientWidth) tooNarrow = width;
    else fits = width;
  }
  // In letters, for the rows to stay as they are when the text changes its size.
  line.style.maxWidth = `min(100%, ${(fits + 0.5) / parseFloat(getComputedStyle(line).fontSize)}em)`;
}

/**
 * What a subtitle says, on a background as wide as the words on each row. The
 * rows overlap to look like one piece, which a see-through color would give away.
 * So the background is solid and drawn behind a second copy of the words, and
 * that copy is made see-through as a whole. `copy` has to break into the same rows.
 */
function OnBackground({ children, copy = children }: { children: ReactNode; copy?: ReactNode }) {
  return (
    <>
      <span className="subtitle-back" aria-hidden><span className="subtitle-rows">{copy}</span></span>
      <span className="subtitle-rows">{children}</span>
    </>
  );
}

/** The line being spoken, over the video or under it, full screen. */
const Subtitle = memo(function Subtitle({ line, number, picked, matched, segmenter, marker, lookup, language, onPick, turned, ref }: {
  line: Line; number: number; picked: number | null; matched: [number, number] | null; segmenter: Intl.Segmenter | null; marker: Marker | null; lookup: boolean; language: string;
  onPick: PickInLine; turned: () => boolean; ref: React.RefObject<HTMLParagraphElement | null>;
}) {
  const split = useMemo(() => words(line.text, language, segmenter), [line.text, language, segmenter]);
  const parts = useMemo(() => (marker ? marker(line.text, split) : split) as ReturnType<Marker>, [line.text, split, marker]);
  // Once the words are there, since a word does not break and the text alone does.
  useLayoutEffect(() => {
    const p = ref.current!;
    evenOut(p);
    const resized = new ResizeObserver(() => evenOut(p));
    resized.observe(p.parentElement!);
    return () => resized.disconnect();
  }, [ref, parts, lookup]);
  return (
    <p ref={ref} lang={language} className="subtitle" style={{ "--letters": letters(line.text) } as React.CSSProperties} onClick={lookup ? (e) => { e.stopPropagation(); const word = nearestWord(e, turned()); if (word) onPick(number, Number(word.dataset.index)); } : undefined}>
      <OnBackground copy={lookup ? pieces(parts, picked, matched).map((p) => <span key={p.index} className={p.isWord ? "whole" : undefined}>{p.text}</span>) : line.text}>
        {lookup ? <Words parts={parts} picked={picked} matched={matched} onPick={(index, from) => onPick(number, index, from)} /> : line.text}
      </OnBackground>
    </p>
  );
});

/** Pixels under a subtitle that a word can open into, rather than over the picture above it. */
const ROOM_BELOW = 200;

/**
 * The line to show as a subtitle. Read from the player every frame while it
 * plays, because the position the page keeps moves only four times a second,
 * which is late enough to see.
 */
function useLineNow(lines: Line[] | null | undefined, controls: Controls, position: number, active: boolean, running: boolean) {
  const [line, setLine] = useState(-1);
  useEffect(() => {
    if (!active || !lines?.length) return setLine(-1);
    const find = () => setLine(lineAt(lines, controls.time?.() ?? position));
    find();
    if (!running) return;
    let frame = requestAnimationFrame(function tick() { find(); frame = requestAnimationFrame(tick); });
    return () => cancelAnimationFrame(frame);
  }, [lines, controls, position, active, running]);
  return line;
}

/** Where an element is inside a positioned one, unaffected by turning the whole thing on its side. */
function offsetIn(el: HTMLElement, within: HTMLElement) {
  let left = 0, top = 0;
  for (let at: HTMLElement | null = el; at && at !== within; at = at.offsetParent as HTMLElement | null) { left += at.offsetLeft; top += at.offsetTop; }
  return { left, top };
}

const POS: Record<string, string> = {
  // JMdict, for Japanese.
  n: "noun", pn: "pronoun", "adj-i": "い adjective", "adj-na": "な adjective", "adj-no": "の adjective", adv: "adverb", prt: "particle", conj: "conjunction", int: "interjection", exp: "expression", vs: "する verb", ctr: "counter", aux: "auxiliary", "aux-v": "auxiliary verb", pref: "prefix", suf: "suffix", num: "number", vt: "transitive", vi: "intransitive", vk: "irregular verb", cop: "copula",
  // Wiktionary, for the rest.
  v: "verb", vr: "reflexive", vdt: "takes two objects", adj: "adjective", name: "name", pron: "pronoun", det: "determiner", artic: "article", prep: "preposition", postp: "postposition", intj: "interjection", counter: "counter",
  phrase: "phrase", idio: "idiom", prov: "proverb", char: "character", masc: "masculine", fem: "feminine", neut: "neuter", common: "common gender", pl: "plural", animate: "animate", inanim: "inanimate", impf: "imperfective", pf: "perfective", contr: "contraction", abbv: "abbreviation",
};
const posName = (p: string) => POS[p] ?? (p.startsWith("v1") ? "ichidan verb" : p.startsWith("v5") ? "godan verb" : p.startsWith("vs-") ? "irregular verb" : null);
const NOTES: Record<string, string> = { uk: "usually written in kana", col: "colloquial", sl: "slang", arch: "archaic", hon: "honorific", hum: "humble", pol: "polite", vulg: "vulgar", derog: "derogatory", abbr: "abbreviation", fam: "familiar", fem: "feminine", male: "masculine", dated: "dated", form: "formal", obs: "obsolete", rare: "rare", "on-mim": "onomatopoeia", id: "idiom", net: "internet slang", chn: "children's language" };

/** Kept clear at the top right for a close button. A sheet closed by a swipe, or a card closed by a tap beside it, has none, and says so in its styles. */
const CLOSE_ROOM = "var(--close-room, 48px)";

/** The best match comes first in full view. Everything else is a scroll away. */
/** A bookmark, filled in the color saved words have in the transcript. `sure` when the next tap removes the word. */
function SaveButton({ saved, sure, onClick }: { saved: boolean; sure: boolean; onClick: () => void }) {
  const label = !saved ? "Save" : sure ? "Remove?" : "Saved";
  return <button type="button" className={saved && sure ? "round save-button armed" : "round save-button"} aria-label={label} title={label} aria-pressed={saved} onClick={onClick}><Icon key={label} d={saved && sure ? ICON.check : ICON.save} size={22} weight={2} /></button>;
}

function Definition({ results, ready, error, language, known, onSave, onMark, below = false }: {
  results: LookupResult[] | null; ready: boolean; error?: string; language: string; known: KnownWord[]; onSave: (result: LookupResult) => void; onMark: (word: KnownWord) => void;
  /** Whether something above takes the line beside the close button. */
  below?: boolean;
}) {
  // Removing also forgets the sentences it was saved from earlier, so that takes a second tap.
  const [removing, setRemoving] = useState<number | null>(null);
  /** The word whose conjugation table was opened last. Closed, it stays until it has folded away. */
  const [table, setTable] = useState<{ id: number; open: boolean } | null>(null);
  if (error) return <div style={{ paddingRight: CLOSE_ROOM }}><Notice tone="error">{error}</Notice></div>;
  if (!ready) return <Filling size={56} label="The dictionary is still downloading. It takes about a minute the first time." />;
  if (!results) return <Soon><Filling size={56} label="Looking it up" /></Soon>;
  if (results.length === 0) return <Empty>Not in the dictionary. Names often are not.</Empty>;
  return (
    <ol style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
      {results.map((r, first) => { const kept = known.find((k) => sameWord(k, r)), saved = Boolean(kept); return (
        <li key={r.id} style={first ? { borderTop: `1px solid ${C.line}`, paddingTop: 8 } : undefined}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 40, paddingRight: first || below ? 0 : CLOSE_ROOM }}>
            <div className="word-head" lang={language}>
              <strong style={{ fontSize: 24, lineHeight: 1.25, letterSpacing: 0 }}>{r.word}</strong>
              {r.reading && <span style={{ fontSize: 16 }}><Readings of={r.reading} /></span>}
            </div>
            {r.forms?.length ? <TableButton open={table?.id === r.id && table.open} onToggle={() => setTable({ id: r.id, open: !(table?.id === r.id && table.open) })} /> : null}
            {kept && <MarkButton on={!kept.plain} onClick={() => onMark(kept)} />}
            <SaveButton saved={saved} sure={removing === r.id} onClick={() => { const ask = saved && removing !== r.id; setRemoving(ask ? r.id : null); if (!ask) onSave(r); }} />
          </div>
          {r.conjugation ? <Conjugated how={r.conjugation} language={language} /> : r.steps.length > 0 && <p style={{ fontSize: 13, color: C.muted }}><span lang={language}>{r.matched}</span>: {r.steps.join(", ")}</p>}
          {r.forms && table?.id === r.id && <div className="unfold" data-open={table.open} inert={!table.open}><div><ConjugationTable tables={r.forms} how={r.conjugation} language={language} /></div></div>}
          <ol className="senses" style={{ listStyle: "decimal", paddingLeft: 20, marginTop: r.fitting ? 5 : 2, display: "grid", gap: 3, lineHeight: 1.4 }}>
            {r.senses.slice(0, 6).map((s, i) => (
              <li key={i} className={i < (r.fitting ?? 0) ? "meant-here" : undefined}>
                {i < (r.fitting ?? 0) && <span className="sr-only">In this sentence: </span>}
                {s.glosses.join("; ")} <span style={{ fontSize: 13, color: C.muted }}>{[...new Set([...s.pos.map(posName), ...s.notes.map((n) => NOTES[n] ?? (n.length > 6 ? n.replace(/\S(?=[～〜])/g, "$&\u2060") : null))])].filter(Boolean).join(", ")}</span>
              </li>
            ))}
          </ol>
          {r.parts && (
            <dl className="parts" aria-label="Word by word">
              {r.parts.map((p, i) => (
                <div key={i} data-tapped={p.tapped || undefined}>
                  <dt lang={language}>{p.text}</dt>
                  <dd>{p.word !== p.text && <span lang={language}>{p.word}, </span>}{p.gloss}{p.steps.length > 0 && ` (${p.steps.join(", ")})`}</dd>
                </div>
              ))}
            </dl>
          )}
        </li>
      ); })}
    </ol>
  );
}

const SIZES = [17, 19, 22, 25, 29, 34];
const SIZE_KEY = "zuke-transcript-size";

/** Kept on the device rather than the account, because a phone and a desk want different sizes. */
function useTextSize() {
  const [step, setStep] = useState(2);
  useEffect(() => { const kept = SIZES.indexOf(Number(localStorage.getItem(SIZE_KEY))); if (kept >= 0) setStep(kept); }, []);
  const change = (by: number) => setStep((s) => { const next = Math.min(SIZES.length - 1, Math.max(0, s + by)); localStorage.setItem(SIZE_KEY, String(SIZES[next])); return next; });
  return { size: SIZES[step]!, change, smallest: step === 0, largest: step === SIZES.length - 1 };
}

const MARKS_KEY = "zuke-mark-saved";

/** Every saved word of this language, and which of them to mark in this video. */
function useKnownWords(language: string, video: string | null) {
  const [known, setKnown] = useState<KnownWord[]>([]);
  const [everywhere, setEverywhere] = useState(true);
  const [marks, setMarks] = useState(true);
  useEffect(() => setMarks(localStorage.getItem(MARKS_KEY) !== "off"), []);
  const latest = useRef(0);
  /** Changes the list here at once. An answer still on its way would bring the old one back, so it no longer counts. */
  const change = useCallback((to: (known: KnownWord[]) => KnownWord[]) => { latest.current++; setKnown(to); }, []);
  const load = useCallback(() => {
    const request = ++latest.current;
    // Only decoration depends on it, so a failure is not worth a message.
    api<{ words: KnownWord[]; everywhere: boolean }>(`words?language=${language}`).then((r) => { if (request === latest.current) { setKnown(r.words); setEverywhere(r.everywhere); } }, () => {});
  }, [language]);
  // Again on every return to the video, because words can be removed on another page meanwhile.
  const shown = useShown();
  useEffect(() => { if (shown && hasDictionary(language)) load(); }, [shown, language, load]);
  const toggleMarks = () => setMarks((on) => { localStorage.setItem(MARKS_KEY, on ? "off" : "on"); return !on; });
  const marked = useMemo(() => known.filter((k) => !k.plain && (everywhere || (video && k.videos.includes(video)))), [everywhere, known, video]);
  return { known, change, load, marked, marks, toggleMarks };
}

/** Says which app and deck, in a select's value. */
const deckKey = (connection: string, deck: string) => `${connection}\n${deck}`;
const deckLabel = (name: string) => name.split("::").join(" \u203a ");

/**
 * Where a saved word of this language can go, when there is more than one deck
 * for it. Starts on the deck of the last word saved, so a run of words from one
 * show lands together without picking each time.
 */
function useWordDecks(language: string, wanted: boolean) {
  const [apps, setApps] = useState<DeckChoice[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const shown = useShown();
  useEffect(() => {
    if (!shown || !wanted) return;
    let current = true;
    // Saving still works without it, into each app's usual deck, so a failure is not worth a message.
    api<{ apps: DeckChoice[]; last: { connection: string; deck: string } | null }>(`word-decks?language=${language}`).then((r) => {
      if (!current) return;
      setApps(r.apps);
      const keys = r.apps.flatMap((a) => a.decks.map((d) => deckKey(a.connection, d.id)));
      setChosen((before) => (before && keys.includes(before) ? before : [r.last && deckKey(r.last.connection, r.last.deck), r.apps[0] && deckKey(r.apps[0].connection, r.apps[0].usual)].find((k) => k && keys.includes(k)) ?? null));
    }, () => {});
    return () => { current = false; };
  }, [language, wanted, shown]);
  const many = apps.reduce((n, a) => n + a.decks.length, 0) > 1;
  const [connection, deck] = chosen?.split("\n") ?? [];
  return { apps, chosen: many ? chosen : null, choose: setChosen, deck: many && connection && deck ? { connection, deck } : null };
}

function DeckPicker({ apps, chosen, onChoose }: { apps: DeckChoice[]; chosen: string; onChoose: (key: string) => void }) {
  const options = (a: DeckChoice) => a.decks.map((d) => <option key={d.id} value={deckKey(a.connection, d.id)}>{deckLabel(d.name)}</option>);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 40, paddingRight: CLOSE_ROOM, fontSize: 15 }}>
      <span style={{ color: C.muted, flex: "none" }}>Save{"\u00a0"}to</span>
      <span className="plain-select">
        <select aria-label="Deck for saved words" value={chosen} onChange={(e) => onChoose(e.target.value)}>
          {apps.length === 1 ? options(apps[0]!) : apps.map((a) => <optgroup key={a.connection} label={a.app}>{options(a)}</optgroup>)}
        </select>
      </span>
    </div>
  );
}

const HOLD_AFTER_SCROLL = 5000;

/** `line` is the number of the line that was tapped, when that is what moved the video. */
export type Controls = {
  seek(seconds: number, line?: number): void; play(): void; pause(): void;
  /** Whether it is meant to be playing, even while it still loads. */
  wanted(): boolean;
  /** Where the video is this moment, when the player can say. */
  time?(): number | null;
};

export function Reader({ video, overlay, drawOver = true, about, tools, panel, lines, missing, note, automatic = false, language, position, playing, controls, cite, heard, corner }: {
  video: ReactNode;
  /** The player's own buttons, drawn over the video. */
  overlay?: ReactNode;
  /** Whether subtitles and words may go over the video. YouTube's terms forbid covering its player, so there they go beside it. */
  drawOver?: boolean;
  about: ReactNode;
  /** Extra buttons beside the transcript's title. */
  tools?: ReactNode;
  /** A sheet of the player's own. An open word goes in front of it. */
  panel?: { label: string; content: ReactNode; onClose: () => void } | null;
  /** Undefined while loading, null when there is none. */
  lines: Line[] | null | undefined; missing: ReactNode; note?: string;
  /**
   * Whether the lines are automatic captions, which are cut by time, often in
   * the middle of a word. Lines people wrote end where a phrase does, and a
   * word looked up there stays on its line.
   */
  automatic?: boolean;
  language: string; position: number; playing: boolean; controls: Controls;
  /** What a saved word remembers about where it came from. */
  cite: (line: Line) => { title: string; url: string | null; image_url: string | null };
  /** The video and sound track, when the audio of a sentence can be cut from it for the card. */
  heard?: { connection: string; item: string; audio: string } | { youtube: string };
  /** For the corner of other pages: what plays, the way back to it, and whether the system already shows it in a window. */
  corner: { title: string; href: string; elsewhere?: boolean };
}) {
  const where = useWhere();
  const showing = where === "page";
  const list = useRef<HTMLUListElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [definition, setDefinition] = useState<{ ready: boolean; results: LookupResult[] | null; error?: string }>({ ready: true, results: null });
  const [saveError, setSaveError] = useState<string | null>(null);
  const text = useTextSize();
  const canLookUp = hasDictionary(language);
  const thisVideo = useMemo(() => (lines?.[0] ? videoOf(cite(lines[0]).url) : null), [lines, cite]);
  const { known, change: changeKnown, load: loadKnown, marked, marks, toggleMarks } = useKnownWords(language, thisVideo);
  const decks = useWordDecks(language, canLookUp);
  const marker = useMemo(() => (marks && marked.length ? markerFor(marked, language) : null), [marks, marked, language]);
  const segmenter = useMemo(() => (typeof Intl.Segmenter === "function" ? new Intl.Segmenter(language, { granularity: "word" }) : null), [language]);
  const current = lines ? lines.findLastIndex((l) => l.start <= position + 0.15) : -1;

  // Follows along, but holds still while a word is open or someone is reading ahead.
  const touched = useRef(0);
  /** The video went on in the corner, so on return the lines are far from where they were left. */
  const moved = useRef(false);
  useLayoutEffect(() => { if (where === "corner") { moved.current = true; touched.current = 0; } }, [where]);
  useEffect(() => {
    if (picked || current < 0 || Date.now() - touched.current < HOLD_AFTER_SCROLL) return;
    const box = list.current;
    const row = box?.querySelector<HTMLElement>(`[data-line="${current}"]`);
    // Moves only this box. scrollIntoView would also drag the page on a phone.
    if (box && row) box.scrollTo({ top: row.offsetTop - box.clientHeight / 3, behavior: moved.current ? "instant" : "smooth" });
    moved.current = false;
  }, [current, picked, showing]);
  const hold = () => { touched.current = Date.now(); };

  // Bigger letters push every line down. The one being read goes back to where it was on screen.
  const anchor = useRef<{ row: HTMLElement; above: number } | null>(null);
  const resize = (by: number) => {
    const box = list.current;
    const rows = box ? ([...box.children] as HTMLElement[]) : [];
    const isSeen = (r?: HTMLElement) => r && r.offsetTop + r.offsetHeight > box!.scrollTop && r.offsetTop < box!.scrollTop + box!.clientHeight;
    const row = isSeen(rows[current]) ? rows[current] : rows.find(isSeen);
    anchor.current = row ? { row, above: row.offsetTop - box!.scrollTop } : null;
    text.change(by);
  };
  useLayoutEffect(() => {
    if (anchor.current && list.current) list.current.scrollTop = anchor.current.row.offsetTop - anchor.current.above;
    anchor.current = null;
  }, [text.size]);

  const latest = useRef(0);
  /** Whether looking something up is what stopped the video, so closing starts it again. */
  const interrupted = useRef(false);
  const isOpen = useRef(false);
  // Only Japanese runs words together with no space between, so only there can one run across lines.
  const across = automatic && language === "ja";
  /** The word a key opened, so focus can go into what opened and come back to it after. */
  const keyedFrom = useRef<{ word: HTMLElement; line: Element | null; index: number } | null>(null);
  const pick = useCallback<PickInLine>((line, index, from) => {
    // Asked of the player, because a video that still loads after a jump, or after another word was closed, is not playing yet.
    if (!isOpen.current) interrupted.current = controls.wanted();
    isOpen.current = true;
    keyedFrom.current = from ? { word: from, line: from.closest("[data-line], .subtitle"), index } : null;
    controls.pause();
    setPicked({ line, index, text: lines![line]!.text });
    setDefinition({ ready: true, results: null });
    setSaveError(null);
    const request = ++latest.current;
    const text = lines![line]!.text;
    // What leads up to the tap, so a tap on the わ of 使わない finds 使う. Automatic
    // captions break lines mid-word, so the lines before and after count too, with a
    // line break between, since that is often where a word ends as well.
    const after = following(lines!, line, across);
    const words = (text.slice(index) + (after && `\n${after}`)).slice(0, 60);
    const before = ((across && line > 0 ? `${lines![line - 1]!.text}\n` : "") + text.slice(0, index)).slice(-20);
    // A slow answer for an earlier word must not replace the one just tapped.
    api<{ ready: boolean; results: LookupResult[] }>(`lookup?language=${language}&text=${encodeURIComponent(words)}&before=${encodeURIComponent(before)}`).then((r) => { if (request === latest.current) setDefinition(r); }, (err: Error) => { if (request === latest.current) setDefinition({ ready: true, results: null, error: err.message }); });
  }, [lines, language, across, controls]);
  const close = useCallback(() => {
    isOpen.current = false;
    setPicked(null);
    if (interrupted.current) controls.play();
    const from = keyedFrom.current;
    keyedFrom.current = null;
    // Back to the word, unless focus has gone somewhere else on purpose meanwhile.
    if (from) requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const word = from.word.isConnected ? from.word : from.line?.querySelector<HTMLElement>(`[data-index="${from.index}"]`);
      word?.focus({ preventScroll: true });
    });
  }, [controls]);

  const screenFrame = useRef<HTMLDivElement>(null);
  const { full: filled, toggle: toggleFull, exit: exitFull } = useFullScreen(screenFrame, !drawOver, showing);
  const full = showing ? filled : null;
  useEffect(() => { if (!showing) exitFull(); }, [showing, exitFull]);
  // A file chosen a moment ago can arrive while a word is open, which would then be saved with a line it is not from.
  // Not on another page, because closing starts the video again.
  useEffect(() => { if (showing && picked && lines?.[picked.line]?.text !== picked.text) close(); }, [showing, picked, lines, close]);
  const subtitles = useSubtitlePrefs();
  const bigVideo = useBigVideo();
  const available = Boolean(lines?.length);
  // Said for a moment where the subtitles go, since a button that does nothing explains nothing on a phone.
  const [explaining, setExplaining] = useState(false);
  useEffect(() => { if (!explaining) return; const timer = setTimeout(() => setExplaining(false), 3500); return () => clearTimeout(timer); }, [explaining]);
  const toggleSubtitles = useCallback(() => { if (available) subtitles.toggle(); else setExplaining(true); }, [available, subtitles.toggle]);
  // Between lines there is nothing to see get bigger, so the new size says its name for a moment.
  const [sizing, setSizing] = useState(0);
  useEffect(() => { if (!sizing) return; const timer = setTimeout(() => setSizing(0), 1500); return () => clearTimeout(timer); }, [sizing]);
  const cycleSize = useCallback(() => { subtitles.cycleSize(); setSizing(Date.now()); }, [subtitles.cycleSize]);
  const subtitlesUp = Boolean(full && subtitles.on && available);
  /** Tells the styles how tall they are, for the play button to stay clear of them. */
  const measureSubtitles = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const screen = screenFrame.current;
    const watcher = new ResizeObserver(() => screen?.style.setProperty("--subtitles-height", `${el.offsetHeight}px`));
    watcher.observe(el);
    return () => { watcher.disconnect(); screen?.style.removeProperty("--subtitles-height"); };
  }, [screenFrame]);
  const spoken = useLineNow(lines, controls, position, subtitlesUp, playing);
  const lookingUp = Boolean(full && picked);
  const shownLine = lookingUp ? picked!.line : spoken;
  // Missing for a moment when a shorter file has just replaced a longer one.
  const subtitleLine = subtitlesUp ? lines?.[shownLine] : undefined;
  const turned = useCallback(() => Boolean(screenFrame.current && onItsSide(screenFrame.current)), []);

  // The word opens above its line, as near the word as the edges allow. Measured by
  // layout rather than on screen, which is turned on its side in a phone held upright.
  const subtitle = useRef<HTMLParagraphElement>(null);
  const [spot, setSpot] = useState<{ x: number; above: number; under: number; below: boolean } | null>(null);
  const place = useCallback(() => {
    const box = screenFrame.current, line = subtitle.current;
    if (!box || !line) return setSpot(null);
    const word = line.querySelector<HTMLElement>('[data-active="true"]') ?? line;
    const top = offsetIn(line, box).top;
    const under = top + line.offsetHeight;
    setSpot({ x: offsetIn(word, box).left + word.offsetWidth / 2, above: box.clientHeight - top, under, below: box.clientHeight - under >= ROOM_BELOW });
  }, []);
  useLayoutEffect(() => {
    const box = screenFrame.current;
    if (!lookingUp || !drawOver || !box) return;
    place();
    const resized = new ResizeObserver(place);
    resized.observe(box);
    return () => resized.disconnect();
  }, [lookingUp, drawOver, picked, subtitles.size, place]);

  useEffect(() => {
    if (!showing) return;
    const key = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const k = e.key.toLowerCase();
      if (k === "escape" && full) { e.preventDefault(); if (picked) close(); else exitFull(); }
      else if (k === "f") { e.preventDefault(); toggleFull(); }
      else if (k === "c" && full) { e.preventDefault(); toggleSubtitles(); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [showing, full, picked, close, exitFull, toggleFull, toggleSubtitles]);

  const screenState: ScreenState = { full, toggle: toggleFull, lookingUp, subtitles: { ...subtitles, toggle: toggleSubtitles, cycleSize, available } };

  const frame = useRef<HTMLDivElement>(null);
  const followSheet = useCallback((pulled: number | "away") => {
    const el = frame.current;
    if (!el) return;
    el.toggleAttribute("data-leaving", pulled === "away");
    el.toggleAttribute("data-pulled", typeof pulled === "number" && pulled > 0);
    if (typeof pulled === "number") el.style.setProperty("--pulled", `${pulled}px`);
  }, []);

  // A sheet makes the transcript shorter, which can hide the line it is about.
  const lineNow = useRef(current);
  lineNow.current = current;
  const hasPanel = Boolean(panel);
  useEffect(() => {
    const box = list.current;
    const about = picked ? picked.line : hasPanel ? lineNow.current : -1;
    const row = about < 0 ? null : box?.querySelector<HTMLElement>(`[data-line="${about}"]`);
    if (!box || !row) return;
    const hidden = () => row.offsetTop + row.offsetHeight - box.scrollTop - box.clientHeight;
    const above = row.offsetTop - box.scrollTop;
    if (above < 0 || row.offsetHeight > box.clientHeight || hidden() >= row.offsetHeight) {
      box.scrollTo({ top: row.offsetTop - 4, behavior: "smooth" });
      return;
    }
    // Pushed up by the sheet as it rises, instead of scrolled there afterward.
    const push = new ResizeObserver(() => { const by = hidden(); if (by > 0) box.scrollTop += by + 4; });
    push.observe(box);
    return () => push.disconnect();
  }, [picked, hasPanel]);

  // Pressing play on the video itself means the same as closing.
  const stopped = useRef(true);
  useEffect(() => {
    if (!playing) stopped.current = true;
    else if (stopped.current) { stopped.current = false; if (isOpen.current) close(); interrupted.current = false; }
  }, [playing, close]);

  /** Shown at once, and put back if the server did not take it. */
  const toggleMark = async (word: KnownWord) => {
    const set = (plain: boolean) => changeKnown((all) => all.map((k) => (k.word === word.word && k.reading === word.reading ? { ...k, plain } : k)));
    setSaveError(null);
    set(!word.plain);
    try {
      await api(`words/${word.ids[0]}/highlight`, { body: { on: Boolean(word.plain) } });
    } catch (err) {
      set(Boolean(word.plain));
      setSaveError((err as Error).message);
    }
  };
  const saving = useRef(new Set<number>());
  const toggleSaved = async (r: LookupResult) => {
    // A second tap while the first is on its way would undo it, or do it twice.
    if (saving.current.has(r.id)) return;
    saving.current.add(r.id);
    setSaveError(null);
    const before = known.find((k) => sameWord(k, r));
    try {
      if (before) {
        await Promise.all(before.ids.map((id) => api(`words/${id}`, { method: "DELETE" }).catch((err: ApiError) => { if (err.status !== 404) throw err; })));
        changeKnown((all) => all.filter((k) => k.word !== before.word || k.reading !== before.reading));
        return;
      }
      const line = lines![picked!.line]!;
      // A word that began on the line before or ends on the next takes that line along, so the card has all of it.
      const back = r.back ?? 0;
      const runsOn = picked!.index - back + r.matched.length > line.text.length;
      const beganBefore = picked!.index < back && picked!.line > 0;
      const after = runsOn ? following(lines!, picked!.line, across) : "";
      const sentence = (beganBefore ? lines![picked!.line - 1]!.text : "") + line.text + after;
      const heard_at = heard && { ...heard, ...whenSaid(lines!, picked!.line - Number(beganBefore), picked!.line + Number(after !== ""), language) };
      const meaning = r.senses.slice(0, 3).map((s) => s.glosses.join("; ")).join("\n");
      const { id } = await api<{ id: string }>("words", { body: { language, word: r.word, reading: r.reading, meaning, sentence, matched: r.matched, ...cite(line), heard_at, deck: decks.deck } });
      changeKnown((all) => [...all, { ids: [id], word: r.word, reading: r.reading, kana: writtenInKana(r.matched), pos: r.senses.flatMap((s) => s.pos), forms: [], videos: thisVideo ? [thisVideo] : [] }]);
      // The rules for Japanese are here already. For the rest, only the server knows the other forms of a word.
      if (language !== "ja") loadKnown();
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      saving.current.delete(r.id);
    }
  };

  useEffect(() => {
    if (!picked || !keyedFrom.current) return;
    const target = frame.current?.querySelector<HTMLElement>(full ? ".screen-lookup-close" : ".sheet-close");
    target?.focus({ preventScroll: true });
  }, [picked, full]);

  const best = definition.results?.[0];
  const matched = useMemo((): [number, number] | null => {
    const text = picked && best && lines?.[picked.line]?.text;
    if (!text) return null;
    // The word can begin on the line before or end on the next. Only the part on this line is marked.
    const back = best.back ?? 0;
    const earlier = picked.index < back ? (lines[picked.line - 1]?.text ?? "") : "";
    const range = matchedRange(earlier + text + following(lines, picked.line, across), earlier.length + picked.index - back, best.matched);
    if (!range) return null;
    const [from, to] = [Math.max(range[0], earlier.length) - earlier.length, Math.min(range[1], earlier.length + text.length) - earlier.length];
    return to > from ? [from, to] : null;
  }, [picked, best, lines, across]);
  // A new element for each word, so it always starts at the top.
  const word = picked && (
    <div key={`${picked.line}/${picked.index}`}>
      {decks.chosen && definition.results?.length ? <DeckPicker apps={decks.apps} chosen={decks.chosen} onChoose={decks.choose} /> : null}
      {saveError && <Notice tone="error">{saveError}</Notice>}
      <Definition {...definition} language={language} known={known} onSave={(r) => void toggleSaved(r)} onMark={(k) => void toggleMark(k)} below={Boolean(decks.chosen && definition.results?.length)} />
    </div>
  );
  const subtitleText = explaining
    ? <p className="subtitle"><OnBackground>{lines === undefined ? "Still getting the subtitles" : `No ${languageName(language)} subtitles for this video yet`}</OnBackground></p>
    : subtitleLine
      ? <Subtitle ref={subtitle} line={subtitleLine} number={shownLine} picked={picked?.line === shownLine ? picked.index : null} matched={matched} segmenter={segmenter} marker={marker} lookup={canLookUp} language={language} onPick={pick} turned={turned} />
      : sizing && subtitlesUp
        ? <p className="subtitle"><OnBackground>{subtitles.sizeName[0]!.toUpperCase() + subtitles.sizeName.slice(1)}</OnBackground></p>
        : null;

  return (
    <ScreenContext.Provider value={screenState}>
    <div ref={frame} className="watch" data-lookup={(picked && !full) || panel ? true : undefined} data-big={bigVideo.big || undefined}>
      <div className="watch-main">
        {/* Keeps the video's place in the page while it fills the screen, for it to come back to. */}
        <div className="screen-place">
          <div
            ref={screenFrame} className="screen" data-full={full ?? undefined} data-over={drawOver || undefined} data-side={!overlay || undefined} data-lines={(subtitles.on && available) || undefined} data-low={(playing || lookingUp) || undefined} data-corner={where === "corner" || undefined} data-elsewhere={corner.elsewhere || undefined}
            style={{ "--subtitle": `${subtitles.size}cqmin`, ...(spot ? { "--x": `${spot.x}px`, "--above": `${spot.above}px`, "--under": `${spot.under}px` } : null) } as React.CSSProperties}
          >
            {video}
            {overlay}
            {lookingUp && <div className="screen-dismiss" onClick={close} />}
            {full && (drawOver ? subtitleText : subtitlesUp || explaining) && <div ref={measureSubtitles} className="subtitles">{subtitleText}</div>}
            {where === "corner" && (
              <>
                {drawOver && <Link href={corner.href} className="corner-picture" aria-hidden tabIndex={-1} />}
                <div className="corner-row">
                  <Link href={corner.href} className="corner-title">{corner.title}</Link>
                  <button type="button" className="round" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"} onClick={() => { if (controls.wanted()) controls.pause(); else controls.play(); }}><Icon d={playing ? ICON.pause : ICON.play} size={22} /></button>
                  <button type="button" className="round" aria-label="Close" title="Close" onClick={closeCorner}><Icon d={ICON.cross} size={20} /></button>
                </div>
              </>
            )}
            {full && !overlay && (
              <div className="screen-side">
                <button type="button" className="round" aria-label="Leave full screen" title="Leave full screen" onClick={() => exitFull()}><FullScreenIcon full /></button>
                <span style={{ flex: 1 }} />
                {subtitles.on && available && <button type="button" className="round" aria-label={`Subtitle size: ${subtitles.sizeName}`} title="Subtitle size" onClick={cycleSize} style={{ fontSize: 15 }}>Aa</button>}
                <button type="button" className="round" aria-label="Subtitles" title="Subtitles" aria-pressed={subtitles.on && available} onClick={toggleSubtitles}><SubtitlesIcon on={subtitles.on && available} /></button>
              </div>
            )}
            {lookingUp && (
              <div className="screen-lookup" role="dialog" aria-label="Dictionary" data-below={(drawOver && spot?.below) || undefined}>
                <button type="button" className="round screen-lookup-close" aria-label="Close" title="Close" onClick={close}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
                {word}
              </div>
            )}
          </div>
        </div>
        <div className="about">{about}</div>
        {picked && !full && (
          <BottomSheet label="Dictionary" about={`${picked.line}/${picked.index}`} onSlide={followSheet} onClose={close}>
            {word}
          </BottomSheet>
        )}
        {!picked && panel && <BottomSheet label={panel.label} onSlide={followSheet} onClose={panel.onClose}>{panel.content}</BottomSheet>}
      </div>
      <Card style={{ padding: "var(--inside, 6px 4px 4px 8px)", borderWidth: "var(--border, 1px)", borderRadius: `var(--round, ${R.card}px)` }}>
        <div className="transcript-head">
          {/* The note goes under the title when the buttons need the room. */}
          <div className="transcript-title">
            <h2 style={{ fontSize: 16 }}>Transcript</h2>
            {note && <span style={{ fontSize: 13, color: C.muted }}>{note}</span>}
          </div>
          <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", flex: "none" }}>
            {tools}
            {marked.length > 0 && lines && (
              <button type="button" className="round" aria-label="Highlight saved words" title="Highlight saved words" aria-pressed={marks} onClick={toggleMarks}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 11l7.5-7.5a1.8 1.8 0 0 1 2.5 0l1.5 1.5a1.8 1.8 0 0 1 0 2.5L13 15M9 11l4 4M9 11l-1.5 3.5 2 2L13 15" /><path className="marker-line" d="M4 21h16" /></svg>
              </button>
            )}
            {/* One control in two halves, so the two letters read as a pair and not as stray text. */}
            <span className="text-size" role="group" aria-label="Text size">
              <button type="button" aria-label="Smaller text" title="Smaller text" disabled={text.smallest} onClick={() => resize(-1)} style={{ fontSize: 13 }}>A</button>
              <button type="button" aria-label="Larger text" title="Larger text" disabled={text.largest} onClick={() => resize(1)} style={{ fontSize: 19 }}>A</button>
            </span>
            <button type="button" className="round when-upright" aria-label="Maximize video" title="Maximize video" aria-pressed={bigVideo.big} onClick={bigVideo.toggle}>
              <span key={String(bigVideo.big)} className={bigVideo.pressed ? "pop-in" : undefined} style={{ display: "grid" }}><BigVideoIcon big={bigVideo.big} /></span>
            </button>
          </span>
        </div>
        {lines === undefined ? <Filling label="Getting the transcript" /> : lines === null ? <div style={{ padding: "4px 8px 8px" }}><Quiet>{missing}</Quiet></div> : (
          <ul ref={list} className="transcript" style={{ position: "relative", "--size": `${text.size}px`, "--time": (lines.at(-1)?.start ?? 0) < 3600 ? "40px" : "52px" } as React.CSSProperties} onTouchMove={hold} onWheel={hold}>
            {lines.map((l, i) => <TranscriptLine key={i} line={l} number={i} current={i === current} picked={picked?.line === i ? picked : null} matched={picked?.line === i ? matched : null} segmenter={segmenter} marker={marker} lookup={canLookUp} language={language} onSeek={controls.seek} onPick={pick} />)}
          </ul>
        )}
      </Card>
    </div>
    </ScreenContext.Provider>
  );
}
