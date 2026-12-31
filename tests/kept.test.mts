import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { keepText, readKept, textOf } from "../components/kept";
import { markOpen, openVideo, placesOf, putAway } from "../components/places";
import { keepTab, leftAt } from "../components/tabs";

const as = (storage: object) => Object.assign(globalThis, { localStorage: storage });
afterEach(() => { Reflect.deleteProperty(globalThis, "localStorage"); });

test("a page opens and is left in a browser that may not keep anything", () => {
  const no = () => { throw new DOMException("denied", "SecurityError"); };
  as({ getItem: no, setItem: no, removeItem: no });
  placesOf("ada");
  assert.doesNotThrow(() => { keepTab("ada", "/log", "/log", 0); markOpen("v"); putAway(); keepText("a", "b"); });
  assert.deepEqual([leftAt("ada", "/log"), openVideo(true), textOf("a"), readKept("a")], [null, null, null, null]);
});

test("what is kept is there again until it is forgotten", () => {
  const kept = new Map<string, string>();
  as({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, to: string) => kept.set(key, to), removeItem: (key: string) => kept.delete(key) });
  keepText("a", '{"b":1}');
  assert.deepEqual(readKept("a"), { b: 1 });
  keepText("a", null);
  assert.deepEqual([textOf("a"), kept.size], [null, 0]);
});
