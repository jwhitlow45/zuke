import assert from "node:assert/strict";
import { test } from "node:test";
import { SOURCES, typesWith } from "../lib/sources";
import { CATALOG, type CatalogEntry } from "../lib/sources/catalog";

// The browser knows the services from the catalog alone, which cannot look at their code.
test("the catalog says of each service what it can do", () => {
  const says = (flag: (c: CatalogEntry) => unknown) => CATALOG.filter(flag).map((c) => c.type).sort(), can = (what: Parameters<typeof typesWith>[0]) => typesWith(what).sort();
  assert.deepEqual(says(() => true), Object.keys(SOURCES).sort());
  assert.deepEqual(says((c) => c.mediaServer), can((s) => s.library));
  assert.deepEqual(says((c) => c.history), can((s) => s.history));
  assert.deepEqual(says((c) => c.takesSubtitles), can((s) => s.library?.addSubtitles));
  assert.deepEqual(says((c) => c.cards), can((s) => s.cards));
  // Wherever saved words can go, its decks can be looked after.
  for (const what of [(s) => s.send, (s) => s.decks] satisfies Parameters<typeof typesWith>[0][]) assert.deepEqual(says((c) => c.words), can(what));
  // An app for one language has none to choose for each deck.
  assert.deepEqual(says((c) => c.decks), says((c) => c.words && !c.language));
});
