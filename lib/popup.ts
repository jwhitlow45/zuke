/** Where a word opens at its line in a transcript, on a screen wide enough for it to be a pop-up. All in pixels, from the same corner. */

export type Box = { left: number; right: number; top: number; bottom: number };
/** `text` is where the words of the line end, and `word` where the one that was opened begins. */
export type LineBox = Box & { text: number; word: number };
export type Side = "below" | "above" | "beside";
/** From the top or from the bottom, so it grows away from the line. `tall` is as tall as it may get. */
export type Place = { left: number; width: number; tall: number; top: number } | { left: number; width: number; tall: number; bottom: number };

/** As narrow as it is still easy to read. */
export const NARROW = 300;
const WIDE = 380, TALL = 460;
/** Room for the word, how it is said, and a few meanings. */
const ENOUGH = 240;
/** With less than this, hiding the end of the line is better. */
const LEAST = 150;
const GAP = 4, GAP_BESIDE = 14;
/** From its edge to its text, which then starts right under the word. */
const INSIDE = 15;

/** Whether there is room for one at all, over a transcript this tall. */
export const popsUpOver = (tall: number): boolean => tall >= LEAST;

/** Under its line where that has room, which leaves everything up to it to read. */
export function sideOf(line: LineBox, room: Box): Side {
  const below = room.bottom - line.bottom, above = line.top - room.top;
  if (below >= ENOUGH) return "below";
  if (above >= ENOUGH) return "above";
  if (room.right - line.text - GAP_BESIDE >= NARROW || Math.max(below, above) < LEAST) return "beside";
  return below >= above ? "below" : "above";
}

export function placeAt(side: Side, line: LineBox, room: Box): Place {
  const most = room.right - room.left;
  if (side === "beside") {
    const width = Math.min(WIDE, most, Math.max(NARROW, room.right - line.text - GAP_BESIDE));
    return { left: Math.min(line.text + GAP_BESIDE, room.right - width), width, top: room.top, tall: Math.min(TALL, room.bottom - room.top) };
  }
  const width = Math.min(WIDE, most), left = Math.max(room.left, Math.min(line.word - INSIDE, room.right - width));
  return side === "below"
    ? { left, width, top: line.bottom + GAP, tall: Math.min(TALL, room.bottom - line.bottom - GAP) }
    : { left, width, bottom: line.top - GAP, tall: Math.min(TALL, line.top - GAP - room.top) };
}
