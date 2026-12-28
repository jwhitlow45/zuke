import assert from "node:assert/strict";
import { test } from "node:test";
import { barOf, FIRST_TABS, hasOption, hiddenPages, isOn, placeOf, readBar, TAB_IDS, tabsIn, withTab, type TabId } from "../lib/bar.ts";

test("the page Zuke opens with moves no tab", () => {
  assert.deepEqual(barOf(null), { start: "library", order: ["log", "today", "library", "history", "settings"], kind: "docked", mark: "filled", place: "wide", labels: true, round: true, highlight: true, colored: false, clear: 0, hides: false, level: true, due: true, menus: true });
  assert.deepEqual(barOf({ start: "today" }).order, [...FIRST_TABS]);
  const own = ["today", "library", "log", "settings", "history"];
  assert.deepEqual(barOf({ start: "today", order: own }).order, own);
});

test("only whole choices are taken", () => {
  assert.deepEqual(readBar({ kind: "floating", more: 1 }), { kind: "floating" });
  assert.deepEqual(readBar({}), {});
  assert.deepEqual(readBar({ labels: false, highlight: false }), { labels: false, highlight: false });
  for (const wrong of [null, "x", { start: "history" }, { kind: "toString" }, { kind: "docked", labels: "no" }, { round: null }, { mark: "dot" }, { place: "top" }, { clear: 101 }, { clear: 2.5 }, { clear: true }, { order: ["log", "settings"] }, { order: ["log", "log", "library", "history", "settings"] }, { order: ["log", "today", "library", "history"] }, { order: ["cards", "words", "settings"] }, { order: ["log", "today", "gone", "settings"] }, { order: [...TAB_IDS] }, { due: 1 }]) assert.equal(readBar(wrong), null, JSON.stringify(wrong));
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

test("tabs come and go, but settings, what zuke opens with, and three of them stay", () => {
  const bar = barOf(null), more = withTab(bar, "cards")!;
  assert.deepEqual(more, ["log", "today", "library", "history", "cards", "settings"]);
  assert.equal(withTab({ ...bar, order: more }, "words"), null, "six is the most");
  assert.equal(withTab(bar, "settings"), null);
  assert.equal(withTab(bar, "library"), null, "opened with");
  assert.deepEqual(withTab(bar, "log"), ["today", "library", "history", "settings"]);
  assert.equal(withTab({ ...bar, order: ["today", "library", "settings"] }, "today"), null, "three is the fewest");
  assert.deepEqual(withTab({ ...bar, order: ["settings", "library", "log"] }, "words"), ["settings", "library", "log", "words"]);
  // Whatever can be reached this way is a bar that can be kept.
  for (const id of TAB_IDS) { const order = withTab(bar, id); if (order) assert.deepEqual(readBar({ order }), { order }); }
});

test("zuke opens with another page once the tab of the chosen one is gone", () => {
  assert.equal(barOf({ start: "library", order: ["log", "today", "settings"] }).start, "today");
  assert.equal(barOf({ order: ["words", "log", "settings"] }).start, "log");
});

test("a page without a tab can still be reached, and a wide screen has room for the first ones", () => {
  const order: TabId[] = ["words", "library", "settings", "cards"], bar = barOf({ order });
  assert.deepEqual(hiddenPages(bar), ["log", "today", "history"]);
  assert.deepEqual(hiddenPages(barOf(null)), []);
  assert.deepEqual(tabsIn(bar, false), order);
  assert.deepEqual(tabsIn(bar, true), ["today", "library", "cards", "words", "log", "history", "settings"]);
});

test("a level and a number are only for a bar with their tab", () => {
  const bar = barOf(null);
  assert.deepEqual([hasOption(bar, "level"), hasOption(bar, "due")], [true, false]);
  assert.ok(isOn({ ...bar, order: ["cards", "library", "settings"] }, "due"));
  assert.ok(!isOn({ ...bar, order: ["cards", "library", "settings"] }, "level"));
});
