/**
 * Where to move a video while a phone turns, for it to go straight to its new place.
 *
 * An iPhone shows the page in its new shape soon after it starts to turn it, and
 * turns it around the middle of the screen. The page keeps its size, and its top
 * left corner slides from where it was to where it will be. A video near the top
 * edge swings out over the side that way, and back in. What is worked out here is
 * the opposite of that swing. Measured frame by frame in a recording of an iPhone.
 */

/** A picture on a page that stands still: its center and width, how far it is turned on the page, the size of the page, and how far iOS has the page turned. */
export type Still = { x: number; y: number; width: number; turn: number; page: [width: number, height: number]; angle: number };
export type Shift = { x: number; y: number; turn: number; scale: number };
type Point = [x: number, y: number];

/** How long iOS takes to turn the page. */
export const TURN = 300;
/** The picture slides on for a moment after the turn, so that it does not stop short with it. */
export const LAND = 460;
/** Until the page's new shape is on screen, iOS turns a picture of the old one. */
export const SHOWN_AFTER = 65;

/** The status bar of the largest phones, for a page that says nothing better. */
const STATUS_BAR = 62;

const between = (a: number, b: number, at: number) => a + (b - a) * at;
const rotate = ([x, y]: Point, degrees: number): Point => {
  const a = (degrees * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};
/** Whether the page is one of a phone held sideways. */
export const onSide = (s: Still) => s.angle % 180 !== 0;

/** How far something has come that starts and stops slowly, as iOS turns a page: the height of CSS's "ease-in-out" at a time from 0 to 1. */
export function eased(time: number): number {
  let low = 0, high = 1;
  for (let i = 0; i < 24; i++) {
    const t = (low + high) / 2;
    if (1.26 * t * (1 - t) ** 2 + 1.74 * t * t * (1 - t) + t ** 3 < time) low = t; else high = t;
  }
  return 3 * high * high * (1 - high) + high ** 3;
}

/** The same for something that slides into place: under way sooner, then slower and slower, and never too far. */
export const sliding = (time: number) => (1 - (1 + 8 * time) * Math.exp(-8 * time)) / (1 - 9 * Math.exp(-8));

/**
 * The top left corner of a page standing still, from the middle of the screen and along the page's own edges.
 * A page that stays clear of the notch does so by the height of the status bar on both sides, which tells how high that is.
 */
function corner(s: Still, other: Still, [short, long]: Point): Point {
  if (onSide(s)) return [-s.page[0] / 2, -short / 2];
  const beside = onSide(other) ? (long - other.page[0]) / 2 : 0;
  return [-short / 2, Math.min(long - s.page[1], beside || STATUS_BAR) - long / 2];
}

/**
 * `screen` is the phone's short and long side, and `ms` the time since iOS began
 * to turn the page. The answer is how to move the picture on its new page.
 */
export function straighten(from: Still, to: Still, screen: [short: number, long: number], ms: number): Shift {
  const [before, after] = [corner(from, to, screen), corner(to, from, screen)];
  const turned = (time: number) => {
    const at = eased(Math.min(1, time / TURN));
    return { at, angle: between(from.angle, to.angle, at), corner: [between(before[0], after[0], at), between(before[1], after[1], at)] as Point };
  };
  const now = turned(ms), first = turned(SHOWN_AFTER);
  const own = ms <= SHOWN_AFTER ? 0 : sliding(Math.min(1, (ms - SHOWN_AFTER) / (LAND - SHOWN_AFTER)));
  // From where the picture of the old page has it by then, so that it does not jump.
  const start = rotate([first.corner[0] + from.x, first.corner[1] + from.y], first.angle);
  // For a frame or two a page turned sideways is still as tall as it was. The middle of it is what will be in the middle.
  const spare = onSide(to) ? Math.max(0, to.page[1] - screen[0]) / 2 : 0;
  const end = rotate([after[0] + to.x, after[1] + to.y - spare], to.angle);
  const [x, y] = rotate([between(start[0], end[0], own), between(start[1], end[1], own)], -now.angle);
  const since = Math.max(0, (now.at - first.at) / (1 - first.at));
  // Halfway it lies across the screen, where a wide one would not fit. So it grows late, and shrinks early.
  const width = between(from.width, to.width, onSide(to) ? since ** 2 : 1 - (1 - own) ** 2);
  return { x: x - now.corner[0] - to.x, y: y - now.corner[1] - to.y, turn: between(from.turn, to.turn, since), scale: width / to.width };
}
