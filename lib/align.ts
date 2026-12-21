import type { Line } from "./transcripts";

/**
 * Works out how far one set of subtitles is off, by comparing it with another
 * for the same video.
 *
 * Subtitles made for a broadcast rarely fit the file somebody has: the opening
 * is cut, or a logo comes first. The words may be in another language, but
 * people still speak at the same moments. So the two are slid past each other
 * until talking lines up with talking.
 */

const STEP = 0.1;
/** Room for a sponsor message and an opening. */
const FURTHEST = 150;
/** How sure to be. Subtitles for the right video come out at 8 or more, and at 6 when a cut splits them. Others stay below 4.5. */
const SURE = 5.5;
/** Lines judged together. Enough to be sure of, and few enough to notice a cut made for adverts. */
const GROUP = 45;

/** How much talking there is before each moment, so any stretch can be measured with one subtraction. */
function talkingBefore(lines: Line[]): Float64Array {
  const end = Math.ceil((Math.max(...lines.map((l) => l.end)) + 1) / STEP);
  const talking = new Uint8Array(end);
  for (const l of lines) talking.fill(1, Math.round(l.start / STEP), Math.round(l.end / STEP));
  const before = new Float64Array(end + 1);
  for (let i = 0; i < end; i++) before[i + 1] = before[i]! + talking[i]!;
  return before;
}

type Match = { shift: number; score: number; sure: number };

/** `score` is the share of these lines during which somebody talks. `sure` is how far that stands out from other shifts. */
function bestShift(before: Float64Array, lines: Line[], around: number, reach: number): Match {
  const last = before.length - 1;
  const at = (t: number) => before[Math.min(last, Math.max(0, Math.round(t / STEP)))]!;
  const total = lines.reduce((sum, l) => sum + (l.end - l.start), 0) / STEP;
  const scores: number[] = [];
  let best = { shift: 0, score: -1 };
  for (let k = Math.round(-reach / STEP); k <= Math.round(reach / STEP); k++) {
    const shift = around + k * STEP;
    let together = 0;
    // The silence around a line has to match as well, or a stretch where everybody talks would fit anything.
    for (const l of lines) together += at(l.end + shift) - at(l.start + shift) - 0.5 * (at(l.start + shift) - at(l.start + shift - 0.5) + at(l.end + shift + 0.5) - at(l.end + shift));
    const score = together / total;
    scores.push(score);
    if (score > best.score || (score === best.score && Math.abs(shift) < Math.abs(best.shift))) best = { shift, score };
  }
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const spread = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / scores.length) || 1;
  return { ...best, sure: (best.score - mean) / spread };
}

/** The lines moved to fit, or null when nothing fits well enough to be trusted. */
export function align(reference: Line[], lines: Line[]): Line[] | null {
  if (reference.length < 20 || lines.length < 20) return null;
  const before = talkingBefore(reference);
  const whole = bestShift(before, lines, 0, FURTHEST);
  if (whole.sure < SURE) return null;

  const moved: Line[] = [];
  for (let from = 0; from < lines.length; from += GROUP) {
    // A short remainder joins the group before it.
    const to = lines.length - from < GROUP * 1.5 ? lines.length : from + GROUP;
    const group = lines.slice(from, to);
    const own = bestShift(before, group, whole.shift, 60);
    const here = bestShift(before, group, whole.shift, 0);
    // Only a clear win moves a group by itself. A small one is chance.
    const shift = own.sure > 4.5 && own.score > here.score + 0.2 ? own.shift : whole.shift;
    for (const l of group) moved.push({ ...l, start: Math.max(0, l.start + shift), end: Math.max(0, l.end + shift) });
    from = to - GROUP;
  }
  return moved.filter((l) => l.end > 0).sort((a, b) => a.start - b.start);
}
