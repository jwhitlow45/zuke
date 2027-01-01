import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ticks } from "../components/ticks";

describe("words ticked while an answer is on its way", () => {
  const WORDS = [{ id: 1, known: false }, { id: 2, known: true }];
  const known = (words: typeof WORDS) => words.map((w) => w.known);

  it("keep what was ticked until the server had it before it was asked", () => {
    const all = ticks(), before = all.ask(), one = all.tick(1, true), between = all.ask();
    one.saved();
    const after = all.ask();
    assert.deepEqual([known(before(WORDS)), known(between(WORDS)), known(after(WORDS))], [[true, true], [true, true], [false, true]]);
  });

  it("are as the server says when it did not take the tick", () => {
    const all = ticks(), asked = all.ask(), one = all.tick(1, true);
    one.failed();
    assert.deepEqual(known(asked(WORDS)), [false, true]);
  });

  it("keep an earlier tick when a later one is not taken, in whichever order that is heard", () => {
    for (const first of ["later", "middle"]) {
      const all = ticks(), asked = all.ask();
      all.tick(1, true).saved();
      const middle = all.tick(1, false), later = all.tick(1, false);
      for (const one of first === "later" ? [later, middle] : [middle, later]) one.failed();
      assert.deepEqual([known(asked(WORDS)), known(all.ask()(WORDS))], [[true, true], [false, true]]);
    }
  });

  it("go by the last of two ticks, whichever is saved first", () => {
    const all = ticks(), asked = all.ask(), on = all.tick(2, false), off = all.tick(2, true);
    off.saved();
    on.failed();
    assert.deepEqual(known(asked([{ id: 2, known: false }])), [true]);
  });
});
