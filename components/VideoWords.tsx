"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { plural } from "@/lib/format";
import type { Line } from "@/lib/transcripts";
import type { VocabularyWord } from "@/lib/vocabulary";
import { api } from "./api";
import { Icon, ICON } from "./Icon";
import { askAboutText, type TextAt } from "./textWords";
import { ticks } from "./ticks";
import { Tool } from "./Tools";
import { Notice, Readings } from "./ui";
import { More } from "./Unfold";
import { SaveButton } from "./WordCard";

/** How much of a video or a chapter somebody understands by its words, and the ones to learn first. */

const times = (w: VocabularyWord) => w.spots.length / 3;

export type Vocabulary = ReturnType<typeof useVocabulary>;

/** How long until the words of a book are asked for again, which the worker lists one chapter after another. */
const ASK_AGAIN = 8000;

/** Told about each word somebody ticks, since a video and a book can be open at the same time and share words. */
const lists = new Set<(id: number, known: boolean) => void>();
const ticked = ticks();

/** `at` is left out for a text whose words the server does not count. */
export function useVocabulary(at: TextAt | undefined, lines: Pick<Line, "text">[] | null | undefined, comesLater = false) {
  const [listed, setListed] = useState<{ of: string; words: VocabularyWord[] | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Another file has other words. The same lines at other times have not.
  const text = useMemo(() => (at !== undefined && lines?.length ? [at, ...lines.map((l) => l.text)].join("\n") : null), [at, lines]);
  // Never those of the text before, whose places mean nothing in this one.
  const words = listed && listed.of === text ? listed.words : null;
  useEffect(() => {
    if (!text) return;
    let gone = false, again: ReturnType<typeof setTimeout> | undefined;
    // The video plays and its lines can be read without this, so nothing is said when it fails.
    const ask = () => {
      const upToDate = ticked.ask();
      void askAboutText<{ words: VocabularyWord[] | null }>("vocabulary", at!, lines!).then((r) => {
        if (gone) return;
        setListed({ of: text, words: r.words && upToDate(r.words) });
        if (!r.words && comesLater) again = setTimeout(ask, ASK_AGAIN);
      }, () => {});
    };
    ask();
    return () => { gone = true; clearTimeout(again); };
  }, [at, text, comesLater]);

  useEffect(() => {
    const change = (id: number, known: boolean) => setListed((all) => all && { ...all, words: all.words && all.words.map((w) => (w.id === id ? { ...w, known } : w)) });
    lists.add(change);
    return () => { lists.delete(change); };
  }, []);
  /** Shown at once, and put back if the server did not take it. */
  const say = useCallback(async (id: number, known: boolean) => {
    const set = (to: boolean) => { for (const change of lists) change(id, to); }, tick = ticked.tick(id, known);
    setError(null);
    set(known);
    try {
      await api(`vocabulary/${id}`, { body: { known } });
      tick.saved();
    } catch (err) {
      tick.failed();
      set(!known);
      setError((err as Error).message);
    }
  }, []);

  const share = useMemo(() => {
    const all = words?.reduce((sum, w) => sum + times(w), 0);
    return all ? Math.floor((words!.reduce((sum, w) => sum + (w.known ? times(w) : 0), 0) / all) * 100) : null;
  }, [words]);
  /** Where words are said that need no help reading, by line. */
  const known = useMemo(() => {
    if (!words) return null;
    const found = new Map<number, [from: number, to: number][]>();
    for (const { spots, known } of words) {
      if (known) for (let i = 0; i < spots.length; i += 3) found.set(spots[i]!, [...(found.get(spots[i]!) ?? []), [spots[i + 1]!, spots[i + 1]! + spots[i + 2]!]]);
    }
    return found;
  }, [words]);
  return { words, share, known, say, error };
}

/** An empty circle to tick, and a full one once it is. A gray check alone looks ticked already. */
const KnownIcon = () => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="9.2" /><path d="M7.8 12.4l2.9 2.9 5.6-6" strokeWidth="2.3" /></svg>;

const AROUND = 2 * Math.PI * 13;

/** As full as the share of words somebody knows. */
export function ShareRing({ share }: { share: number }) {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden className="share-ring">
      <circle cx="16" cy="16" r="13" fill="none" strokeWidth="3" />
      {share > 0 && <circle cx="16" cy="16" r="13" fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${(share / 100) * AROUND} ${AROUND}`} transform="rotate(-90 16 16)" />}
      <text x="16" y="16" dy=".36em" textAnchor="middle" fontSize={share === 100 ? 9 : 11}>{share}</text>
    </svg>
  );
}

/** Kept while nothing about its word changes, because the page around the list is drawn again four times a second as a video plays. */
const Row = memo(function Row({ word: w, language, saved, onOpen, onKnown, onSave }: { word: VocabularyWord; language: string; saved: boolean; onOpen: (word: VocabularyWord) => void; onKnown: (id: VocabularyWord["id"], known: boolean) => void; onSave: (word: VocabularyWord) => void }) {
  // Removing also forgets the sentences it was saved from earlier, so that takes a second tap.
  const [sure, setSure] = useState(false);
  return (
    <li className="video-word">
      <button type="button" className="row-button" onClick={() => onOpen(w)}>
        <span className="word-head" lang={language}>
          <strong style={{ fontSize: 18 }}>{w.word}</strong>
          {w.reading && <span style={{ fontSize: 14 }}><Readings of={w.reading} /></span>}
        </span>
        <span className="one-line" style={{ fontSize: 14, color: "var(--muted)" }}>{w.meaning}</span>
      </button>
      <span className="video-word-times"><span aria-hidden>×{times(w)}</span><span className="sr-only">{plural(times(w), "time")}</span></span>
      <Tool name="Known" className="known-button" aria-pressed={w.known} onClick={() => onKnown(w.id, !w.known)}><KnownIcon /></Tool>
      <SaveButton saved={saved} sure={sure} onClick={() => { const ask = saved && !sure; setSure(ask); if (!ask) onSave(w); }} />
    </li>
  );
});

const AT_FIRST = 60;

/** `place` keeps how far down the list was, since a word opened from it takes its place for a while. */
export function VideoWords({ vocabulary, language, isSaved, error, place, onOpen, onSave }: {
  vocabulary: Vocabulary; language: string; isSaved: (word: VocabularyWord) => boolean; error: string | null; place: { current: { top: number; all: boolean } };
  onOpen: (word: VocabularyWord) => void; onSave: (word: VocabularyWord) => void;
}) {
  const words = vocabulary.words!;
  const top = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(place.current.all);
  // As they were when this opened. A word that left the list as it was tapped could not be put back.
  const [unknown] = useState(() => new Set(words.filter((w) => !w.known).map((w) => w.id)));
  useLayoutEffect(() => {
    const box = top.current!.closest<HTMLElement>(".sheet-body");
    if (!box) return;
    box.scrollTop = place.current.top;
    const keep = () => { place.current.top = box.scrollTop; };
    box.addEventListener("scroll", keep, { passive: true });
    return () => box.removeEventListener("scroll", keep);
  }, [place]);
  const saved = useMemo(() => new Set(words.filter(isSaved).map((w) => w.id)), [words, isSaved]);
  const latest = useRef({ onOpen, onSave });
  latest.current = { onOpen, onSave };
  const open = useCallback((w: VocabularyWord) => latest.current.onOpen(w), []), save = useCallback((w: VocabularyWord) => latest.current.onSave(w), []);
  const row = (w: VocabularyWord) => <Row key={w.id} word={w} language={language} saved={saved.has(w.id)} onOpen={open} onKnown={vocabulary.say} onSave={save} />;
  const learn = words.filter((w) => unknown.has(w.id)), known = words.filter((w) => !unknown.has(w.id));
  return (
    <div ref={top}>
      <p className="video-words-head">
        <strong style={{ fontSize: 20 }}>{vocabulary.share}% known</strong>
        <span style={{ fontSize: 14, color: "var(--muted)" }}>{plural(words.filter((w) => !w.known).length, "word")} to{"\u00a0"}learn</span>
      </p>
      {(error ?? vocabulary.error) && <Notice tone="error">{error ?? vocabulary.error}</Notice>}
      {learn.length > 0 && <ul className="rows first-plain">{learn.slice(0, all ? undefined : AT_FIRST).map(row)}</ul>}
      {!all && learn.length > AT_FIRST && <button type="button" className="more" onClick={() => { place.current.all = true; setAll(true); }}>{learn.length - AT_FIRST} more<Icon d={ICON.more} size={18} /></button>}
      {known.length > 0 && <More label={`${plural(known.length, "known word")}`} style={{ borderTop: "1px solid var(--line)" }}><ul className="rows">{known.map(row)}</ul></More>}
      <p style={{ marginTop: 8, fontSize: 13, color: "var(--muted)" }}>Known means 3{"\u00a0"}days or{"\u00a0"}more between reviews in Anki or{"\u00a0"}Mochi, known in{"\u00a0"}jpdb, or Guru and up in{"\u00a0"}WaniKani.</p>
    </div>
  );
}
