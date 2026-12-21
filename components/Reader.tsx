"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { LookupResult } from "@/lib/dictionary";
import { clock } from "@/lib/format";
import { markerFor, sameWord, writtenInKana, type KnownWord, type Marker, type Part } from "@/lib/known";
import { hasDictionary, usesLatinScript } from "@/lib/languages";
import { C } from "@/lib/theme";
import type { Line } from "@/lib/transcripts";
import { api, type ApiError } from "./api";
import { BottomSheet } from "./BottomSheet";
import { Filling, Quiet, Soon } from "./Lively";
import { useShown } from "./Stage";
import { Card, Empty, Notice } from "./ui";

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

type Picked = { line: number; index: number };

/** A finger often lands beside a short word, so anywhere on a line counts as the word closest to it. */
function nearestWord(e: MouseEvent<HTMLElement>): HTMLElement | null {
  const hit = (e.target as HTMLElement).closest<HTMLElement>(".word");
  if (hit) return hit;
  let best: { word: HTMLElement; far: number } | null = null;
  for (const word of e.currentTarget.querySelectorAll<HTMLElement>(".word")) {
    for (const r of word.getClientRects()) {
      const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
      const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
      // Another row of text is further away than another word on the same one.
      const far = dx + dy * 3;
      if (!best || far < best.far) best = { word, far };
    }
  }
  return best && best.far < 40 ? best.word : null;
}

const TranscriptLine = memo(function TranscriptLine({ line, number, current, picked, segmenter, marker, onSeek, onPick, lookup, language }: {
  line: Line; number: number; current: boolean; picked: Picked | null; segmenter: Intl.Segmenter | null; marker: Marker | null; lookup: boolean; language: string;
  onSeek: (seconds: number, line: number) => void; onPick: (line: number, index: number) => void;
}) {
  const split = useMemo(() => words(line.text, language, segmenter), [line.text, language, segmenter]);
  const parts = useMemo(() => (marker ? marker(line.text, split) : split) as ReturnType<Marker>, [line.text, split, marker]);
  return (
    <li data-line={number} data-current={current || undefined} className="line">
      <button type="button" onClick={() => onSeek(line.start, number)} aria-label={`Play from ${clock(line.start)}`}>{clock(line.start)}</button>
      <p lang={language} onClick={lookup ? (e) => { const word = nearestWord(e); if (word) onPick(number, Number(word.dataset.index)); } : undefined}>
        {lookup
          ? parts.map((p) =>
              p.isWord ? (
                <span key={p.index} role="button" tabIndex={0} className="word" data-saved={p.saved || undefined} data-index={p.index} data-active={picked?.index === p.index} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(number, p.index); } }}>
                  {p.text}
                </span>
              ) : (
                <span key={p.index} data-saved={p.saved || undefined}>{p.text}</span>
              ),
            )
          : line.text}
      </p>
    </li>
  );
});

const POS: Record<string, string> = {
  // JMdict, for Japanese.
  n: "noun", pn: "pronoun", "adj-i": "い adjective", "adj-na": "な adjective", "adj-no": "の adjective", adv: "adverb", prt: "particle", conj: "conjunction", int: "interjection", exp: "expression", vs: "する verb", ctr: "counter", aux: "auxiliary", "aux-v": "auxiliary verb", pref: "prefix", suf: "suffix", num: "number", vt: "transitive", vi: "intransitive", vk: "irregular verb", cop: "copula",
  // Wiktionary, for the rest.
  v: "verb", vr: "reflexive", vdt: "takes two objects", adj: "adjective", name: "name", pron: "pronoun", det: "determiner", artic: "article", prep: "preposition", postp: "postposition", intj: "interjection", counter: "counter",
  phrase: "phrase", idio: "idiom", prov: "proverb", char: "character", masc: "masculine", fem: "feminine", neut: "neuter", common: "common gender", pl: "plural", animate: "animate", inanim: "inanimate", impf: "imperfective", pf: "perfective", contr: "contraction", abbv: "abbreviation",
};
const posName = (p: string) => POS[p] ?? (p.startsWith("v1") ? "ichidan verb" : p.startsWith("v5") ? "godan verb" : p.startsWith("vs-") ? "irregular verb" : null);
const NOTES: Record<string, string> = { uk: "usually written in kana", col: "colloquial", sl: "slang", arch: "archaic", hon: "honorific", hum: "humble", pol: "polite", vulg: "vulgar", derog: "derogatory", abbr: "abbreviation", fam: "familiar", fem: "feminine", male: "masculine", dated: "dated", form: "formal", obs: "obsolete", rare: "rare", "on-mim": "onomatopoeia", id: "idiom", net: "internet slang", chn: "children's language" };

/** The best match comes first in full view. Everything else is a scroll away. */
function Definition({ results, ready, error, language, known, onSave }: { results: LookupResult[] | null; ready: boolean; error?: string; language: string; known: KnownWord[]; onSave: (result: LookupResult) => void }) {
  // Removing also forgets the sentences it was saved from earlier, so that takes a second tap.
  const [removing, setRemoving] = useState<number | null>(null);
  if (error) return <div style={{ paddingRight: 48 }}><Notice tone="error">{error}</Notice></div>;
  if (!ready) return <Filling size={56} label="The dictionary is still downloading. It takes about a minute the first time." />;
  if (!results) return <Soon><Filling size={56} label="Looking it up" /></Soon>;
  if (results.length === 0) return <Empty>Not in the dictionary. Names often are not.</Empty>;
  return (
    <ol style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
      {results.map((r, first) => { const saved = known.some((k) => sameWord(k, r)); return (
        <li key={r.id} style={first ? { borderTop: `1px solid ${C.line}`, paddingTop: 8 } : undefined}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 40, paddingRight: first ? 0 : 48 }}>
            <strong lang={language} style={{ fontSize: 24, lineHeight: 1.25, letterSpacing: 0, flex: "none", maxWidth: "60%", overflowWrap: "anywhere" }}>{r.word}</strong>
            {r.reading && <span lang={language} className="one-line" style={{ fontSize: 16, color: C.muted }}>{r.reading}</span>}
            <button type="button" className="button small" aria-pressed={saved} onClick={() => { const ask = saved && removing !== r.id; setRemoving(ask ? r.id : null); if (!ask) onSave(r); }} style={{ marginLeft: "auto", flex: "none", minWidth: 74, ...(saved ? { color: removing === r.id ? C.danger : C.good } : null) }}>{!saved ? "Save" : removing === r.id ? "Remove?" : "Saved"}</button>
          </div>
          {r.steps.length > 0 && <p style={{ fontSize: 13, color: C.muted }}><span lang={language}>{r.matched}</span>: {r.steps.join(", ")}</p>}
          <ol style={{ listStyle: "decimal", paddingLeft: 20, marginTop: 2, display: "grid", gap: 3, lineHeight: 1.4 }}>
            {r.senses.slice(0, 6).map((s, i) => (
              <li key={i}>
                {s.glosses.join("; ")} <span style={{ fontSize: 13, color: C.muted }}>{[...new Set([...s.pos.map(posName), ...s.notes.map((n) => NOTES[n] ?? (n.length > 6 ? n : null))])].filter(Boolean).join(", ")}</span>
              </li>
            ))}
          </ol>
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

/** Every saved word of this language, and whether to mark them. */
function useKnownWords(language: string) {
  const [known, setKnown] = useState<KnownWord[]>([]);
  const [marks, setMarks] = useState(true);
  useEffect(() => setMarks(localStorage.getItem(MARKS_KEY) !== "off"), []);
  const latest = useRef(0);
  /** Changes the list here at once. An answer still on its way would bring the old one back, so it no longer counts. */
  const change = useCallback((to: (known: KnownWord[]) => KnownWord[]) => { latest.current++; setKnown(to); }, []);
  const load = useCallback(() => {
    const request = ++latest.current;
    // Only decoration depends on it, so a failure is not worth a message.
    api<{ words: KnownWord[] }>(`words?language=${language}`).then((r) => { if (request === latest.current) setKnown(r.words); }, () => {});
  }, [language]);
  // Again on every return to the video, because words can be removed on another page meanwhile.
  const shown = useShown();
  useEffect(() => { if (shown && hasDictionary(language)) load(); }, [shown, language, load]);
  const toggleMarks = () => setMarks((on) => { localStorage.setItem(MARKS_KEY, on ? "off" : "on"); return !on; });
  return { known, change, load, marks, toggleMarks };
}

const HOLD_AFTER_SCROLL = 5000;

/** `line` is the number of the line that was tapped, when that is what moved the video. */
export type Controls = { seek(seconds: number, line?: number): void; play(): void; pause(): void };

export function Reader({ video, about, tools, panel, lines, missing, note, language, position, playing, controls, cite }: {
  video: ReactNode; about: ReactNode;
  /** Extra buttons beside the transcript's title. */
  tools?: ReactNode;
  /** A sheet of the player's own. An open word goes in front of it. */
  panel?: { label: string; content: ReactNode; onClose: () => void } | null;
  /** Undefined while loading, null when there is none. */
  lines: Line[] | null | undefined; missing: ReactNode; note?: string;
  language: string; position: number; playing: boolean; controls: Controls;
  /** What a saved word remembers about where it came from. */
  cite: (line: Line) => { title: string; url: string | null; image_url: string | null };
}) {
  const list = useRef<HTMLUListElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [definition, setDefinition] = useState<{ ready: boolean; results: LookupResult[] | null; error?: string }>({ ready: true, results: null });
  const [saveError, setSaveError] = useState<string | null>(null);
  const text = useTextSize();
  const canLookUp = hasDictionary(language);
  const { known, change: changeKnown, load: loadKnown, marks, toggleMarks } = useKnownWords(language);
  const marker = useMemo(() => (marks && known.length ? markerFor(known, language) : null), [marks, known, language]);
  const segmenter = useMemo(() => (typeof Intl.Segmenter === "function" ? new Intl.Segmenter(language, { granularity: "word" }) : null), [language]);
  const current = lines ? lines.findLastIndex((l) => l.start <= position + 0.15) : -1;

  // Follows along, but holds still while a word is open or someone is reading ahead.
  const touched = useRef(0);
  useEffect(() => {
    if (picked || current < 0 || Date.now() - touched.current < HOLD_AFTER_SCROLL) return;
    const box = list.current;
    const row = box?.querySelector<HTMLElement>(`[data-line="${current}"]`);
    // Moves only this box. scrollIntoView would also drag the page on a phone.
    if (box && row) box.scrollTo({ top: row.offsetTop - box.clientHeight / 3, behavior: "smooth" });
  }, [current, picked]);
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
  const isPlaying = useRef(playing);
  isPlaying.current = playing;
  /** Whether looking something up is what stopped the video, so closing starts it again. */
  const interrupted = useRef(false);
  const isOpen = useRef(false);
  const pick = useCallback((line: number, index: number) => {
    // Still true when a word was closed a moment ago and the video has not started again yet.
    if (!isOpen.current) interrupted.current ||= isPlaying.current;
    isOpen.current = true;
    controls.pause();
    setPicked({ line, index });
    setDefinition({ ready: true, results: null });
    setSaveError(null);
    const request = ++latest.current;
    const words = lines![line]!.text.slice(index, index + 60);
    // A slow answer for an earlier word must not replace the one just tapped.
    api<{ ready: boolean; results: LookupResult[] }>(`lookup?language=${language}&text=${encodeURIComponent(words)}`).then((r) => { if (request === latest.current) setDefinition(r); }, (err: Error) => { if (request === latest.current) setDefinition({ ready: true, results: null, error: err.message }); });
  }, [lines, language, controls]);
  const close = useCallback(() => {
    isOpen.current = false;
    setPicked(null);
    if (interrupted.current) controls.play();
  }, [controls]);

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
      const meaning = r.senses.slice(0, 3).map((s) => s.glosses.join("; ")).join("\n");
      const { id } = await api<{ id: string }>("words", { body: { language, word: r.word, reading: r.reading, meaning, sentence: line.text, matched: r.matched, ...cite(line) } });
      changeKnown((all) => [...all, { ids: [id], word: r.word, reading: r.reading, kana: writtenInKana(r.matched), pos: r.senses.flatMap((s) => s.pos), forms: [] }]);
      // The rules for Japanese are here already. For the rest, only the server knows the other forms of a word.
      if (language !== "ja") loadKnown();
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      saving.current.delete(r.id);
    }
  };

  return (
    <div ref={frame} className="watch" data-lookup={picked || panel ? true : undefined}>
      <div className="watch-main">
        {video}
        <div className="about">{about}</div>
        {picked && (
          <BottomSheet label="Dictionary" about={`${picked.line}/${picked.index}`} onSlide={followSheet} onClose={close}>
            {/* A new element for each word, so it always starts at the top. */}
            <div key={`${picked.line}/${picked.index}`}>
              {saveError && <Notice tone="error">{saveError}</Notice>}
              <Definition {...definition} language={language} known={known} onSave={(r) => void toggleSaved(r)} />
            </div>
          </BottomSheet>
        )}
        {!picked && panel && <BottomSheet label={panel.label} onSlide={followSheet} onClose={panel.onClose}>{panel.content}</BottomSheet>}
      </div>
      <Card style={{ padding: "6px 4px 4px 8px" }}>
        <div className="transcript-head">
          <h2 style={{ fontSize: 16 }}>Transcript</h2>
          {note && <span style={{ fontSize: 13, color: C.muted }}>{note}</span>}
          <span style={{ marginLeft: "auto", display: "flex", alignItems: "center" }}>
            {tools}
            {known.length > 0 && lines && (
              <button type="button" className="round" aria-label="Highlight saved words" title="Highlight saved words" aria-pressed={marks} onClick={toggleMarks}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 11l7.5-7.5a1.8 1.8 0 0 1 2.5 0l1.5 1.5a1.8 1.8 0 0 1 0 2.5L13 15M9 11l4 4M9 11l-1.5 3.5 2 2L13 15" /><path className="marker-line" d="M4 21h16" /></svg>
              </button>
            )}
            <button type="button" className="round" aria-label="Smaller text" disabled={text.smallest} onClick={() => resize(-1)} style={{ fontSize: 14 }}>A</button>
            <button type="button" className="round" aria-label="Larger text" disabled={text.largest} onClick={() => resize(1)} style={{ fontSize: 21 }}>A</button>
          </span>
        </div>
        {lines === undefined ? <Filling label="Getting the transcript" /> : lines === null ? <div style={{ padding: "4px 8px 8px" }}><Quiet>{missing}</Quiet></div> : (
          <ul ref={list} className="transcript" style={{ position: "relative", "--size": `${text.size}px`, "--time": (lines.at(-1)?.start ?? 0) < 3600 ? "40px" : "52px" } as React.CSSProperties} onTouchMove={hold} onWheel={hold}>
            {lines.map((l, i) => <TranscriptLine key={i} line={l} number={i} current={i === current} picked={picked?.line === i ? picked : null} segmenter={segmenter} marker={marker} lookup={canLookUp} language={language} onSeek={controls.seek} onPick={pick} />)}
          </ul>
        )}
      </Card>
    </div>
  );
}
