import { classMatches, deinflect, isJapanese, toHiragana } from "./japanese";
import { usesLatinScript } from "./languages";
import { candidates, lookupKey, unspaced } from "./spelling";
import { youtubeIds } from "./youtubeIds";

/** Finding saved words in a transcript, in whatever form they appear there. No server code: it runs while a page is drawn. */

export type KnownWord = {
  /** One for each sentence it was saved from. */
  ids: string[];
  word: string;
  reading: string | null;
  /** It was saved while written in kana, so kana alone is enough to recognize it. */
  kana: boolean;
  /** Parts of speech, which say how a Japanese word can change. */
  pos: string[];
  /** Its numbers in the Japanese dictionary, the same however it is written. Other languages have none. */
  entries: number[];
  /** Other spellings, as `lookupKey` writes them. Japanese has rules for those instead. */
  forms: string[];
  /** The videos it was saved from, as `videoOf` names them. */
  videos: string[];
  /** Somebody turned off its highlight. */
  plain?: boolean;
  /** Whether its cards have audio from the video. Null when there is none to have. */
  audio?: boolean | null;
  /** The apps that have a card of it. */
  apps?: string[];
};

/** Names the video or book a saved word's link leads to, whichever moment it opens at and whatever address Zuke had when it was saved. */
export function videoOf(link: string | null): string | null {
  if (!link || !URL.canParse(link)) return null;
  const { pathname, searchParams } = new URL(link);
  const [connection, id, book, song] = [searchParams.get("c"), searchParams.get("id"), searchParams.get("b"), searchParams.get("s")];
  if (pathname === "/read" && book) return `book/${book}`;
  if (pathname === "/watch" && song) return `song/${song}`;
  return youtubeIds(link)?.video ?? (pathname === "/watch" && connection && id ? `${connection}/${id}` : null);
}

const readings = (reading: string | null) => reading?.split("、") ?? [];

/**
 * Whether a dictionary result is this saved word. 生 is several words, and only the reading tells them apart.
 * それ was once saved as 其れ, a spelling that is no longer shown.
 */
export const sameWord = (known: Pick<KnownWord, "word" | "reading">, found: { word: string; reading: string | null; unshown?: string[] }) =>
  (known.word === found.word || Boolean(found.unshown?.includes(known.word))) &&
  (!known.reading || (!found.reading && known.word === found.word) || readings(known.reading).some((r) => readings(found.reading ?? found.word).includes(r)));

export const writtenInKana = (text: string) => !/\p{Script=Han}/u.test(text);

export type Part = { text: string; index: number; isWord: boolean };
/** How the browser splits a text into words, where it can. */
export const wordSplitter = (language: string) => (typeof Intl.Segmenter === "function" ? new Intl.Segmenter(language, { granularity: "word" }) : null);
/** Splits a line into tappable words. Browsers know where words break well enough to tap one, even in Japanese. */
export function splitWords(text: string, language: string, segmenter: Intl.Segmenter | null): Part[] {
  if (!segmenter) return [{ text, index: 0, isWord: true }];
  // English words inside another script are not worth looking up.
  const skip = usesLatinScript(language) ? /^\p{N}+$/u : /^[\p{Script=Latin}\p{N}]+$/u;
  // Not going by `isWordLike`: Firefox says no for a Japanese word with nothing else around it, such as a line that is only ちょっと.
  return [...segmenter.segment(text)].map((s) => ({ text: s.segment, index: s.index, isWord: /[\p{L}\p{N}]/u.test(s.segment) && !skip.test(s.segment) }));
}

/** Splits a line further where a saved word begins or ends, and says which pieces belong to one. */
export type Marker = (line: string, parts: Part[]) => (Part & { saved?: boolean })[];

type Range = [from: number, to: number];

function cutAt(line: string, parts: Part[], ranges: Range[]): ReturnType<Marker> {
  if (ranges.length === 0) return parts;
  return parts.flatMap((p) => {
    const end = p.index + p.text.length;
    const cuts = [p.index, ...[...new Set(ranges.flat())].filter((at) => at > p.index && at < end).sort((a, b) => a - b), end];
    return cuts.slice(1).map((to, i) => ({ text: line.slice(cuts[i], to), index: cuts[i]!, isWord: p.isWord, saved: ranges.some((r) => cuts[i]! >= r[0] && to <= r[1]) }));
  });
}

/** For every language but Japanese, whose words do not show where they begin. */
export function markerFor(words: KnownWord[], language: string): Marker {
  const rangeAt = others(words, language);
  return (line, parts) => {
    const ranges: Range[] = [];
    const ends = new Set(parts.map((p) => p.index + p.text.length));
    for (const part of parts) {
      if (!part.isWord || part.index < (ranges.at(-1)?.[1] ?? 0)) continue;
      const range = rangeAt(line, part.index, ends);
      if (range) ranges.push(range);
    }
    return cutAt(line, parts, ranges);
  };
}

/** A word of a Japanese text by its number in the dictionary, and `line`, `from`, and `length` for each time it is said, one after another. */
export type Placed = { id: number; word: string; spots: number[] };

/**
 * For Japanese, from where the dictionary found each word of the text. The
 * letters alone would take the して of 外して for する, and the した of でした.
 */
export function markerIn(words: KnownWord[], lines: { text: string }[], placed: Placed[]): Marker {
  const ids = new Set(words.flatMap((w) => w.entries));
  const nouns = new Set(words.filter((w) => !writtenInKana(w.word) && !w.pos.some((p) => CHANGES.test(p))).map((w) => w.word));
  const byText = new Map<string, Range[]>();
  for (const { id, word, spots } of placed) {
    const part = ids.has(id) ? "" : partOf(word, nouns);
    if (part === null) continue;
    for (let i = 0; i < spots.length; i += 3) {
      const text = lines[spots[i]!]?.text, from = spots[i + 1]!, to = from + spots[i + 2]!;
      const at = text?.slice(from, to).indexOf(part) ?? -1;
      if (at >= 0) byText.set(text!, [...(byText.get(text!) ?? []), part ? [from + at, from + at + part.length] : [from, to]]);
    }
  }
  return (line, parts) => cutAt(line, parts, byText.get(line) ?? []);
}

const CHANGES = /^(v[1-5kz]|vs-|adj-i)/;

/** The saved noun that a longer word is made with: 動物 in 動物園, 本当 in 本当に. Not the 話 of 話す, which is a verb, nor the 人 of 人間, which is read another way. */
function partOf(word: string, nouns: Set<string>): string | null {
  for (let length = word.length - 1; length > 0; length--) {
    for (let at = 0; at + length <= word.length; at++) {
      const part = word.slice(at, at + length), rest = word.slice(0, at) + word.slice(at + length);
      if (nouns.has(part) && (rest === "に" || (length > 1 && !/\p{Script=Hiragana}/u.test(rest)))) return part;
    }
  }
  return null;
}

type RangeAt = (line: string, start: number, ends: Set<number>) => Range | null;

const LONGEST = 16;
/** Shorter readings are also particles and endings: 歯 and 葉 are read は. */
const SHORTEST_READING = 3;

/** The start of a word that stays the same in all its forms. する and くる change from their first letter. */
const stems = (spelling: string): string[] => {
  if (spelling === "する") return ["し", "さ", "せ", "す"];
  if (spelling === "くる") return ["く", "き", "こ"];
  return [spelling.slice(0, /(する|くる|来る)$/.test(spelling) ? -2 : /[うくぐすつぬぶむるい]$/.test(spelling) ? -1 : undefined) || spelling];
};

/** How a word can be written, all in hiragana. */
const spellingsOf = (w: KnownWord) => new Set([w.word, ...readings(w.reading).filter((r) => w.kana || r.length >= SHORTEST_READING)].map(toHiragana));
const keysOf = (words: KnownWord[], language: string) => new Set(words.flatMap((w) => [lookupKey(w.word, language), ...w.forms]));

/** Whether a line can have any of these words in it. Splitting it into words takes far longer, so with many lines this is asked first. */
export function mayHold(words: KnownWord[], language: string): (line: string) => boolean {
  const starts = language === "ja" ? words.flatMap((w) => [...spellingsOf(w)].flatMap(stems)) : [...keysOf(words, language)].map((key) => key.split(" ")[0]!);
  return (line) => {
    const text = language === "ja" ? toHiragana(line) : lookupKey(line, language);
    return starts.some((start) => text.includes(start));
  };
}

/** Where one of these words may be written in a Japanese line, going by its letters. Whether it is that word, only the dictionary can tell. */
export function japaneseAt(words: KnownWord[]): RangeAt {
  const bySpelling = new Map<string, KnownWord[]>();
  for (const w of words) for (const spelling of spellingsOf(w)) bySpelling.set(spelling, [...(bySpelling.get(spelling) ?? []), w]);
  const byFirst = Map.groupBy([...bySpelling.keys()].flatMap(stems), (stem) => stem[0]!);
  return (line, start, ends) => {
    const text = toHiragana(line.slice(start, start + LONGEST));
    // Taking a form apart is slow, so it is done only where a saved word can begin.
    if (!byFirst.get(text[0]!)?.some((stem) => text.startsWith(stem))) return null;
    let length = 0;
    while (length < text.length && isJapanese(text[length]!)) length++;
    for (; length > 0; length--) {
      const piece = text.slice(0, length);
      // A word may also end in the middle of a piece when kanji vouch for it: 勉強 is in 勉強中, but 人 is not in
      // 人間, はし is not in はしる, and 飲む is not in 飲み物.
      const whole = ends.has(start + length);
      if (!whole && (length === 1 || writtenInKana(piece))) continue;
      const forms = deinflect(piece).filter((c) => bySpelling.get(c.term)?.some((w) => classMatches(c.class, w.pos)));
      const isHere = whole ? forms.length > 0 : forms.some((c) => c.steps.length === 0 || writtenInKana(text[length] ?? ""));
      if (isHere) return [start, start + length];
    }
    return null;
  };
}

function others(words: KnownWord[], language: string): RangeAt {
  const keys = keysOf(words, language);
  return (line, start, ends) => {
    for (const piece of candidates(line.slice(start, start + 80), language)) {
      if (!keys.has(lookupKey(piece, language))) continue;
      // Not always right at the start: "homme" is in "l'homme".
      const from = line.indexOf(piece, start);
      if (from < 0 || (unspaced(language) && piece.length < 2 && !ends.has(from + piece.length))) continue;
      return [from, from + piece.length];
    }
    return null;
  };
}
