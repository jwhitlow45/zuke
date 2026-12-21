/**
 * Even frame timing for video that media servers copy out of an MKV file.
 *
 * MKV files usually keep time in whole milliseconds, so at 23.976 frames per
 * second the frames come 41 or 42 ms apart and never the true 41.708. A server
 * that copies the video copies that too. The player then shows some frames one
 * refresh of the screen too early or too late, about once a second, which looks
 * like a slight stutter. This puts every frame back on its exact time.
 */

const PACKET = 188;
const VIDEO = 0xe0;
const CLOCK = 90_000;
/** Rounding to a millisecond spreads times over one. Two more ticks for rounding to this clock. */
const ROUNDING = CLOCK / 1000 + 2;
const RATES = [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60];
/** Fewer than this cannot tell 23.976 from 24. */
const ENOUGH = 24;

const readTime = (b: Buffer, at: number) => ((b[at]! >> 1) & 7) * 2 ** 30 + (b[at + 1]! << 22) + ((b[at + 2]! >> 1) << 15) + (b[at + 3]! << 7) + (b[at + 4]! >> 1);

function writeTime(b: Buffer, at: number, time: number) {
  // The marker bits in between stay as they are.
  b[at] = (b[at]! & 0xf1) | (Math.floor(time / 2 ** 30) << 1);
  const low = time % 2 ** 30;
  b[at + 1] = (low >> 22) & 0xff;
  b[at + 2] = (b[at + 2]! & 1) | (((low >> 15) & 0x7f) << 1);
  b[at + 3] = (low >> 7) & 0xff;
  b[at + 4] = (b[at + 4]! & 1) | ((low & 0x7f) << 1);
}

/** Where each video frame keeps the time it is shown, and the time it is decoded when that differs. Null when this is not a transport stream it fully understands. */
function findTimes(b: Buffer): { shown: number[]; decoded: number[] } | null {
  if (b.length === 0 || b.length % PACKET !== 0) return null;
  const shown: number[] = [], decoded: number[] = [];
  for (let p = 0; p < b.length; p += PACKET) {
    if (b[p] !== 0x47) return null;
    const starts = b[p + 1]! & 0x40, has = (b[p + 3]! >> 4) & 3;
    if (!starts || !(has & 1)) continue;
    const at = p + 4 + (has & 2 ? 1 + b[p + 4]! : 0);
    const end = p + PACKET;
    if (at + 4 > end || b[at] !== 0 || b[at + 1] !== 0 || b[at + 2] !== 1 || (b[at + 3]! & 0xf0) !== VIDEO) continue;
    if (at + 9 > end) return null;
    const times = b[at + 7]! >> 6;
    if (times < 2) continue;
    if (at + (times === 3 ? 19 : 14) > end) return null;
    shown.push(at + 9);
    if (times === 3) decoded.push(at + 14);
  }
  return { shown, decoded };
}

/** Rewrites the times in place. Leaves everything alone unless every frame is within rounding of one steady rate. */
export function steady(segment: Buffer): boolean {
  const found = findTimes(segment);
  if (!found || found.shown.length < ENOUGH) return false;
  const shown = found.shown.map((at) => readTime(segment, at));
  const first = Math.min(...shown);
  let best: { spread: number; start: number; step: number } | null = null;
  for (const rate of RATES) {
    const step = CLOCK / rate;
    let low = Infinity, high = -Infinity;
    for (const time of shown) {
      const off = time - first - Math.round((time - first) / step) * step;
      low = Math.min(low, off);
      high = Math.max(high, off);
    }
    if (!best || high - low < best.spread) best = { spread: high - low, start: first + (low + high) / 2, step };
  }
  const { spread, start, step } = best!;
  // Two ticks or less is only this clock's own rounding, so it is steady already.
  if (spread > ROUNDING || spread <= 2) return false;
  const frame = (time: number) => Math.round((time - start) / step);
  if (new Set(shown.map(frame)).size !== new Set(shown).size) return false;
  for (const at of [...found.shown, ...found.decoded]) {
    const time = readTime(segment, at);
    const even = Math.round(start + frame(time) * step);
    // The first frames of a video are decoded in a hurry, off the beat, and stay that way.
    if (even >= 0 && Math.abs(even - time) <= ROUNDING) writeTime(segment, at, even);
  }
  return true;
}
