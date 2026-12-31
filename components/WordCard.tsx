"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DeckChoice } from "@/lib/decks";
import { deckLabel } from "@/lib/deckTree";
import type { LookupResult, Name } from "@/lib/dictionary";
import { sameWord, type KnownWord } from "@/lib/known";
import { hasDictionary } from "@/lib/languages";
import { senseLabels } from "@/lib/senses";
import { C } from "@/lib/theme";
import { Aloud } from "./Aloud";
import { api } from "./api";
import { Conjugated } from "./Conjugated";
import { ConjugationTable, TableButton } from "./ConjugationTable";
import { ICON } from "./Icon";
import { useKeptSwitch } from "./kept";
import { Filling, Soon } from "./Lively";
import { AudioButton, audioNote, MarkButton } from "./MarkButton";
import { AccentNote, saidOf, useAccentNote, Word } from "./Accent";
import { say } from "./say";
import { useShown } from "./Stage";
import { Tool } from "./Tools";
import { Empty, Notice } from "./ui";
import { Unfold } from "./Unfold";

/** What opens when a word is tapped, and what it needs to know: which words are saved, and where a new one goes. */

/** Kept clear at the top right for a close button. A sheet closed by a swipe, or a card closed by a tap beside it, has none, and says so in its styles. */
const CLOSE_ROOM = "var(--close-room, 48px)";

/** A bookmark, filled in the color saved words have in the transcript. `sure` when the next tap removes the word. */
export function SaveButton({ saved, sure, onClick }: { saved: boolean; sure: boolean; onClick: () => void }) {
  const label = !saved ? "Save" : sure ? "Remove?" : "Saved";
  return <Tool name={label} icon={saved && sure ? ICON.check : ICON.save} size={22} weight={2} className={saved && sure ? "save-button armed" : "save-button"} aria-pressed={saved} onClick={onClick} />;
}

/** What a second tap takes away. A card can have years of reviews. */
export const removes = (apps: string[]) => `Tap again to remove the word${apps.length === 0 ? "" : apps.length === 1 ? ` and its ${apps[0]}\u00a0card` : ` and its cards in ${new Intl.ListFormat("en").format(apps)}`}.`;

/** How a name is read. The same kanji are read in many ways, so where it is not certain these are the likeliest, the most usual first. */
function ReadAs({ name: { readings, sure }, language }: { name: Name; language: string }) {
  if (!readings) return null;
  return <>, {sure ? "read" : "maybe\u00a0read"} {readings.map((r, i) => { const last = i > 0 && i === readings.length - 1; return <Fragment key={r}>{last ? " " : i > 0 && ", "}<span style={{ whiteSpace: "nowrap" }}>{last && "or "}<span lang={language}>{r}</span></span></Fragment>; })}</>;
}

/** The best match comes first in full view. Everything else is a scroll away. */
export function Definition({ results, name, ready, error, language, known, onSave, onMark, onAudio, below = false }: {
  results: LookupResult[] | null; name?: Name; ready: boolean; error?: string; language: string; known: KnownWord[]; onSave: (result: LookupResult) => void; onMark: (word: KnownWord) => void; onAudio: (word: KnownWord) => void;
  /** Whether something above takes the line beside the close button. */
  below?: boolean;
}) {
  // Removing also forgets the sentences it was saved from earlier, so that takes a second tap.
  const [removing, setRemoving] = useState<number | null>(null);
  /** The word whose audio was turned on or off last. */
  const [heard, setHeard] = useState<number | null>(null);
  /** The word whose conjugation table was opened last. Closed, it stays until it has folded away. */
  const [table, setTable] = useState<number | null>(null);
  const [explained, explain] = useAccentNote(results, language);
  useEffect(() => {
    if (!results) return;
    const best = results[0], word = best?.word ?? name?.matched;
    if (!word) return say("Not in the dictionary.");
    const reading = best ? best.reading : name?.readings?.[0];
    say({ text: [word, reading].filter(Boolean).join(", "), lang: language }, `: ${best ? best.senses[0]?.glosses.join(", ") : "likely a name"}`);
  }, [results, name, language]);
  if (error) return <div style={{ paddingRight: CLOSE_ROOM }}><Notice tone="error">{error}</Notice></div>;
  if (!ready) return <Filling size={56} label="The dictionary is still downloading. It takes about a minute the first time." />;
  if (!results) return <Soon><Filling size={56} label="Looking it up" /></Soon>;
  if (results.length === 0 && name) return (
    <div className="word-head" style={{ alignContent: "center", minHeight: 40, paddingRight: below ? 0 : CLOSE_ROOM }}>
      <strong lang={language} style={{ fontSize: 24, lineHeight: 1.25, letterSpacing: 0 }}>{name.matched}</strong>
      <span style={{ fontSize: 15 }}>Likely a{"\u00a0"}name<ReadAs name={name} language={language} /></span>
    </div>
  );
  if (results.length === 0) return <Empty>Not in the dictionary.</Empty>;
  return (
    <ol style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
      {results.map((r, first) => { const kept = known.find((k) => sameWord(k, r)), saved = Boolean(kept), said = saidOf(r, language); return (
        <li key={r.id} style={first ? { borderTop: `1px solid ${C.line}`, paddingTop: 8 } : undefined}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 40, paddingRight: first || below ? 0 : CLOSE_ROOM }}>
            <Word result={r} said={said} language={language} open={explained === r.id} onToggle={() => explain(r.id)} />
            {r.forms?.length ? <TableButton open={table === r.id} onToggle={() => setTable(table === r.id ? null : r.id)} /> : null}
            {kept && typeof kept.audio === "boolean" && <AudioButton on={kept.audio} onClick={() => { setHeard(r.id); setRemoving(null); onAudio(kept); }} />}
            {kept && <MarkButton on={!kept.plain} onClick={() => onMark(kept)} />}
            <SaveButton saved={saved} sure={removing === r.id} onClick={() => { const ask = saved && removing !== r.id; setRemoving(ask ? r.id : null); if (!ask) onSave(r); }} />
          </div>
          <Unfold open={saved && removing === r.id}><Aloud style={{ paddingBottom: 4, fontSize: 14, color: C.muted }}>{removes(kept?.apps ?? [])}</Aloud></Unfold>
          <Unfold open={saved && heard === r.id && removing !== r.id}><Aloud style={{ paddingBottom: 4, fontSize: 14, color: C.muted }}>{audioNote(kept?.audio === true)}</Aloud></Unfold>
          {said && <Unfold open={explained === r.id}><AccentNote said={said} language={language} /></Unfold>}
          {r.conjugation ? <Conjugated how={r.conjugation} language={language} /> : r.steps.length > 0 && <p style={{ fontSize: 13, color: C.muted }}><span lang={language}>{r.matched}</span>: {r.steps.join(", ")}</p>}
          {r.forms && <Unfold open={table === r.id}><ConjugationTable tables={r.forms} how={r.conjugation} language={language} /></Unfold>}
          <ol className="senses" style={{ listStyle: "decimal", paddingLeft: 20, marginTop: r.fitting ? 5 : 2, display: "grid", gap: 3, lineHeight: 1.4 }}>
            {r.senses.slice(0, 6).map((s, i) => (
              <li key={i} className={i < (r.fitting ?? 0) ? "meant-here" : undefined}>
                {i < (r.fitting ?? 0) && <span className="sr-only">In this sentence: </span>}
                {s.glosses.join("; ")} <span style={{ fontSize: 13, color: C.muted }}>{senseLabels(s).join(", ")}</span>
              </li>
            ))}
          </ol>
          {!first && name && <p style={{ fontSize: 13, color: C.muted, marginTop: 4 }}>Or a{"\u00a0"}name<ReadAs name={name} language={language} /></p>}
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

const MARKS_KEY = "zuke-mark-saved";
/** Which saved words are highlighted: none, those saved from what is open, or all. */
export type Marking = "off" | "here" | "all";

/**
 * A state of its own for each language. Two of them can write a word the same,
 * and an answer about one can come, or fail to, after the other was chosen.
 */
function useByLanguage<T>(language: string, none: T) {
  const [all, setAll] = useState<Partial<Record<string, T>>>({});
  const change = useCallback((to: (before: T) => T) => setAll((now) => ({ ...now, [language]: to(now[language] ?? none) })), [language, none]);
  return [all[language] ?? none, change] as const;
}

const NO_WORDS: KnownWord[] = [];

/** Every saved word of this language, and which of them to mark in this video. */
export function useKnownWords(language: string, video: string | null) {
  const [known, changeKnown] = useByLanguage(language, NO_WORDS);
  const [everywhere, setEverywhere] = useState(true);
  const { on: marks, turn } = useKeptSwitch(MARKS_KEY, true);
  const marking: Marking = !marks ? "off" : everywhere ? "all" : "here";
  /** The last request for each language, and which of them had an answer. */
  const asked = useRef<Record<string, number>>({}), answered = useRef(new Set<string>());
  const load = useCallback(() => {
    const request = asked.current[language] = (asked.current[language] ?? 0) + 1;
    // Only decoration depends on it, so a failure is not worth a message.
    api<{ words: KnownWord[]; everywhere: boolean }>(`words?language=${language}`).then((r) => {
      if (request !== asked.current[language]) return;
      answered.current.add(language);
      changeKnown(() => r.words);
      setEverywhere(r.everywhere);
    }, () => {});
  }, [language, changeKnown]);
  /** Changes the list here at once. An answer still on its way would bring the old one back, so it no longer counts. The first one is asked for again. */
  const change = useCallback((to: (known: KnownWord[]) => KnownWord[]) => {
    asked.current[language] = (asked.current[language] ?? 0) + 1;
    changeKnown(to);
    if (!answered.current.has(language)) load();
  }, [language, changeKnown, load]);
  // Again on every return to the video, because words can be removed on another page meanwhile.
  const shown = useShown();
  useEffect(() => { if (shown && hasDictionary(language)) load(); }, [shown, language, load]);
  /** On or off is for this device, as the size of the text is. Where they are highlighted is for the account. */
  const mark = (to: Marking) => {
    turn(to !== "off");
    if (to === "off" || (to === "all") === everywhere) return;
    setEverywhere(to === "all");
    void api("settings", { body: { highlight_everywhere: to === "all" } }).catch(load);
  };
  const marked = useMemo(() => known.filter((k) => !k.plain && (everywhere || (video && k.videos.includes(video)))), [everywhere, known, video]);
  return { known, change, load, marked, marking, mark };
}

const NO_DECKS: { apps: DeckChoice[]; chosen: string | null } = { apps: [], chosen: null };

/** Says which app and deck, in a select's value. */
const deckKey = (connection: string, deck: string) => `${connection}\n${deck}`;

/**
 * Where a saved word of this language can go, when there is more than one deck
 * for it. Starts on the deck of the last word saved, so a run of words from one
 * show lands together without picking each time.
 */
export function useWordDecks(language: string, wanted: boolean) {
  const [{ apps, chosen }, change] = useByLanguage(language, NO_DECKS);
  const shown = useShown();
  useEffect(() => {
    if (!shown || !wanted) return;
    let current = true;
    // Saving still works without it, into each app's usual deck, so a failure is not worth a message.
    api<{ apps: DeckChoice[]; last: { connection: string; deck: string } | null }>(`word-decks?language=${language}`).then((r) => {
      if (!current) return;
      const keys = r.apps.flatMap((a) => a.decks.map((d) => deckKey(a.connection, d.id)));
      change(({ chosen: before }) => ({ apps: r.apps, chosen: before && keys.includes(before) ? before : [r.last && deckKey(r.last.connection, r.last.deck), r.apps[0] && deckKey(r.apps[0].connection, r.apps[0].usual)].find((k) => k && keys.includes(k)) ?? null }));
    }, () => {});
    return () => { current = false; };
  }, [language, wanted, shown, change]);
  const choose = useCallback((to: string) => change((now) => ({ ...now, chosen: to })), [change]);
  const many = apps.reduce((n, a) => n + a.decks.length, 0) > 1;
  const [connection, deck] = chosen?.split("\n") ?? [];
  // In every app but the one of the chosen deck, the card goes to the usual one.
  const audio = apps.flatMap((a) => a.decks.find((d) => d.id === (a.connection === connection ? deck : a.usual))?.audio ?? []);
  return {
    apps, chosen: many ? chosen : null, choose, deck: many && connection && deck ? { connection, deck } : null,
    /** Whether the next card gets audio from the video, where there is some. Null without an app that plays any. */
    audio: audio.length ? audio.includes(true) : null,
  };
}

export function DeckPicker({ apps, chosen, onChoose }: { apps: DeckChoice[]; chosen: string; onChoose: (key: string) => void }) {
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
