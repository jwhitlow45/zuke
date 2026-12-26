import assert from "node:assert/strict";
import { test } from "node:test";
import { branches } from "../lib/deckTree";

test("a line runs past a deck only when its parent holds another one further down", () => {
  assert.deepEqual(branches(["Core", "Zuke", "Zuke::Japanese", "Zuke::Japanese::Nouns", "Zuke::Japanese::Verbs", "Zuke::Korean", "Zukes"]), [
    { depth: 0, through: [], parent: false },
    { depth: 0, through: [], parent: true },
    { depth: 1, through: [0], parent: true },
    { depth: 2, through: [0, 1], parent: false },
    { depth: 2, through: [0], parent: false },
    { depth: 1, through: [], parent: false },
    { depth: 0, through: [], parent: false },
  ]);
});
