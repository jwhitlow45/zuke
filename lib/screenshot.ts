/** Finds the video in a screenshot of Zuke's own page. No server code, so the browser can import it. */

type Size = { width: number; height: number };
export type Pixels = Size & { data: Uint8ClampedArray };
export type Color = [red: number, green: number, blue: number];

/** How much two shades of what is one color can differ. Phones save screenshots in other colors than a page has, and some as a JPEG. */
const SAME = 8;
/** In CSS pixels: how far from the edge of the video its surroundings are looked at, and how round its corners are. */
const CLEAR = 3, CORNER = 18;

/** How many pixels of a picture make one of the page, if it can be a screenshot of the whole screen. */
export function scaleOf(picture: Size, screen: Size): number | null {
  const scale = picture.width / screen.width;
  return Math.abs((picture.height / screen.height) / scale - 1) < 0.02 ? scale : null;
}

/**
 * Where the video is. How wide and how high it is and how far from the side are known from the page, so only its top is
 * looked for. The page is plain above it, below it, and beside it: `ground` is its color, and `surface` that of the transcript,
 * which is right below a video as wide as the screen. From its top and from its bottom, the first rows that are in neither
 * are equally far in, and not always at its edge: the black bars of a video look like a black page. The strokes of a text
 * and the lines of a table can fill a row, but not several in a row, so another app is not taken for the page.
 */
export function videoIn({ data, width, height }: Pixels, scale: number, video: { left: number } & Size, { ground, surface }: { ground: Color; surface: Color }): { left: number; top: number } & Size | null {
  const [left, wide, high, clear, corner] = [video.left, video.width, video.height, CLEAR, CORNER].map((n) => Math.round(n * scale)) as [number, number, number, number, number];
  const is = (x: number, y: number, color: Color) => { const at = (y * width + x) * 4; return color.every((c, i) => Math.abs(data[at + i]! - c) <= SAME); };
  const colorAt = (x: number, y: number) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)] as Color;
  /** Each row is asked about for many a place. */
  const once = <T,>(ask: (y: number) => T) => { const known: T[] = []; return (y: number) => (known[y] ??= ask(y)); };
  const plain = once((y) => { const color = colorAt(0, y); for (let x = 1; x < width; x++) if (!is(x, y, color)) return false; return true; });
  const filled = once((y) => {
    let other = 0;
    for (let x = left + corner; x < left + wide - corner; x += 2) if (!is(x, y, ground) && !is(x, y, surface)) other++;
    return other > (wide - 2 * corner) / 4;
  });
  /** How far in the picture starts, from an edge of the video. */
  const bar = (edge: number, inward: 1 | -1) => {
    for (let far = clear, rows = 0; far < high / 2; far++) {
      rows = filled(edge + inward * far) ? rows + 1 : 0;
      if (rows > 2 * clear) return far - rows;
    }
    return Infinity;
  };
  const margins = left > clear, sides = margins ? [left - clear, left + wide + clear - 1] : [];

  const fits = (top: number) => {
    const bottom = top + high - 1;
    if (!plain(top - clear) || !is(0, top - clear, ground) || !plain(bottom + clear) || !is(0, bottom + clear, margins ? ground : surface)) return false;
    for (let y = top; y <= bottom; y += clear) if (!sides.every((x) => is(x, y, ground))) return false;
    return Math.abs(bar(top, 1) - bar(bottom, -1)) <= clear;
  };
  // It also fits a little higher and lower, by as much as it was looked at from afar.
  let best = { from: 0, count: 0 }, run = best;
  for (let top = clear; top + high + clear <= height; top++) {
    run = !fits(top) ? { from: top + 1, count: 0 } : { from: run.from, count: run.count + 1 };
    if (run.count > best.count) best = run;
  }
  return best.count ? { left, top: best.from + Math.floor(best.count / 2), width: Math.min(wide, width - left), height: high } : null;
}
