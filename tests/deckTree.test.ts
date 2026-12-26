import assert from "node:assert/strict";
import { test } from "node:test";
import { branches, dueDecks } from "../lib/deckTree";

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

test("an outer deck shows only where it has more to study than one deck inside it", () => {
  const deck = (name: string, review: number, learning = 0) => ({ name, new: 0, learning, review });
  const shown = (decks: ReturnType<typeof deck>[]) => dueDecks(decks).map((d) => [d.label, d.branch.depth]);
  assert.deepEqual(shown([deck("Core", 0), deck("Zuke", 5), deck("Zuke::Japanese", 5)]), [["Zuke \u203a Japanese", 0]]);
  assert.deepEqual(shown([deck("A", 5), deck("A::B", 5), deck("A::B::C", 5)]), [["A \u203a B \u203a C", 0]]);
  assert.deepEqual(shown([deck("Zuke", 7), deck("Zuke::Japanese", 5), deck("Zuke::Korean", 2)]), [["Zuke", 0], ["Japanese", 1], ["Korean", 1]]);
  assert.deepEqual(shown([deck("Zuke", 7), deck("Zuke::Japanese", 5), deck("Zuke::Japanese::Verbs", 5)]), [["Zuke", 0], ["Japanese \u203a Verbs", 1]]);
  // Another deck that only begins the same way is not inside it.
  assert.deepEqual(shown([deck("Zuke", 5), deck("Zukes", 5)]), [["Zuke", 0], ["Zukes", 0]]);
  assert.deepEqual(shown([]), []);
});
