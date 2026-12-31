/**
 * Finds and reads Japanese text in a picture with the two models of
 * PP-OCRv6_manga: one says where there is text, the other reads one row or
 * column of it. This is everything around them, without a line of server code.
 *
 * Numbers without a comment are the settings the model was made with. The rest
 * were chosen on pictures with known text.
 */

/** Red, green, and blue for each pixel. */
export type Pixels = { width: number; height: number; data: Uint8Array };
/** Has a model answer to numbers in a shape. */
export type Model = (numbers: Float32Array<ArrayBuffer>, shape: number[]) => Promise<{ data: Float32Array; dims: readonly number[] }>;
export type Models = { find: Model; read: Model; /** Every character the second one knows, one on each line. */ letters: string };

type Point = [x: number, y: number];
/** A row or a column of text, in pixels: where it starts, from there to its end, and from there across it. It can be slanted. */
export type Strip = { from: Point; along: Point; across: Point; upright: boolean };
/** `ends` is how far along the strip each character ends, from 0 to 1, for each UTF-16 unit of the text. */
export type Reading = Strip & { text: string; ends: number[] };

const LONG_SIDE = 960, STEP = 32;
const TEXT_FROM = 0.15, PIECE_FROM = 0.25, GROWS = 1.4, THINNEST = 3;
/** How sure the reading of a piece has to be. What is under it is mostly no text at all. */
const SURE = 0.5;
/** What the second model wants a row to be tall, and how far apart its answers are. */
const TALL = 48, APART = 8, LONGEST = 3200;
/** A page full of noise could otherwise take minutes, and more letters than any screen holds would not fit into what is asked about them next. */
const MOST_PIECES = 200, MOST_LETTERS = 15_000;

/** The rows and columns of text in a picture, in the order they are read, those that belong together in one list. The smallest are left out where there are too many. */
export async function readText(picture: Pixels, { find, read, letters }: Models): Promise<Reading[][]> {
  const symbols = ["", ...letters.replaceAll("\r", "").replace(/\n$/, "").split("\n"), " "];
  const readings: Reading[] = [];
  let left = MOST_LETTERS;
  for (const strip of (await findText(picture, find)).slice(0, MOST_PIECES)) {
    const width = Math.min(LONGEST, Math.max(16, Math.round((TALL * long(strip)) / thick(strip))));
    const { data, dims } = await read(cutOut(picture, strip, width, TALL, { mean: [0.5, 0.5, 0.5], spread: [0.5, 0.5, 0.5] }), [1, 3, TALL, width]);
    const reading = decode(data, dims[2]!, symbols, width);
    if (!reading) continue;
    if ((left -= reading.text.length) < 0) break;
    readings.push({ ...strip, ...reading });
  }
  return inOrder(withoutFurigana(readings));
}

// ------------------------------------------------------------- where text is

/** The largest first. */
async function findText(picture: Pixels, find: Model): Promise<Strip[]> {
  const { width, height } = picture, longer = Math.max(width, height), shorter = Math.min(width, height);
  // A long narrow picture gets as many pixels as one of 4 by 3, or its text would become too small to find.
  const scale = longer / shorter > 2 ? Math.min(1, Math.sqrt((0.75 * LONG_SIDE ** 2) / (width * height))) : LONG_SIDE / longer;
  const fit = (side: number) => Math.max(STEP, Math.round((side * scale) / STEP) * STEP);
  const [w, h] = [fit(width), fit(height)];
  const whole = { from: [0, 0], along: [width, 0], across: [0, height] } satisfies Omit<Strip, "upright">;
  const { data } = await find(cutOut(picture, whole, w, h, { mean: [0.406, 0.456, 0.485], spread: [0.225, 0.224, 0.229] }), [1, 3, h, w]);
  return pieces(data, w, h).map((box) => stripOf(box, width / w, height / h)).sort((a, b) => long(b) * thick(b) - long(a) * thick(a));
}

/** A rectangle by its middle, its sides, and how far it is turned. */
type Box = { x: number; y: number; w: number; h: number; turn: number };

/** What of a map touches and is likely text, each piece as the smallest rectangle around it. */
export function pieces(likely: Float32Array, w: number, h: number): Box[] {
  const seen = new Uint8Array(w * h), waiting = new Int32Array(w * h), found: Box[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !(likely[start]! > TEXT_FROM)) continue;
    let left = 1, sum = 0, count = 0;
    /** The first and the last pixel of each row of the piece, which is all its outline needs. */
    const first = new Map<number, number>(), last = new Map<number, number>();
    waiting[0] = start;
    seen[start] = 1;
    while (left) {
      const at = waiting[--left]!, x = at % w, y = (at / w) | 0;
      sum += likely[at]!;
      count++;
      first.set(y, Math.min(first.get(y) ?? x, x));
      last.set(y, Math.max(last.get(y) ?? x, x));
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
          const next = ny * w + nx;
          if (seen[next] || !(likely[next]! > TEXT_FROM)) continue;
          seen[next] = 1;
          waiting[left++] = next;
        }
      }
    }
    if (count < 4 || sum / count < PIECE_FROM) continue;
    const corners = [...first].flatMap(([y, x]): Point[] => [[x, y], [x, y + 1]]).concat([...last].flatMap(([y, x]): Point[] => [[x + 1, y], [x + 1, y + 1]]));
    const box = smallestAround(outline(corners));
    // The model marks only the core of each letter. This much more is the area of the piece over its rim.
    const more = (count * GROWS) / (box.w + box.h);
    box.w += more;
    box.h += more;
    if (Math.min(box.w, box.h) >= THINNEST) found.push(box);
  }
  return found;
}

/** The points at the outside of all of them, one after another around it. */
function outline(points: Point[]): Point[] {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (all: Point[]) => {
    const kept: Point[] = [];
    for (const p of all) {
      for (; kept.length > 1; kept.pop()) {
        const [a, b] = kept.slice(-2) as [Point, Point];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
      }
      kept.push(p);
    }
    kept.pop();
    return kept;
  };
  return [...half(points), ...half([...points].reverse())];
}

/** The smallest rectangle that has one side along one side of the outline. */
function smallestAround(points: Point[]): Box {
  const turnedBy = (turn: number): Box => {
    const cos = Math.cos(turn), sin = Math.sin(turn);
    let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of points) {
      const a = x * cos + y * sin, b = y * cos - x * sin;
      left = Math.min(left, a);
      right = Math.max(right, a);
      top = Math.min(top, b);
      bottom = Math.max(bottom, b);
    }
    const [a, b] = [(left + right) / 2, (top + bottom) / 2];
    return { x: a * cos - b * sin, y: a * sin + b * cos, w: right - left, h: bottom - top, turn };
  };
  const straight = turnedBy(0);
  let best = straight;
  points.forEach(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length]!, angle = Math.atan2(ny - y, nx - x);
    const box = turnedBy(angle - Math.round(angle / (Math.PI / 2)) * (Math.PI / 2));
    if (box.w * box.h < best.w * best.h) best = box;
  });
  // A small turn is a ragged edge more often than a slanted line, and a short piece says nothing about its angle.
  const isStraight = Math.abs(best.turn) < (2 * Math.PI) / 180 || Math.max(best.w, best.h) < 2 * Math.min(best.w, best.h) || best.w * best.h > 0.93 * straight.w * straight.h;
  return isStraight ? straight : best;
}

/** A row is read from its left, a column from its top, with what comes after it to its left. */
function stripOf({ x, y, w, h, turn }: Box, scaleX: number, scaleY: number): Strip {
  const cos = Math.cos(turn), sin = Math.sin(turn), upright = h > w;
  const along: Point = upright ? [-sin * h * scaleX, cos * h * scaleY] : [cos * w * scaleX, sin * w * scaleY];
  const across: Point = upright ? [-cos * w * scaleX, -sin * w * scaleY] : [-sin * h * scaleX, cos * h * scaleY];
  return { from: [x * scaleX - (along[0] + across[0]) / 2, y * scaleY - (along[1] + across[1]) / 2], along, across, upright };
}

const long = ({ along }: Strip) => Math.hypot(...along);
const thick = ({ across }: Strip) => Math.hypot(...across);

// ------------------------------------------------------------------- pixels

/** At most this many samples for one pixel of a smaller copy. Without any, thin strokes would fall between two of them. */
const MOST_SAMPLES = 6;

/**
 * A strip as a straight picture of the size a model wants, in the form it wants: all of the blue, then the green, then
 * the red, each less its mean and over its spread. A column comes out lying on its side.
 */
function cutOut({ data, width, height }: Pixels, { from, along, across }: Omit<Strip, "upright">, w: number, h: number, { mean, spread }: { mean: Point3; spread: Point3 }): Float32Array<ArrayBuffer> {
  const out = new Float32Array(3 * w * h), size = w * h;
  const [stepX, stepY] = [along[0] / w, along[1] / w], [downX, downY] = [across[0] / h, across[1] / h];
  const samples = (x: number, y: number) => Math.max(1, Math.min(MOST_SAMPLES, Math.round(Math.hypot(x, y) / 1.5)));
  const wide = samples(stepX, stepY), tall = samples(downX, downY), share = 1 / (wide * tall * 255);
  for (let row = 0, at = 0; row < h; row++) {
    for (let column = 0; column < w; column++, at++) {
      let red = 0, green = 0, blue = 0;
      for (let j = 0; j < tall; j++) {
        for (let i = 0; i < wide; i++) {
          const a = column + (i + 0.5) / wide, b = row + (j + 0.5) / tall;
          const x = Math.min(width - 1, Math.max(0, from[0] + a * stepX + b * downX - 0.5)), y = Math.min(height - 1, Math.max(0, from[1] + a * stepY + b * downY - 0.5));
          // Between four pixels, each counts by how close it is.
          const left = x | 0, top = y | 0, right = Math.min(left + 1, width - 1), bottom = Math.min(top + 1, height - 1), dx = x - left, dy = y - top;
          const p = (top * width + left) * 3, q = (top * width + right) * 3, r = (bottom * width + left) * 3, s = (bottom * width + right) * 3;
          const ofP = (1 - dx) * (1 - dy), ofQ = dx * (1 - dy), ofR = (1 - dx) * dy, ofS = dx * dy;
          red += data[p]! * ofP + data[q]! * ofQ + data[r]! * ofR + data[s]! * ofS;
          green += data[p + 1]! * ofP + data[q + 1]! * ofQ + data[r + 1]! * ofR + data[s + 1]! * ofS;
          blue += data[p + 2]! * ofP + data[q + 2]! * ofQ + data[r + 2]! * ofR + data[s + 2]! * ofS;
        }
      }
      out[at] = (blue * share - mean[0]) / spread[0];
      out[at + size] = (green * share - mean[1]) / spread[1];
      out[at + 2 * size] = (red * share - mean[2]) / spread[2];
    }
  }
  return out;
}
type Point3 = [number, number, number];

// --------------------------------------------------------------- characters

/**
 * The model answers for every few pixels which symbol is most likely there, or none. A symbol that is said several
 * times in a row is one character, in the middle of where it was said. Null for what is no text.
 */
export function decode(answers: Float32Array, known: number, symbols: string[], width: number): Pick<Reading, "text" | "ends"> | null {
  const said: { text: string; first: number; last: number; sure: number }[] = [];
  for (let t = 0, before = 0; t < Math.min(answers.length / known, Math.ceil(width / APART)); t++) {
    let best = 0;
    for (let i = 1; i < known; i++) if (answers[t * known + i]! > answers[t * known + best]!) best = i;
    const sure = answers[t * known + best]!, same = best === before ? said.at(-1) : undefined;
    if (best && same) Object.assign(same, { last: t, sure: Math.max(same.sure, sure) });
    else if (best) said.push({ text: symbols[best]!, first: t, last: t, sure });
    before = best;
  }
  if (said.reduce((sum, c) => sum + c.sure, 0) < SURE * said.length) return null;
  while (/^\s*$/u.test(said.at(-1)?.text ?? "x")) said.pop();
  while (/^\s*$/u.test(said[0]?.text ?? "x")) said.shift();
  const text = said.map((c) => c.text).join("");
  if (!/[\p{L}\p{N}]/u.test(text)) return null;
  const middle = ({ first, last }: (typeof said)[number]) => ((first + last + 1) / 2) * (APART / width);
  // Halfway to the next one.
  const ends = said.flatMap((c, i) => Array.from(c.text.split(""), () => (said[i + 1] ? Math.min(1, (middle(c) + middle(said[i + 1]!)) / 2) : 1)));
  return { text, ends };
}

// -------------------------------------------------------------------- order

/** From where to where a strip goes in the direction it is read, and in the direction the next one is in. Both grow as somebody reads on. */
function reach({ from, along, across }: Strip, upright: boolean) {
  const [xs, ys] = [0, 1].map((i) => [from[i]!, from[i]! + along[i]!, from[i]! + across[i]!, from[i]! + along[i]! + across[i]!]) as [number[], number[]];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return upright ? { start: top, end: bottom, before: -right, after: -left } : { start: left, end: right, before: top, after: bottom };
}

const isKana = (text: string) => [...text].filter((c) => /[\u3041-\u30ff]/.test(c)).length >= 0.6 * [...text].length;

/** Leaves out the small kana over the kanji of a row, or beside those of a column. */
export function withoutFurigana(all: Reading[]): Reading[] {
  return all.filter((small) => !(isKana(small.text) && all.some((line) => {
    // One or two of them can be taller than wide beside a row, or the other way around.
    if (line === small || (line.upright !== small.upright && [...small.text].length > 2) || thick(line) <= 1.45 * thick(small)) return false;
    const s = reach(small, line.upright), l = reach(line, line.upright), room = l.before - s.after;
    const beside = Math.min(s.end, l.end) - Math.max(s.start, l.start);
    return beside > 0.6 * (s.end - s.start) && room < 0.5 * thick(line) && room > -0.45 * thick(line) && (s.before + s.after) / 2 < l.before + 0.25 * thick(line);
  })));
}

/** Rows that belong together in one list, and all of it in the order it is read: columns from the right, rows from the top. */
export function inOrder(all: Reading[]): Reading[][] {
  const group = all.map((_, i) => i);
  const rootOf = (i: number): number => (group[i] === i ? i : (group[i] = rootOf(group[i]!)));
  const own = all.map((r) => reach(r, r.upright));
  all.forEach((a, i) => {
    for (let j = i + 1; j < all.length; j++) {
      const b = all[j]!, [p, q] = [own[i]!, own[j]!], thicker = Math.max(thick(a), thick(b));
      if (a.upright !== b.upright || thicker > 1.6 * Math.min(thick(a), thick(b))) continue;
      const shared = Math.min(p.end, q.end) - Math.max(p.start, q.start), room = Math.max(p.before, q.before) - Math.min(p.after, q.after);
      if (shared > 0.3 * Math.min(p.end - p.start, q.end - q.start) && room < 1.4 * thicker) group[rootOf(i)] = rootOf(j);
    }
  });
  const middle = (r: Reading) => { const { before, after } = reach(r, r.upright); return (before + after) / 2; };
  const blocks = [...Map.groupBy(all, (r) => rootOf(all.indexOf(r))).values()].map((rows) => {
    rows.sort((a, b) => {
      const apart = middle(a) - middle(b);
      return Math.abs(apart) < 0.5 * Math.min(thick(a), thick(b)) ? reach(a, a.upright).start - reach(b, b.upright).start : apart;
    });
    const at = rows.map((r) => reach(r, false));
    return { rows, left: Math.min(...at.map((p) => p.start)), right: Math.max(...at.map((p) => p.end)), top: Math.min(...at.map((p) => p.before)), bottom: Math.max(...at.map((p) => p.after)) };
  });
  const fromRight = all.filter((r) => r.upright).length > all.length / 2;
  const ordered: Reading[][] = [];
  for (const left = blocks.sort((a, b) => a.top - b.top); left.length; ) {
    // The highest one, or whichever of those beside it is read first. Beside means that they share half their height.
    const highest = left[0]!;
    const beside = left.filter((b) => Math.min(highest.bottom, b.bottom) - Math.max(highest.top, b.top) > 0.5 * Math.min(highest.bottom - highest.top, b.bottom - b.top));
    const next = beside.reduce((a, b) => ((fromRight ? b.right > a.right : b.left < a.left) ? b : a));
    ordered.push(next.rows);
    left.splice(left.indexOf(next), 1);
  }
  return ordered;
}
