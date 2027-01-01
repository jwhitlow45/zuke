import assert from "node:assert/strict";
import { test } from "node:test";
import { isWatched, shareOf, upNext } from "../lib/upNext";

const videos = [1, 2, 3, 4, 5].map((n) => ({ item: `youtube:${n}`, title: `Video ${n}`, by: null, seconds: 600 }));
type Times = Parameters<typeof upNext>[1];
/** When each was watched last, by its number, for all of it. */
const seen = (at: Record<number, number>, more: Times = {}): Times => ({ ...Object.fromEntries(Object.entries(at).map(([n, t]) => [`youtube:${n}`, { seconds: 600, at: t }])), ...more });
const marked = (n: number, at: number): Times => ({ [`youtube:${n}`]: { seconds: 0, at, marked: at } });
const next = (watched: Times) => upNext(videos, watched)?.item.split(":")[1];

test("without a mark, the one after the last is next, also the second time around", () => {
  assert.equal(next({}), undefined);
  assert.equal(next(seen({ 1: 1, 2: 2 })), "3");
  assert.equal(next(seen({ 1: 1 }, { "youtube:2": { seconds: 100, at: 2 } })), "2", "one that is not over");
  assert.equal(next(seen({ 1: 1, 2: 6, 3: 3, 4: 4, 5: 5 })), "3", "a playlist that was watched whole before");
  assert.equal(next(seen({ 1: 6, 2: 2, 3: 3 })), "2");
  assert.equal(next(seen({ 4: 4, 5: 5 })), undefined, "after the last of them");
});

test("a mark passes over what was watched", () => {
  assert.equal(next({ ...marked(1, 9), ...marked(2, 9), ...marked(3, 9) }), "4", "several at once");
  assert.equal(next(seen({ 2: 2, 3: 3, 4: 4 }, marked(1, 9))), "5", "one from before them");
  assert.equal(next(seen({ 1: 9 }, marked(2, 3))), "3", "after a viewing, only what was marked");
  assert.equal(next(seen({ 2: 2, 3: 3 }, { "youtube:1": { seconds: 600, at: 9, marked: 1 } })), "2", "one that was marked once, and played after that");
  assert.equal(next(seen({ 2: 2, 3: 3, 4: 4, 5: 5 }, marked(1, 9))), "2", "when nothing is left, as if there was no mark");
});

test("a video is watched from most of it on, or when somebody says so", () => {
  const [one] = videos as [(typeof videos)[number]];
  assert.deepEqual([shareOf(one, {}), shareOf(one, { [one.item]: { seconds: 300, at: 1 } }), shareOf(one, marked(1, 1))], [0, 0.5, 1]);
  assert.deepEqual([isWatched(one, { [one.item]: { seconds: 479, at: 1 } }), isWatched(one, { [one.item]: { seconds: 480, at: 1 } }), isWatched({ ...one, seconds: null }, { [one.item]: { seconds: 5, at: 1 } })], [false, true, true]);
});
