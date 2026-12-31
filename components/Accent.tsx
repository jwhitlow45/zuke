"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { accentKind, HAS_MARKS, lettersOf } from "@/lib/accents";
import type { LookupResult } from "@/lib/dictionary";
import { heights } from "@/lib/pitch";
import { syllables, TONE_LINES, type Syllable } from "@/lib/tones";
import { keepText, textOf } from "./kept";
import { Readings } from "./ui";

/** How a word is said, drawn onto it or onto its reading: the lines of a pitch accent, a mark or a line where the stress is, or the contours of its tones. */

/** What is drawn on a word that was looked up. `pitch` and `tones` go on the reading where there is one, `said` always on the word. */
export type Said = { pitch: Record<string, number> } | { said: string } | { before: string; tones: Syllable[]; after: string };

/** 學生 xuéshēng, the reading of 学生. What stands around the syllables stays as it is. */
const READING = /^(\p{Script=Han}*\s*)([^(]+?)(\s*\(.*)?$/u;

export function saidOf({ word, reading, pitch, said }: LookupResult, language: string): Said | null {
  if (pitch) return { pitch };
  if (said) return { said };
  if (accentKind(language) !== "tones") return null;
  const [, before = "", spoken = "", after = ""] = language === "vi" ? [, "", word, ""] : READING.exec(reading ?? "") ?? [];
  const tones = syllables(before.trim() || word, spoken, language);
  return tones && { before, tones, after };
}

/** Which word on a card says what is drawn on it. On a tap, and by itself for the first one of its kind somebody ever sees. */
export function useAccentNote(results: LookupResult[] | null, language: string): [of: number | null, toggle: (id: number) => void] {
  const [of, setOf] = useState<number | null>(null);
  const first = results?.[0];
  useEffect(() => {
    const told = `zuke-${accentKind(language)}-told`;
    if (!first || !saidOf(first, language) || textOf(told)) return;
    keepText(told, "1");
    setOf(first.id);
  }, [first, language]);
  return [of, (id) => setOf(of === id ? null : id)];
}

/** Kana with a line over what is said high and a hook where the voice falls. */
const Pitch = ({ kana, pitch }: { kana: string; pitch: Record<string, number> }) => kana.split("、").map((one, i, all) => {
  const fall = pitch[one];
  const { low, high, after } = fall === undefined ? { low: one, high: "", after: "" } : heights(one, fall);
  return <span key={one}>{low}{high && <span className="high" data-falls={fall ? "" : undefined}>{high}</span>}{after}{i < all.length - 1 && "、"}</span>;
});

const Contours = ({ tones }: { tones: Syllable[] }) => tones.map(({ text, tone }, i) => tone
  ? <span key={i} className="tone">{text}<svg viewBox="0 0 10 10" preserveAspectRatio="none" aria-hidden><path d={TONE_LINES[tone.line]} vectorEffect="non-scaling-stroke" /></svg></span>
  : <Fragment key={i}>{text}</Fragment>);

/** The word and its reading, whichever of them it is drawn on. That one is a button for what it means. */
export function Word({ result: { word, reading }, said, language, open, onToggle }: { result: LookupResult; said: Said | null; language: string; open: boolean; onToggle: () => void }) {
  const button = (of: string, drawn: ReactNode) => <button type="button" className="said" aria-expanded={open} aria-label={`${of}, how it is said`} onClick={onToggle}>{drawn}</button>;
  const isOver = !reading || (said !== null && "said" in said) || language === "vi";
  const drawn = said && ("pitch" in said ? button(reading ?? word, <Pitch kana={reading ?? word} pitch={said.pitch} />)
    : "said" in said ? button(word, <span>{lettersOf(said.said, language).map((l, i) => <span key={i} className={l.mark ? "stressed" : l.under ? "stressed-line" : undefined}>{l.text}</span>)}</span>)
      : button(reading ?? word, <span>{said.before}<Contours tones={said.tones} />{said.after}</span>));
  // The reading of a Russian word is the word with its stress, which is on it already.
  const rest = reading && !(said && "said" in said && reading.normalize("NFC") === said.said.normalize("NFC")) ? reading : null;
  return (
    <div className="word-head" lang={language}>
      <strong style={{ fontSize: 24, lineHeight: 1.25, letterSpacing: 0 }}>{isOver && drawn ? drawn : word}</strong>
      {rest && <span style={{ fontSize: 16 }}>{!isOver && drawn ? drawn : <Readings of={rest} />}</span>}
    </div>
  );
}

const means = (kana: string, fall: number) =>
  `high under the\u00a0line, ${fall === 0 ? "and it stays\u00a0high" : heights(kana, fall).after ? "then it\u00a0drops" : "what follows is\u00a0low"}`;

/** What the marks of dictionaries say besides which vowel is stressed. */
const MARKS: Record<string, Record<string, string>> = {
  hr: { "\u030F": "short and falling", "\u0300": "short and rising", "\u0311": "long and falling", "\u0301": "long and rising" },
  lt: { "\u0300": "short", "\u0301": "long and falling", "\u0303": "long and rising" },
};

function stressNote(said: string, language: string): string {
  if (!HAS_MARKS.has(language)) return `Stress on the underlined\u00a0vowel.`;
  const names = MARKS[language === "sr" ? "hr" : language] ?? {}, how = [...said.normalize("NFD")].map((c) => names[c]).find(Boolean);
  return `Stress on the marked\u00a0vowel${how ? `, ${how}` : ""}. Everyday spelling leaves the mark\u00a0out.`;
}

export function AccentNote({ said, language }: { said: Said; language: string }) {
  if ("said" in said) return <p className="said-note">{stressNote(said.said, language)}</p>;
  if ("tones" in said) return <p className="said-note">{language === "vi" ? "Tones in\u00a0Hanoi" : "Tones"}: {said.tones.flatMap(({ tone }) => tone ?? []).map(({ name, as }, i) => <Fragment key={i}>{i > 0 && ", "}<span lang={language === "vi" ? "vi" : undefined}>{name}</span>{as && <> (said as{"\u00a0"}{as}{"\u00a0"}here)</>}</Fragment>)}.</p>;
  const all = Object.entries(said.pitch).map(([kana, fall]) => ({ kana, text: means(kana, fall) }));
  const same = all.every((p) => p.text === all[0]!.text);
  return <p className="said-note">Tokyo{"\u00a0"}pitch: {same ? all[0]!.text : all.map((p, i) => <Fragment key={p.kana}>{i > 0 && "; "}<span lang={language}>{p.kana}</span> {p.text}</Fragment>)}.</p>;
}
