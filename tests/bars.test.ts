import assert from "node:assert/strict";
import { test } from "node:test";
import { bars, spotIn, type Spot } from "../lib/bars";
import { duration, kindTimes } from "../lib/format";

/** A graph of the last `days` days up to day 1000, drawn the way the dashboard does. */
const graph = (days: number): Spot[] => {
  const all = bars(Array.from({ length: days }, (_, i) => 1000 - days + 1 + i));
  return all.map((b, i) => ({ first: b[0]!, last: b.at(-1)!, left: (i / all.length) * 100, width: 100 / all.length, height: b.length }));
};
const right = (s: Spot) => s.left + s.width;
/** The edges are sums of fractions, so they are compared to the billionth. */
const near = (s: Spot) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Number(v.toFixed(9))]));

test("a day that both graphs show starts from where it was", () => {
  const week = graph(7), today = graph(30).at(-1)!;
  assert.deepEqual(near(spotIn(week, today)), near({ ...today, left: week[6]!.left, width: week[6]!.width, height: 1 }));
});

test("a week starts from the middle of its days, and a day from its week", () => {
  const days = graph(30), weeks = graph(90), last = weeks.at(-1)!;
  const gathered = spotIn(days, last);
  assert.deepEqual(near(gathered), near({ ...last, left: (days[23]!.left + 100 - last.width) / 2, height: 1 }));
  for (const day of graph(7)) assert.deepEqual(near(spotIn(weeks, day)), near({ ...day, left: last.left, width: last.width, height: 7 }));
});

test("days from before the graph wait off its left side, in order, and never far off", () => {
  const from = graph(365).map((b) => spotIn(graph(7), b));
  for (const [i, b] of from.entries()) {
    assert.ok(b.left >= -40 - b.width);
    if (i) assert.ok(b.left >= from[i - 1]!.left);
    if (i < from.length - 1) assert.ok(right(b) <= 0);
  }
});

test("the kinds of a day add up to it, however its seconds round", () => {
  assert.deepEqual(kindTimes({ watching: 90, listening: 90, reading: 90, study: 90, speaking: 90 }), { watching: "2m", listening: "1m", reading: "2m", study: "1m", speaking: "2m" });
  assert.equal(duration(5 * 90), "8m");
  assert.deepEqual(kindTimes({ watching: 3600, listening: 0, reading: 20, study: 0, speaking: 0 }), { watching: "1h", listening: "0m", reading: "<1m", study: "0m", speaking: "0m" });
  // What was left out of a day names only the kinds it has.
  assert.deepEqual(kindTimes({ listening: 90, study: 90 }), { watching: "0m", listening: "2m", reading: "0m", study: "1m", speaking: "0m" });
});
