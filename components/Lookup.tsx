"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import type { Lookup, LookupResult, Name } from "@/lib/dictionary";
import type { Ruby } from "@/lib/ruby";
import { markerFor, markerIn, sameWord, splitWords, videoOf, writtenInKana, type KnownWord, type Marker, type Part, type Placed } from "@/lib/known";
import { hasDictionary } from "@/lib/languages";
import { cut, firstOf, lastOf, matchedRange } from "@/lib/matched";
import { cardMeaning } from "@/lib/senses";
import type { VocabularyWord } from "@/lib/vocabulary";
import { api, type ApiError } from "./api";
import { calm } from "./calm";
import { Notice } from "./ui";
import { DeckPicker, Definition, useKnownWords, useWordDecks } from "./WordCard";

/** Lines whose words can be tapped, and what opens then. The same for what is said in a video and what is written in a book. */

/** Brings together the words that one reading runs across, such as 二十 and 日 under はつか. */
function joined(parts: Part[], rubies: Ruby[] | undefined): Part[] {
  if (!rubies?.length) return parts;
  return parts.reduce<Part[]>((all, p) => {
    const last = all.at(-1);
    if (!last || !rubies.some(([at, length]) => at < p.index && at + length > p.index)) return [...all, p];
    return [...all.slice(0, -1), { ...last, text: last.text + p.text, isWord: last.isWord || p.isWord }];
  }, []);
}

/** A part of a line with the small kana over its kanji. A screen reader would say both, one after the other. */
export function read({ text, index }: Pick<Part, "text" | "index">, rubies: Ruby[] | undefined): ReactNode {
  const over = rubies?.filter(([at, length]) => at >= index && at + length <= index + text.length);
  if (!over?.length) return text;
  let done = 0;
  const shown = over.flatMap(([at, length, kana]) => {
    const [from, to] = [at - index, at - index + length], plain = text.slice(done, from);
    done = to;
    return [plain, <ruby key={at}>{text.slice(from, to)}<rt aria-hidden>{kana}</rt></ruby>];
  });
  return <>{shown}{text.slice(done)}</>;
}

/** `text` is the line as it was tapped, since another file can put a different one in its place. */
export type Picked = { line: number; index: number; text: string };
/** `from` is the word a key opened it from, where focus goes back to after. */
type PickWord = (index: number, from?: HTMLElement) => void;
export type PickInLine = (line: number, index: number, from?: HTMLElement) => void;

/** The line after `line`, as far as a word tapped at the end of `line` can run on into it, when words run across lines at all. */
const following = (lines: { text: string }[], line: number, across: boolean) => (across ? (lines[line + 1]?.text ?? "") : "");

/**
 * A finger often lands beside a short word, so anywhere on a line counts as the
 * word closest to it. `turned` is for a video turned on its side, where rows of
 * text run up and down the screen.
 */
export function nearestWord(e: MouseEvent<HTMLElement>, turned = false): HTMLElement | null {
  return (e.target as HTMLElement).closest<HTMLElement>(".word") ?? closestOf(e.currentTarget.querySelectorAll<HTMLElement>(".word"), e, turned);
}

/** The word closest to a tap that landed beside it. */
export function closestOf(words: Iterable<HTMLElement>, tap: { clientX: number; clientY: number }, turned = false): HTMLElement | null {
  let best: { word: HTMLElement; far: number } | null = null;
  for (const word of words) {
    for (const r of word.getClientRects()) {
      const dx = Math.max(r.left - tap.clientX, 0, tap.clientX - r.right);
      const dy = Math.max(r.top - tap.clientY, 0, tap.clientY - r.bottom);
      // Another row of text is further away than another word on the same one.
      const far = turned ? dx * 3 + dy : dx + dy * 3;
      if (!best || far < best.far) best = { word, far };
    }
  }
  return best && best.far < 40 ? best.word : null;
}

/** The words, cut where the match starts and ends inside one. */
export const pieces = <T extends Part>(parts: T[], picked: number | null, matched: [number, number] | null) => (picked !== null && matched ? cut(parts, ...matched) : parts);

/** How the kana over a word say it is read, when they say so for all of it. */
function readAbove(text: string, [from, to]: [number, number], rubies: Ruby[] | undefined): string | null {
  let read = "", at = from;
  for (const [start, length, kana] of rubies ?? []) if (start >= at && start + length <= to) { read += text.slice(at, start) + kana; at = start + length; }
  read += text.slice(at, to);
  return /\p{Script=Han}/u.test(read) ? null : read;
}

/** The words of a line, with those that are saved marked. */
export function useParts(text: string, rubies: Ruby[] | undefined, language: string, segmenter: Intl.Segmenter | null, marker: Marker | null): ReturnType<Marker> {
  const split = useMemo(() => joined(splitWords(text, language, segmenter), rubies), [text, rubies, language, segmenter]);
  return useMemo(() => (marker ? marker(text, split) : split) as ReturnType<Marker>, [text, split, marker]);
}

/**
 * The words of a line, each one a button where it can be looked up. `matched` is
 * the part of the line the dictionary matched from the word picked, which is
 * often more or less than the browser takes for one word: どうしたの against どうし.
 */
export function Words({ parts, rubies, picked, matched, veiled = false, inList = false, onPick }: {
  parts: ReturnType<Marker>; rubies: Ruby[] | undefined; picked: number | null; matched: [number, number] | null; veiled?: boolean; onPick: PickWord;
  /** Among other lines, where the arrow keys go from word to word. See wordKeys.ts. */
  inList?: boolean;
}) {
  const active = (p: Part) => picked !== null && (matched ? p.index >= matched[0] && p.index < matched[1] : p.index === picked);
  return pieces(parts, picked, matched).map((p) =>
    p.isWord ? (
      <span key={p.index} role={veiled ? undefined : "button"} tabIndex={veiled ? undefined : inList ? -1 : 0} className="word" data-saved={p.saved || undefined} data-index={p.index} data-active={active(p)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(p.index, e.currentTarget); } }}>
        {read(p, rubies)}
      </span>
    ) : (
      <span key={p.index} data-saved={p.saved || undefined} data-active={active(p) || undefined}>{read(p, rubies)}</span>
    ),
  );
}

/** What a saved word remembers about where it came from. */
export type Source = { title: string; url: string | null; image_url: string | null };

/** Where saved words are that the list of a text's words leaves out, such as 何か. Asked for again when another word is saved. */
function useSavedBesides(address: string | undefined, listed: Placed[] | null, known: KnownWord[]): Placed[] {
  const [places, setPlaces] = useState<Placed[]>([]);
  const ready = listed !== null, saved = useMemo(() => known.flatMap((k) => k.entries).sort((a, b) => a - b).join(), [known]);
  useEffect(() => setPlaces([]), [address, ready]);
  useEffect(() => {
    if (!address || !ready || !saved) return;
    let gone = false;
    // Only decoration depends on it, so a failure is not worth a message.
    api<{ places: Placed[] | null }>(`vocabulary/saved?${address}`).then((r) => { if (!gone) setPlaces(r.places ?? []); }, () => {});
    return () => { gone = true; };
  }, [address, ready, saved]);
  return places;
}

/** The word that is open, and everything that can be done with it. */
export function useLookup<L extends { text: string }>({ lines, language, across = false, cite, heardAt, sentenceIn, rubies, words: listed = null, address, frame, closeButton = ".sheet-close", onOpen, onClose }: {
  lines: L[] | null | undefined; language: string;
  /** Whether a word can begin on one line and end on the next. */
  across?: boolean;
  cite: (line: L, number: number) => Source;
  /** Where in the sound the lines from one to another are said, when a card can have it. */
  heardAt?: (from: number, to: number) => object | undefined;
  /** The sentence around a word, where a line can hold more than one. */
  sentenceIn?: (text: string, from: number, to: number) => string;
  /** The kana above each line, which a name in the sheet has to be read by as well. */
  rubies?: (Ruby[] | undefined)[] | null;
  /** The words of a Japanese text, and the address the server lists them at. Saved ones are highlighted once it has. */
  words?: Placed[] | null; address?: string;
  /** Holds what opens, for a word opened with a key to move focus there. */
  frame: RefObject<HTMLElement | null>; closeButton?: string;
  /** `already` when another word was open. */
  onOpen?: (already: boolean) => void; onClose?: () => void;
}) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [definition, setDefinition] = useState<{ ready: boolean; results: LookupResult[] | null; name?: Name; error?: string }>({ ready: true, results: null });
  const [error, setError] = useState<string | null>(null);
  const canLookUp = hasDictionary(language);
  const thisSource = useMemo(() => (lines?.[0] ? videoOf(cite(lines[0], 0).url) : null), [lines, cite]);
  const { known, change: changeKnown, load: loadKnown, marked, marking, mark } = useKnownWords(language, thisSource);
  const decks = useWordDecks(language, canLookUp);
  const besides = useSavedBesides(address, listed, known);
  const marker = useMemo(() => {
    if (marking === "off" || !marked.length) return null;
    if (language !== "ja") return markerFor(marked, language);
    return lines && listed ? markerIn(marked, lines, [...listed, ...besides]) : null;
  }, [marking, marked, language, lines, listed, besides]);
  const segmenter = useMemo(() => (typeof Intl.Segmenter === "function" ? new Intl.Segmenter(language, { granularity: "word" }) : null), [language]);
  const heard = useRef({ onOpen, onClose });
  heard.current = { onOpen, onClose };

  const latest = useRef(0);
  const isOpen = useRef(false);
  /** The word a key opened, so focus can go into what opened and come back to it after. */
  const keyedFrom = useRef<{ word: HTMLElement; line: Element | null; index: number } | null>(null);
  const askAbout = useCallback((line: number, index: number) => {
    const text = lines![line]!.text;
    // What leads up to the tap, so a tap on the わ of 使わない finds 使う. Automatic
    // captions break lines mid-word, so the lines before and after count too, with a
    // line break between, since that is often where a word ends as well.
    const after = following(lines!, line, across);
    const words = firstOf(text.slice(index) + (after && `\n${after}`), 60);
    const before = lastOf((across && line > 0 ? `${lines![line - 1]!.text}\n` : "") + text.slice(0, index), 20);
    return api<{ ready: boolean } & Lookup>(`lookup?language=${language}&text=${encodeURIComponent(words)}&before=${encodeURIComponent(before)}`);
  }, [lines, language, across]);
  const pick = useCallback<PickInLine>((line, index, from) => {
    heard.current.onOpen?.(isOpen.current);
    isOpen.current = true;
    keyedFrom.current = from ? { word: from, line: from.closest("[data-line], .subtitle"), index } : null;
    setPicked({ line, index, text: lines![line]!.text });
    setDefinition({ ready: true, results: null });
    setError(null);
    const request = ++latest.current;
    // A slow answer for an earlier word must not replace the one just tapped.
    askAbout(line, index).then((r) => { if (request === latest.current) setDefinition(r); }, (err: Error) => { if (request === latest.current) setDefinition({ ready: true, results: null, error: err.message }); });
  }, [lines, askAbout]);
  const close = useCallback(() => {
    isOpen.current = false;
    setPicked(null);
    heard.current.onClose?.();
    const from = keyedFrom.current;
    keyedFrom.current = null;
    // Back to the word, unless focus has gone somewhere else on purpose meanwhile.
    if (from) requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const word = from.word.isConnected ? from.word : from.line?.querySelector<HTMLElement>(`[data-index="${from.index}"]`);
      word?.focus({ preventScroll: true });
    });
  }, []);
  useEffect(() => {
    if (picked && keyedFrom.current) frame.current?.querySelector<HTMLElement>(closeButton)?.focus({ preventScroll: true });
  }, [picked, frame, closeButton]);

  /** Shown at once, and put back if the server did not take it. */
  const toggleMark = async (word: KnownWord) => {
    const set = (plain: boolean) => changeKnown((all) => all.map((k) => (k.word === word.word && k.reading === word.reading ? { ...k, plain } : k)));
    setError(null);
    set(!word.plain);
    try {
      await api(`words/${word.ids[0]}/highlight`, { body: { on: Boolean(word.plain) } });
    } catch (err) {
      set(Boolean(word.plain));
      setError((err as Error).message);
    }
  };
  const toggleAudio = async (word: KnownWord) => {
    const set = (audio: boolean) => changeKnown((all) => all.map((k) => (k.word === word.word && k.reading === word.reading ? { ...k, audio } : k)));
    setError(null);
    set(!word.audio);
    try {
      // Saved from several sentences, it has a card for each.
      await Promise.all(word.ids.map((id) => api(`words/${id}/audio`, { body: { on: !word.audio } })));
    } catch (err) {
      set(Boolean(word.audio));
      setError((err as Error).message);
    }
  };
  const saving = useRef(new Set<number>());
  const toggleSaved = async (r: LookupResult, at: { line: number; index: number }) => {
    // A second tap while the first is on its way would undo it, or do it twice.
    if (saving.current.has(r.id)) return;
    saving.current.add(r.id);
    setError(null);
    const before = known.find((k) => sameWord(k, r));
    try {
      if (before) {
        await Promise.all(before.ids.map((id) => api(`words/${id}`, { method: "DELETE" }).catch((err: ApiError) => { if (err.status !== 404) throw err; })));
        changeKnown((all) => all.filter((k) => k.word !== before.word || k.reading !== before.reading));
        return;
      }
      const line = lines![at.line]!;
      // A word that began on the line before or ends on the next takes that line along, so the card has all of it.
      const back = r.back ?? 0;
      const runsOn = at.index - back + r.matched.length > line.text.length;
      const beganBefore = at.index < back && at.line > 0;
      const after = runsOn ? following(lines!, at.line, across) : "";
      const sentence = sentenceIn?.(line.text, at.index - back, at.index - back + r.matched.length) ?? (beganBefore ? lines![at.line - 1]!.text : "") + line.text + after;
      const heard_at = heardAt?.(at.line - Number(beganBefore), at.line + Number(after !== ""));
      const meaning = cardMeaning(r.senses);
      const { id, audio } = await api<{ id: string; audio: boolean }>("words", { body: { language, word: r.word, reading: r.reading, meaning, sentence, matched: r.matched, ...cite(line, at.line), heard_at, deck: decks.deck } });
      changeKnown((all) => [...all, { ids: [id], word: r.word, reading: r.reading, kana: writtenInKana(r.matched), pos: r.senses.flatMap((s) => s.pos), entries: language === "ja" ? [r.id] : [], forms: [], videos: thisSource ? [thisSource] : [], audio: audio ? decks.audio : null }]);
      // The rules for Japanese are here already. For the rest, only the server knows the other forms of a word.
      if (language !== "ja") loadKnown();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      saving.current.delete(r.id);
    }
  };
  /** The list knows one meaning of a word. A card gets all that the dictionary says about it there. */
  const saveFromList = async (w: VocabularyWord) => {
    const at = { line: w.spots[0]!, index: w.spots[1]! };
    try {
      const { results } = await askAbout(at.line, at.index), found = results.find((r) => r.id === w.id);
      if (found) await toggleSaved(found, at);
      else setError("The dictionary could not find that word again. Open it in the text to save it.");
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const best = definition.results?.[0] ?? definition.name;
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
  /** No answer yet about the word that was tapped. */
  const looking = picked !== null && definition.ready && !definition.results && !definition.error;
  // A new element for each word, so it always starts at the top.
  const above = picked && matched && definition.name && !definition.results?.length ? readAbove(lines![picked.line]!.text, matched, rubies?.[picked.line]) : null;
  const word = picked && (
    <div key={`${picked.line}/${picked.index}`}>
      {decks.chosen && definition.results?.length ? <DeckPicker apps={decks.apps} chosen={decks.chosen} onChoose={decks.choose} /> : null}
      {error && <Notice tone="error">{error}</Notice>}
      <Definition {...definition} name={definition.name && above ? { ...definition.name, readings: [above], sure: true } : definition.name} language={language} known={known} onSave={(r) => void toggleSaved(r, picked)} onMark={(k) => void toggleMark(k)} onAudio={(k) => void toggleAudio(k)} below={Boolean(decks.chosen && definition.results?.length)} />
    </div>
  );
  const isSaved = useCallback((w: { word: string; reading: string | null }) => known.some((k) => sameWord(k, w)), [known]);
  return {
    canLookUp, picked, pick, close, isOpen, matched, looking, word, error, marker, segmenter, saveFromList, isSaved,
    marks: known.some((k) => !k.plain) ? { mode: marking, choose: mark } : null,
  };
}

/** Lets a box scroll further than its lines go, for as long as that is needed. */
function makeRoom(box: HTMLElement, missing: number, until: () => boolean) {
  const stop = () => { box.style.paddingBottom = ""; resized.disconnect(); box.removeEventListener("scroll", look); };
  const look = () => { if (until()) stop(); };
  const resized = new ResizeObserver(look);
  box.style.paddingBottom = `${parseFloat(getComputedStyle(box).paddingBottom) + missing}px`;
  resized.observe(box);
  box.addEventListener("scroll", look, { passive: true });
  return stop;
}

/** The frame around what a sheet comes up from. It is as long as without a sheet while one moves, and shorter while one stands still. */
export function useSheetFrame(list: RefObject<HTMLElement | null>) {
  const frame = useRef<HTMLDivElement>(null);
  const room = useRef(() => {});
  const follow = useCallback((pulled: number | "away") => {
    const el = frame.current, box = list.current;
    if (!el) return;
    const away = pulled === "away", moves = away || pulled > 0, moved = el.matches("[data-leaving], [data-pulled]");
    const before = moves && !moved ? box?.scrollTop : undefined;
    el.toggleAttribute("data-leaving", away);
    el.toggleAttribute("data-pulled", !away && moves);
    if (!box || (before === undefined && !away)) return;
    // Longer again, it no longer reaches as far down at its end. The lines stay where they are, and go back only as the sheet leaves.
    const tall = box.clientHeight, end = box.scrollTop;
    if (before !== undefined && before > end) {
      room.current();
      room.current = makeRoom(box, before - end, () => box.clientHeight < tall || box.scrollTop <= end + 1);
      box.scrollTop = before;
    }
    const furthest = box.scrollHeight - tall - (parseFloat(box.style.paddingBottom) || 0);
    if (away && box.style.paddingBottom && box.scrollTop > furthest) box.scrollTo({ top: furthest, behavior: calm() ? "auto" : "smooth" });
  }, [list]);
  return [frame, follow] as const;
}

/** How much of the end of a box the sheet over it covers, once that has come all the way up. */
export function coveredBySheet(box: HTMLElement) {
  const sheet = box.closest(".watch")?.querySelector<HTMLElement>(".sheet");
  // Where it is laid out, which its movement does not change.
  return sheet && getComputedStyle(sheet).position === "fixed" ? Math.max(0, box.getBoundingClientRect().bottom - sheet.offsetTop) : 0;
}

/** A sheet covers the end of the text, which can hide the line it is about, as found by `about`. `opened` is what is in the sheet, and nothing while it is closed. */
export function useInView(list: RefObject<HTMLElement | null>, opened: unknown, about: (box: HTMLElement) => HTMLElement | null | undefined) {
  const find = useRef(about);
  find.current = about;
  useEffect(() => {
    const box = list.current, row = box && opened ? find.current(box) : null;
    if (!box || !row) return;
    const seen = box.clientHeight - coveredBySheet(box);
    const above = row.offsetTop - box.scrollTop, hidden = above + row.offsetHeight - seen;
    const elsewhere = above < 0 || above >= box.clientHeight || row.offsetHeight > seen;
    if (!elsewhere && hidden <= 0) return;
    const to = elsewhere ? row.offsetTop - 4 : box.scrollTop + hidden + 4;
    // Near the end there is no more to scroll until the box is shorter. Nobody sees the room behind the sheet.
    const missing = Math.min(to, box.scrollHeight - seen) - (box.scrollHeight - box.clientHeight);
    const stop = missing > 0 ? makeRoom(box, missing, () => box.clientHeight <= seen + 1) : null;
    box.scrollTo({ top: to, behavior: calm() ? "auto" : "smooth" });
    return () => stop?.();
  }, [list, opened]);
}

/**
 * Bigger letters push every line down, and so does kana over them. The line
 * being read goes back to where it was on screen: `hold` is called just before
 * the lines change, and `restore` once they have.
 */
export function useHeldPlace(list: RefObject<HTMLElement | null>, reading: () => HTMLElement | null | undefined) {
  const anchor = useRef<{ row: HTMLElement; above: number; tall: number } | null>(null);
  const hold = useRef(() => {});
  hold.current = () => {
    const box = list.current, row = box && reading();
    anchor.current = row ? { row, above: row.offsetTop - box.scrollTop, tall: row.offsetHeight } : null;
  };
  const restore = useCallback(() => {
    const { row, above, tall } = anchor.current ?? {};
    // What of it is past the top grows along with it.
    if (row && list.current) list.current.scrollTop = row.offsetTop - (above! < 0 ? above! * (row.offsetHeight / tall!) : above!);
    anchor.current = null;
  }, [list]);
  return { hold, restore };
}
