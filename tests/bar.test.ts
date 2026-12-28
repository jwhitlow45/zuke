import assert from "node:assert/strict";
import { test } from "node:test";
import { barOf, inMiddle, readBar, TAB_IDS } from "../lib/bar.ts";

test("the page Zuke opens with is in the middle until somebody moves it", () => {
  assert.deepEqual(barOf(null), { start: "library", kind: "round", order: ["log", "today", "library", "history", "settings"] });
  assert.deepEqual(barOf({ start: "today" }).order, ["log", "library", "today", "history", "settings"]);
  assert.deepEqual(barOf({ start: "log" }).order, ["library", "today", "log", "history", "settings"]);
  const own = ["today", "library", "log", "settings", "history"];
  assert.deepEqual(barOf({ start: "today", order: own }).order, own);
  assert.deepEqual(inMiddle(TAB_IDS, "library"), [...TAB_IDS]);
});

test("only whole choices are taken", () => {
  assert.deepEqual(readBar({ kind: "floating", more: 1 }), { kind: "floating" });
  assert.deepEqual(readBar({}), {});
  for (const wrong of [null, "x", { start: "history" }, { kind: "toString" }, { order: ["log"] }, { order: ["log", "log", "library", "history", "settings"] }, { order: [...TAB_IDS, "log"] }]) assert.equal(readBar(wrong), null, JSON.stringify(wrong));
  // What an older or newer Zuke left behind breaks no page.
  assert.equal(barOf({ kind: "gone" }).kind, "round");
});
