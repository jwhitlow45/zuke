/**
 * Where to move a video while a phone turns, for it to go straight to its new place.
 *
 * An iPhone draws the page in its new shape at once, then turns it around the
 * middle of the screen while it grows or shrinks to its new width. A video near
 * the top edge swings out over the side that way, and back in. What is worked
 * out here is the opposite of that swing.
 */

/** A picture on a page that stands still: its center and width, how far it is turned on the page, the size of the page, and how far iOS has the page turned. */
export type Still = { x: number; y: number; width: number; turn: number; page: [width: number, height: number]; angle: number };
export type Shift = { x: number; y: number; turn: number; scale: number };

/** The status bar of the phones with a notch. An older phone's is lower, and then the page's height tells. */
const STATUS_BAR = 59;

const between = (a: number, b: number, at: number) => a + (b - a) * at;
const rotate = (x: number, y: number, degrees: number): [number, number] => {
  const a = (degrees * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};

/** How far something has come that starts and stops slowly, as iOS moves things: the height of CSS's "ease-in-out" at a time from 0 to 1. */
export function eased(time: number): number {
  let low = 0, high = 1;
  for (let i = 0; i < 24; i++) {
    const t = (low + high) / 2;
    if (1.26 * t * (1 - t) ** 2 + 1.74 * t * t * (1 - t) + t ** 3 < time) low = t; else high = t;
  }
  return 3 * high * high * (1 - high) + high ** 3;
}

/** The same for something on a spring: a little too far at about half the time, and then back. */
export const sprung = (time: number) => (time >= 1 ? 1 : 1 - Math.exp(-5.6 * time) * (Math.cos(5.7 * time) + (5.6 / 5.7) * Math.sin(5.7 * time)));

/**
 * `screen` is the phone's short and long side. `at` goes from 0, before the turn,
 * to 1, after it, and is how far iOS has come. `own` is how far the picture is to
 * have come by then, which may go past 1 for a bounce.
 */
export function straighten(from: Still, to: Still, [short, long]: [number, number], at: number, own = at): Shift {
  const sides = (s: Still): [number, number] => (s.angle % 180 ? [long, short] : [short, long]);
  /** The corner of the page on a screen held that way. */
  const corner = (s: Still): [number, number] => (s.angle % 180 ? [(long - s.page[0]) / 2, 0] : [0, Math.min(long - s.page[1], STATUS_BAR)]);
  /** From the middle of the screen, on the phone itself, which does not turn. */
  const spot = (s: Still) => {
    const [w, h] = sides(s), [left, top] = corner(s);
    return rotate(left + s.x - w / 2, top + s.y - h / 2, s.angle);
  };
  const [a, b] = [spot(from), spot(to)];
  const angle = between(from.angle, to.angle, at);
  const [x, y] = rotate(between(a[0], b[0], own), between(a[1], b[1], own), -angle);
  const grown = between(from.page[0], to.page[0], at) / to.page[0];
  const middle = (i: 0 | 1) => between(sides(from)[i], sides(to)[i], at) / 2 - between(corner(from)[i], corner(to)[i], at);
  // Halfway it lies across the screen, where a wide one would not fit. So it grows late, and shrinks early.
  const width = between(from.width, to.width, to.angle % 180 ? at ** 2 + Math.max(0, own - 1) : own < 1 ? 1 - (1 - own) ** 2 : own);
  return { x: (x + middle(0)) / grown - to.x, y: (y + middle(1)) / grown - to.y, turn: between(from.angle + from.turn, to.angle + to.turn, at) - angle, scale: width / (to.width * grown) };
}
