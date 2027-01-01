import { endsSentence, type BookLine } from "./bookText";
import { wordSplitter } from "./known";

/** Text that was read in a picture. No server code, so the browser can import it. */

/** The most a page sends, and the server takes: pixels on either side, and bytes of a JPEG. */
export const LONGEST_SIDE = 2560, LARGEST_PICTURE = 8_000_000;

type Share = [x: number, y: number];

/** A row or a column of text. Places are shares of the picture's width and height. */
export type PictureRow = {
  text: string;
  /** Rows with the same number belong together, such as those of one speech bubble. */
  block: number;
  /** Where it starts, and from there to its end and across it. It can be slanted. */
  from: Share; along: Share; across: Share;
  /** How far along it each character's part ends, from 0 to 1, for each UTF-16 unit of the text. The parts leave no gaps. */
  ends: number[];
  /** Whether it is a column, read from its top. */
  upright?: true;
};

/** A line made of the rows that belong together, one after another. `breaks` are where a row begins, except the first. */
export type PictureLine = { text: string; breaks: number[] };
/** Which line a row became part of, and from where. */
export type RowSpot = { line: number; at: number };

/** The most characters in one line, unless a single row has more. The list of words looks up a whole line at once. */
const LONGEST = 400;
/** Two of these on both sides would become one word. Japanese has no space where a row ends. */
const [ENDS_LATIN, STARTS_LATIN] = [/[\p{Script=Latin}\p{N}]$/u, /^[\p{Script=Latin}\p{N}]/u];

function joined(rows: PictureRow[]) {
  let text = "";
  const starts = rows.map((r) => {
    if (ENDS_LATIN.test(text) && STARTS_LATIN.test(r.text)) text += " ";
    const at = text.length;
    text += r.text;
    return at;
  });
  return { text, starts };
}

/** How many of these rows make one line: all of them, or as many as end where a sentence does, or else a word. */
function inOneLine(rows: PictureRow[]): number {
  const { text, starts } = joined(rows);
  if (text.length <= LONGEST) return rows.length;
  const ends = starts.map((at, i) => ({ count: i, at })).filter(({ count, at }) => count > 0 && at <= LONGEST);
  const words = wordSplitter("ja"), between = new Set(words && [...words.segment(text)].map((w) => w.index));
  const best = ends.findLast(({ at }) => endsSentence(text.slice(0, at))) ?? ends.findLast(({ at }) => between.has(at)) ?? ends.at(-1);
  return best?.count ?? 1;
}

export function linesOf(rows: PictureRow[]): { lines: PictureLine[]; spots: RowSpot[] } {
  const lines: PictureLine[] = [], spots: RowSpot[] = [];
  for (let from = 0; from < rows.length; ) {
    const after = rows.findIndex((r, i) => i > from && r.block !== rows[from]!.block), block = rows.slice(from, after < 0 ? undefined : after);
    const own = block.slice(0, inOneLine(block)), { text, starts } = joined(own);
    spots.push(...starts.map((at) => ({ line: lines.length, at })));
    lines.push({ text, breaks: starts.slice(1) });
    from += own.length;
  }
  return { lines, spots };
}

/** Part of a line, with a line break where a row ends in it. */
export function withBreaks(text: string, breaks: number[], from = 0, to = text.length): string {
  const cuts = [from, ...breaks.filter((at) => at > from && at < to), to];
  return cuts.slice(1).map((end, i) => text.slice(cuts[i], end)).join("\n");
}

/**
 * The character at a point, in the row there or in the nearest one no further away than `reach`. The point is
 * measured from the corner of the picture, and all of it in the pixels of the picture as it is drawn.
 */
export function characterAt(rows: PictureRow[], [x, y]: [x: number, y: number], [width, height]: [width: number, height: number], reach: number): { row: number; at: number } | null {
  let best: { row: number; far: number; share: number } | null = null;
  for (const [row, { from, along, across }] of rows.entries()) {
    /** How far the point is along one side of the row, how long that is, and how far beyond it the point is. */
    const measure = ([dx, dy]: Share) => {
      const [sx, sy] = [dx * width, dy * height], long = Math.hypot(sx, sy), at = ((x - from[0] * width) * sx + (y - from[1] * height) * sy) / long;
      return { share: at / long, beyond: Math.max(0, -at, at - long) };
    };
    const a = measure(along), b = measure(across), beyond = Math.hypot(a.beyond, b.beyond);
    // In two that overlap, it is meant for the one whose middle is nearer.
    const far = beyond || Math.abs(b.share - 0.5) - 1;
    if (beyond <= reach && (!best || far < best.far)) best = { row, far, share: a.share };
  }
  if (!best) return null;
  const { row, share } = best, { ends } = rows[row]!, at = ends.findIndex((end) => share < end);
  // The two units of one character end at the same place, so this is its first.
  return { row, at: at < 0 ? ends.indexOf(ends.at(-1)!) : at };
}

/** The parts of the rows that a stretch of a line is on. */
export function rowsUnder(rows: PictureRow[], spots: RowSpot[], line: number, [from, to]: [from: number, to: number]): { row: number; from: number; to: number }[] {
  return spots.flatMap((spot, row) => {
    const [first, last] = [Math.max(0, from - spot.at), Math.min(rows[row]!.text.length, to - spot.at)];
    return spot.line === line && last > first ? [{ row, from: first, to: last }] : [];
  });
}

/** The corners around part of a row, in turn. */
export function cornersOf({ from, along, across, ends }: PictureRow, first = 0, last = ends.length): Share[] {
  const at = (share: number, side: number): Share => [from[0] + along[0] * share + across[0] * side, from[1] + along[1] * share + across[1] * side];
  const [start, end] = [first ? ends[first - 1]! : 0, ends[last - 1]!];
  return [at(start, 0), at(end, 0), at(end, 1), at(start, 1)];
}

/** A speech bubble that Zuke read on a page of a manga. Those a volume comes with know nothing of their rows. */
export type FoundBubble = BookLine & Pick<PictureLine, "breaks"> & { page: number; found: true };
/** Any line of a book that is open. */
export type OpenLine = BookLine & Partial<Pick<FoundBubble, "breaks" | "found">>;

export function bubblesOf(rows: PictureRow[], page: number): FoundBubble[] {
  const { lines, spots } = linesOf(rows), share = (value: number) => Math.min(1, Math.max(0, value));
  return lines.map((line, number) => {
    const corners = rows.flatMap((row, i) => (spots[i]!.line === number ? cornersOf(row) : [])), xs = corners.map(([x]) => share(x)), ys = corners.map(([, y]) => share(y));
    return { ...line, found: true, page, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
}
