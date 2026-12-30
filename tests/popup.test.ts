import assert from "node:assert/strict";
import { test } from "node:test";
import { placeAt, popsUpOver, sideOf, type LineBox } from "../lib/popup";

const line = (top: number, more: Partial<LineBox> = {}): LineBox => ({ left: 870, right: 1340, top, bottom: top + 40, text: 1130, word: 1000, ...more });
/** A transcript beside the video. */
const beside = { left: 862, right: 1348, top: 93, bottom: 888 };
/** A low one under a big video, with room up to the edge of the page. */
const under = { left: 92, right: 1348, top: 661, bottom: 888 };

test("a word opens under its line, and over it at the end of the transcript", () => {
  assert.equal(sideOf(line(240), beside), "below");
  assert.equal(sideOf(line(700), beside), "above");
  assert.deepEqual(placeAt("below", line(240), beside), { left: 968, width: 380, top: 284, tall: 460 });
  const above = placeAt("above", line(700), beside);
  assert.ok("bottom" in above && above.bottom === 696 && above.tall === 460);
});

test("it never leaves its room", () => {
  for (const word of [870, 1000, 1320]) for (const top of [100, 400, 830]) {
    const at = line(top, { word }), side = sideOf(at, beside), place = placeAt(side, at, beside);
    assert.ok(place.left >= beside.left && place.left + place.width <= beside.right, `${word} ${top}`);
    if ("top" in place) assert.ok(place.top >= at.bottom && place.top + place.tall <= beside.bottom);
    else assert.ok(place.bottom <= at.top && place.bottom - place.tall >= beside.top);
  }
});

test("a transcript half as wide gives it all of its width", () => {
  const narrow = { ...beside, left: 1098 };
  const { left, width } = placeAt("below", line(240, { left: 1106, word: 1150, text: 1330 }), narrow);
  assert.deepEqual([left, width], [1098, 250]);
});

test("under a big video it opens beside the line", () => {
  const short = line(810, { left: 100, right: 920, text: 364, word: 148 });
  assert.equal(sideOf(short, under), "beside");
  assert.deepEqual(placeAt("beside", short, under), { left: 378, width: 380, top: 661, tall: 227 });
  // A line as wide as the transcript leaves the room beside that.
  const long = { ...short, text: 910 };
  assert.equal(sideOf(long, under), "beside");
  assert.deepEqual(placeAt("beside", long, under), { left: 924, width: 380, top: 661, tall: 227 });
  // With no room beside it either, the end of the line is hidden rather than most of the meaning.
  assert.equal(sideOf(long, { ...under, right: 1000 }), "beside");
  assert.equal(placeAt("beside", long, { ...under, right: 1000 }).left, 700);
});

test("where neither side has much, the larger one takes it", () => {
  const low = { left: 862, right: 1348, top: 93, bottom: 500 };
  assert.equal(sideOf(line(290), low), "above");
  assert.equal(sideOf(line(270), low), "below");
});

test("a transcript of two lines has no room for one", () => {
  assert.equal(popsUpOver(93), false);
  assert.equal(popsUpOver(under.bottom - under.top), true);
});
