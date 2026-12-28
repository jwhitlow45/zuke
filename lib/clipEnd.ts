/**
 * Where a sentence cut from a video ends. Captions tell only about when. Cut there to the hundredth, half of all
 * sentences stopped in the middle of a sound: their own last one, or the first of whoever speaks next.
 */

/** How far past the end by the captions to listen, and how far before it. In seconds, as everything here. */
export const PAST = 0.4;
const BEFORE = 0.35;
const STEP = 0.01;
/** This much below how loud the speech is, in decibels, counts as quiet. Halfway up from there it is a sound like any other. */
const QUIET = 26, LOUD = 12;
/** What it costs to move away from the captions, against 1 for ending in the middle of a sound. */
const AWAY = 1.25;
/** Losing the end of a sentence is worse than hearing what comes after it, unless a real pause comes in between. No sound within a word leaves one this long. */
const LOSING = 2, PAUSE = 0.16;

const FADE = 0.04, FADE_IN_SOUND = 0.14;

/** How loud each hundredth of a second is, in decibels. */
function levels(samples: Int16Array, rate: number): number[] {
  const step = Math.round(rate * STEP);
  return Array.from({ length: Math.floor(samples.length / step) }, (_, i) => {
    let sum = 0;
    for (let at = i * step; at < (i + 1) * step; at++) sum += samples[at]! ** 2;
    return 10 * Math.log10(sum / step / 32768 ** 2 + 1e-9);
  });
}

/** `said` is the end by the captions, from the start of the samples. `fade` is how long the sound takes to go away before the end. */
export function endOf(samples: Int16Array, rate: number, said: number): { end: number; fade: number } {
  const loud = levels(samples, rate), at = Math.min(Math.round(said / STEP), loud.length);
  const speech = loud.slice(0, at).sort((a, b) => a - b)[Math.floor(at * 0.9)] ?? 0;
  /** From 0 for quiet to 1 for a sound, around the start of a step. */
  const heard = loud.map((_, i) => Math.min(1, Math.max(0, (Math.max(loud[i - 1] ?? -90, loud[i]!) - speech + QUIET) / (QUIET - LOUD))));
  heard.push(heard.at(-1) ?? 0);
  let best = { step: at, cost: Infinity };
  for (let step = Math.max(1, at - BEFORE / STEP), pause = 0; step <= Math.min(loud.length, at + PAST / STEP); step++) {
    pause = heard[step] === 0 ? pause + STEP : 0;
    const away = Math.abs(step - at) * STEP * AWAY;
    const cost = heard[step]! + (step < at && pause < PAUSE ? away * LOSING : away);
    if (cost < best.cost) best = { step, cost };
  }
  return { end: best.step * STEP, fade: FADE + (FADE_IN_SOUND - FADE) * heard[best.step]! };
}
