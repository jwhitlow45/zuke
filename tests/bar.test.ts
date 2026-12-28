import assert from "node:assert/strict";
import { test } from "node:test";
import { barOf, hasOption, isOn, readBar, TAB_IDS } from "../lib/bar.ts";

test("the page Zuke opens with moves no tab", () => {
  assert.deepEqual(barOf(null), { start: "library", order: ["log", "today", "library", "history", "settings"], kind: "docked", labels: true, round: true, highlight: true });
  assert.deepEqual(barOf({ start: "today" }).order, [...TAB_IDS]);
  const own = ["today", "library", "log", "settings", "history"];
  assert.deepEqual(barOf({ start: "today", order: own }).order, own);
});

test("only whole choices are taken", () => {
  assert.deepEqual(readBar({ kind: "floating", more: 1 }), { kind: "floating" });
  assert.deepEqual(readBar({}), {});
  assert.deepEqual(readBar({ labels: false, highlight: false }), { labels: false, highlight: false });
  for (const wrong of [null, "x", { start: "history" }, { kind: "toString" }, { kind: "docked", labels: "no" }, { round: null }, { order: ["log"] }, { order: ["log", "log", "library", "history", "settings"] }, { order: [...TAB_IDS, "log"] }]) assert.equal(readBar(wrong), null, JSON.stringify(wrong));
  // What an older or newer Zuke left behind breaks no page.
  const own = ["today", "library", "log", "settings", "history"];
  assert.deepEqual(barOf({ kind: "gone", order: own, labels: false }), { ...barOf(null), order: own, labels: false });
});

test("a bar with one name leaves out what it has no use for, and keeps the choice", () => {
  const bar = barOf({ kind: "named" });
  assert.deepEqual([isOn(bar, "labels"), isOn(bar, "round"), isOn(bar, "highlight")], [false, false, true]);
  assert.ok(!hasOption("named", "labels") && hasOption("floating", "labels"));
  assert.ok(isOn({ ...bar, kind: "docked" }, "labels"));
});
