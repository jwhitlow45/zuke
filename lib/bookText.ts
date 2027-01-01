import type { Ruby } from "./ruby";

/** How the text of a book is kept. No server code: the page uses it too. */

export type BookLine = {
  text: string;
  /** The readings printed in the book. They are never part of the text itself. */
  rubies?: Ruby[];
  heading?: true;
  /** It goes on in the same paragraph as the line before. Long paragraphs are cut where a sentence ends. */
  on?: true;
  /** The book leaves room above it, as between two scenes. */
  gap?: true;
  /** A picture instead of text, by its number. */
  picture?: number;
  /** For a manga: its page, and where the bubble is on it, from 0 to 1: left, top, right, bottom. */
  page?: number; box?: [number, number, number, number]; upright?: true;
};

/** By the number of the picture. A page of a manga keeps its name in the file, which is how text added later finds it. */
export type Pictures = [width: number, height: number, name?: string][];

/** Letters and digits, which is what people who count what they read go by. */
export const lettersIn = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

/** Where the place moves along: a line of text, or a page of a manga. */
export const placeOfLine = (line: BookLine, index: number) => line.page ?? index;

/**
 * Where a link from a saved word leads: `p` is the line it is in, and `page` the page of a manga whose text Zuke read, since
 * that line is gone the next time. Both count from 0. `bubble` is the line that opens with it.
 */
export function linkedPlace({ kind, pictures }: { kind: string; pictures: Pictures }, lines: BookLine[], { p, page }: { p?: string; page?: string }): { place: number; bubble?: number } {
  const within = (value: string | undefined, count: number) => Math.min(Math.max(0, Math.floor(Number(value)) || 0), Math.max(0, count - 1));
  const line = within(p, lines.length);
  if (kind !== "manga") return { place: line };
  return page === undefined && lines[line] ? { place: lines[line].page ?? 0, bubble: line } : { place: within(page, pictures.length) };
}

/** Longer paragraphs are cut, so the place and what was read are known well enough inside them, and one request can carry each piece. */
const LONG = 260, LONGEST = 420;
const ENDING = String.raw`[。！？!?.…]+[」』）)"”’\]]*\s*`, SENTENCE_END = new RegExp(ENDING, "gu"), ENDED = new RegExp(`${ENDING}$`, "u");
export const endsSentence = (text: string) => ENDED.test(text);

/** A paragraph in pieces that each end where a sentence does, or at least not inside a word with its reading over it. */
export function inPieces(line: BookLine): BookLine[] {
  const { text, rubies = [], ...rest } = line;
  if (text.length <= LONGEST) return [line];
  const pieces: BookLine[] = [];
  let from = 0, next = 0;
  while (from < text.length) {
    let to = text.length;
    if (to - from > LONGEST) {
      const ahead = text.slice(from, from + LONGEST);
      const ends = [...ahead.matchAll(SENTENCE_END)].map((m) => m.index + m[0].length).filter((at) => at < LONGEST);
      to = from + (ends.find((end) => end >= LONG) ?? ends.at(-1) ?? (ahead.search(/[、,\s][^、,\s]*$/) + 1 || LONGEST));
    }
    const own: Ruby[] = [];
    for (; next < rubies.length && rubies[next]![0] < to; next++) {
      const [at, length, kana] = rubies[next]!;
      if (at + length > to && at > from) { to = at; break; }
      to = Math.max(to, at + length);
      own.push([at - from, length, kana]);
    }
    // Never through one of the characters that take two units.
    if (/[\uDC00-\uDFFF]/.test(text[to] ?? "")) to++;
    pieces.push({ ...(from ? { on: true as const } : rest), text: text.slice(from, to), ...(own.length && { rubies: own }) });
    from = to;
  }
  return pieces;
}

/** The sentence around a word, for its card, since a paragraph can be a page long. */
export function sentenceAround(text: string, from: number, to: number, language: string): { start: number; text: string } {
  if (typeof Intl.Segmenter !== "function") return { start: 0, text };
  let start = 0, end = text.length;
  for (const s of new Intl.Segmenter(language, { granularity: "sentence" }).segment(text)) {
    if (s.index <= from) start = s.index;
    if (s.index + s.segment.length >= to) { end = s.index + s.segment.length; break; }
  }
  const whole = text.slice(start, end);
  return { start: start + whole.length - whole.trimStart().length, text: whole.trim() };
}

/** Postgres writes ranges as {[0,12),[15,20)}, with the end left out of each. */
export type Range = [from: number, to: number];
export const rangesIn = (written: string): Range[] => [...written.matchAll(/\[(\d+),(\d+)\)/g)].map(([, from, to]) => [Number(from), Number(to)]);
export const writeRanges = (ranges: Range[]) => `{${ranges.map(([from, to]) => `[${from},${to})`).join(",")}}`;
export const isIn = (ranges: Range[], place: number) => ranges.some(([from, to]) => place >= from && place < to);

/** What a chapter is called where it has no title of its own. */
export const chapterName = (title: string | null, number: number) => title ?? `Chapter\u00a0${number + 1}`;

/** The pages of a manga as they are seen together. The cover is alone, as on a real one, and so is a picture that spans two pages. */
export function spreadsOf(pictures: Pictures, two: boolean): number[][] {
  if (!two) return pictures.map((_, i) => [i]);
  const wide = (i: number) => pictures[i]![0] > pictures[i]![1];
  const spreads: number[][] = [];
  pictures.forEach((_, i) => {
    const last = spreads.at(-1);
    if (i > 1 && last?.length === 1 && last[0]! > 0 && !wide(last[0]!) && !wide(i)) last.push(i);
    else spreads.push([i]);
  });
  return spreads;
}

/** Places next to each other as ranges, to say what was read in few words. */
export function asRanges(places: Iterable<number>): Range[] {
  const ranges: Range[] = [];
  for (const place of [...places].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && place <= last[1]) last[1] = Math.max(last[1], place + 1);
    else ranges.push([place, place + 1]);
  }
  return ranges;
}
