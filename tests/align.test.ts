import assert from "node:assert/strict";
import { test } from "node:test";
import { align } from "../lib/align";
import type { Line } from "../lib/transcripts";

/** The same numbers every run, so a failure can be looked into. */
function dice(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
}

/** An episode's worth of talking, and the same lines as another translator would time them. */
function episode(seed: number) {
  const roll = dice(seed);
  const spoken: Line[] = [];
  for (let t = 5; t < 1400; t += 0.4 + roll() ** 3 * 14) { const length = 0.8 + roll() * 3.2; spoken.push({ start: t, end: t + length, text: "x" }); t += length; }
  const loose = (by: number) => (roll() - 0.5) * 2 * by;
  const other = spoken.filter(() => roll() > 0.12).map((l) => ({ ...l, start: l.start + loose(0.35), end: l.end + loose(0.6) }));
  return { spoken, other, roll };
}
const worst = (a: Line[], b: Line[]) => Math.max(...a.map((l, i) => Math.abs(l.start - b[i]!.start)));

test("finds a constant shift between two languages", () => {
  for (const [seed, shift] of [[1, 0], [2, 12.3], [3, -31.7], [4, 95], [5, -4.2]] as const) {
    const { spoken, other } = episode(seed);
    const fixed = align(spoken, other.map((l) => ({ ...l, start: l.start - shift, end: l.end - shift })).filter((l) => l.start >= 0));
    assert.ok(fixed, `nothing found for ${shift}`);
    const kept = other.filter((l) => l.start - shift >= 0);
    assert.ok(worst(fixed, kept) < 0.45, `${shift} was off by ${worst(fixed, kept)}`);
  }
});

test("follows a cut in the middle", () => {
  for (const seed of [11, 12, 13]) {
    const { spoken, other } = episode(seed);
    const broadcast = other.map((l) => { const by = l.start > 700 ? 20 : 5; return { ...l, start: l.start + by, end: l.end + by }; });
    const fixed = align(spoken, broadcast)!;
    const right = fixed.filter((l, i) => Math.abs(l.start - other[i]!.start) < 0.5).length / other.length;
    // The group with the cut inside it cannot be right for both of its halves.
    assert.ok(right > 0.85, `only ${Math.round(right * 100)}% in place`);
  }
});

test("refuses subtitles for another episode", () => {
  for (let seed = 20; seed < 40; seed++) assert.equal(align(episode(seed).spoken, episode(seed + 100).other), null, `seed ${seed}`);
});
