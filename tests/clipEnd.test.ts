import assert from "node:assert/strict";
import { test } from "node:test";
import { endOf } from "../lib/clipEnd";

const RATE = 44_100;
/** Speech as a tone, as [seconds, how loud from 0 to 1]. */
const sound = (...parts: [seconds: number, volume: number][]) =>
  Int16Array.from(parts.flatMap(([seconds, volume]) => Array.from({ length: Math.round(seconds * RATE) }, (_, i) => Math.sin(i / 20) * 12_000 * volume)));
const between = (value: number, from: number, to: number) => assert.ok(value >= from && value <= to, `${value} is not between ${from} and ${to}`);

test("a sentence that is over by the captions ends there", () => {
  const { end, fade } = endOf(sound([1.7, 1], [0.3, 0.001], [0.4, 0.001]), RATE, 2);
  assert.equal(end, 2);
  between(fade, 0.03, 0.05);
});

test("a sentence still being said goes on to its end", () => {
  const { end, fade } = endOf(sound([2.15, 1], [0.25, 0.001]), RATE, 2);
  between(end, 2.15, 2.19);
  between(fade, 0.03, 0.05);
});

test("the start of the next one is left out", () => {
  between(endOf(sound([1.6, 1], [0.3, 0.001], [0.5, 1]), RATE, 2).end, 1.8, 1.92);
});

test("a short stop within the last word is not the end of it", () => {
  // As before the た of 行った, with the captions ending inside of it.
  between(endOf(sound([1.8, 1], [0.1, 0.001], [0.2, 1], [0.3, 0.001]), RATE, 2).end, 2.1, 2.14);
});

test("with no pause anywhere it fades away for longer", () => {
  const { end, fade } = endOf(sound([2.4, 1]), RATE, 2);
  assert.equal(end, 2);
  between(fade, 0.13, 0.15);
});

test("music that is only quieter than speech counts a little", () => {
  const { end, fade } = endOf(sound([1.9, 1], [0.5, 0.13]), RATE, 2);
  between(end, 1.9, 2.05);
  between(fade, 0.05, 0.12);
});

test("a recording that ends before the captions do ends where it does", () => {
  between(endOf(sound([1.2, 1], [0.1, 0.001]), RATE, 30).end, 1.2, 1.3);
  between(endOf(sound([1.2, 1]), RATE, 30).end, 1.15, 1.2);
  assert.ok(Number.isFinite(endOf(new Int16Array(500), RATE, 1).end));
});
