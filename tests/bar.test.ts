import assert from "node:assert/strict";
import { test } from "node:test";
import { barOf, hasOption, isOn, placeOf, readBar, TAB_IDS } from "../lib/bar.ts";

test("the page Zuke opens with moves no tab", () => {
  assert.deepEqual(barOf(null), { start: "library", order: ["log", "today", "library", "history", "settings"], kind: "docked", mark: "filled", place: "wide", labels: true, round: true, highlight: true, colored: false, clear: 0, hides: false });
  assert.deepEqual(barOf({ start: "today" }).order, [...TAB_IDS]);
  const own = ["today", "library", "log", "settings", "history"];
  assert.deepEqual(barOf({ start: "today", order: own }).order, own);
});

test("only whole choices are taken", () => {
  assert.deepEqual(readBar({ kind: "floating", more: 1 }), { kind: "floating" });
  assert.deepEqual(readBar({}), {});
  assert.deepEqual(readBar({ labels: false, highlight: false }), { labels: false, highlight: false });
  for (const wrong of [null, "x", { start: "history" }, { kind: "toString" }, { kind: "docked", labels: "no" }, { round: null }, { mark: "dot" }, { place: "top" }, { clear: 101 }, { clear: 2.5 }, { clear: true }, { order: ["log"] }, { order: ["log", "log", "library", "history", "settings"] }, { order: [...TAB_IDS, "log"] }]) assert.equal(readBar(wrong), null, JSON.stringify(wrong));
  // What an older or newer Zuke left behind breaks no page.
  const own = ["today", "library", "log", "settings", "history"];
  assert.deepEqual(barOf({ kind: "gone", order: own, labels: false }), { ...barOf(null), order: own, labels: false });
});

test("a bar with one name leaves out what it has no use for, and keeps the choice", () => {
  const bar = barOf({ kind: "named" });
  assert.deepEqual([isOn(bar, "labels"), isOn(bar, "round"), isOn(bar, "highlight")], [false, false, true]);
  assert.ok(!hasOption(bar, "labels") && hasOption({ ...bar, kind: "floating" }, "labels"));
  assert.ok(isOn({ ...bar, kind: "docked" }, "labels"));
});

test("only a floating bar without names is as narrow as its icons", () => {
  const bar = barOf({ kind: "floating", labels: false, place: "right" });
  assert.equal(placeOf(bar), "right");
  for (const other of [{ ...bar, labels: true }, { ...bar, kind: "docked" as const }, { ...bar, kind: "named" as const }]) assert.equal(placeOf(other), "wide");
});
