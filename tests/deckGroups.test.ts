import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { arrange, layoutOf, onPage, OFF, outermost, ownGroup, readGroups, withDeck, within, without, withoutGroup, type Arranged, type DeckGroups } from "../lib/deckGroups";

const anki = { id: "a", name: "Anki" }, wanikani = { id: "w", name: "WaniKani" }, apps = [anki, wanikani];
const deck = (id: string, name: string, session?: boolean) => ({ id, name, ...(session && { session }) });
const decks = { a: [deck("1", "Core"), deck("2", "Zuke"), deck("3", "Zuke::Japanese"), deck("4", "Zuke::Korean")], w: [deck("reviews", "Reviews"), deck("lessons", "Lessons")] };
const with_ = (more: Partial<DeckGroups>): DeckGroups => ({ groups: [], off: [], fresh: {}, ...more });
const sketch = ({ groups, off }: Pick<Arranged, "off"> & { groups: Pick<Arranged["groups"][number], "name" | "decks">[] }) => ({ ...Object.fromEntries(groups.map((g) => [g.name, g.decks.map((d) => d.label)])), off: off.map((d) => d.label) });

describe("how decks are arranged", () => {
  it("starts with a group for each app, with its decks in its own order", () => {
    const usual = arrange(null, apps, decks);
    assert.deepEqual(sketch(usual), { Anki: ["Core", "Zuke", "Japanese", "Korean"], WaniKani: ["Reviews", "Lessons"], off: [] });
    assert.deepEqual(usual.groups[0]!.decks.map((d) => [d.branch.depth, d.around]), [[0, null], [0, null], [1, "a/2"], [1, "a/2"]]);
  });

  it("puts decks of several apps in one group, and names one that left the deck around it in full", () => {
    const layout = with_({ groups: [{ id: "made:1", name: "Every day", decks: ["w/reviews", "a/3", "a/1"] }, { id: ownGroup("a"), name: null, decks: ["a/2", "a/4"] }] });
    assert.deepEqual(sketch(arrange(layout, apps, decks)), { "Every day": ["Reviews", "Zuke \u203a Japanese", "Core"], Anki: ["Zuke", "Korean"], WaniKani: ["Lessons"], off: [] });
  });

  it("gives a new deck to the group of its app, to the deck around it, or to where new ones were said to go", () => {
    const groups = [{ id: ownGroup("a"), name: null, decks: ["a/2", "a/4", "a/1"] }, { id: "made:1", name: "Mine", decks: [] }];
    const more = { ...decks, a: [...decks.a, deck("5", "Verbs")] };
    const at = (layout: DeckGroups) => { const { WaniKani: _, ...rest } = sketch(arrange(layout, apps, more)) as Record<string, string[]>; return rest; };
    assert.deepEqual(at(with_({ groups })), { Anki: ["Zuke", "Korean", "Japanese", "Core", "Verbs"], Mine: [], off: [] });
    assert.deepEqual(at(with_({ groups, fresh: { a: "made:1" } })), { Anki: ["Zuke", "Korean", "Japanese", "Core"], Mine: ["Verbs"], off: [] });
    assert.deepEqual(at(with_({ groups, fresh: { a: OFF } })), { Anki: ["Zuke", "Korean", "Core"], Mine: [], off: ["Zuke \u203a Japanese", "Verbs"] });
    assert.deepEqual(at(with_({ groups, fresh: { a: "made:9" } })).Anki, ["Zuke", "Korean", "Japanese", "Core", "Verbs"], "that group was deleted");
    // One inside a deck that is off is off too.
    assert.deepEqual(at(with_({ groups: [], off: ["a/2"] })), { Anki: ["Core", "Verbs"], off: ["Zuke", "Japanese", "Korean"] });
  });

  it("shows a deck made for a session even where new ones stay off", () => {
    const layout = with_({ fresh: { a: OFF } });
    assert.deepEqual(onPage(layout, "a", [deck("8", "Custom Study Session", true), deck("9", "New")]).map((d) => d.id), ["8"]);
  });

  it("drops the group of an app that is gone, unless it has a name, and its decks go home", () => {
    const layout = with_({ groups: [{ id: ownGroup("gone"), name: null, decks: ["a/1", "gone/7"] }, { id: ownGroup("old"), name: "Mornings", decks: ["w/lessons"] }] });
    assert.deepEqual(sketch(arrange(layout, apps, decks)), { Mornings: ["Lessons"], Anki: ["Core", "Zuke", "Japanese", "Korean"], WaniKani: ["Reviews"], off: [] });
  });

  it("knows which groups wait for an app", () => {
    const layout = with_({ groups: [{ id: "made:1", name: "Mine", decks: ["w/reviews", "a/1"] }, { id: ownGroup("w"), name: null, decks: [] }] });
    assert.deepEqual(arrange(layout, apps, { a: decks.a }).groups.map((g) => [g.name, g.waits.map((a) => a.name)]), [["Mine", ["WaniKani"]], ["WaniKani", []], ["Anki", []]]);
    assert.deepEqual(arrange(null, apps, {}).groups.map((g) => g.waits.length), [1, 1]);
  });
});

describe("arranging decks", () => {
  const save = (before: DeckGroups | null, next: Parameters<typeof layoutOf>[1], fresh = {}, known: Parameters<typeof layoutOf>[4] = decks) => layoutOf(before, next, fresh, apps, known);

  it("takes a deck off with those inside it, and puts them back", () => {
    const usual = arrange(null, apps, decks), zuke = usual.groups[0]!.decks[1]!;
    const layout = save(null, without(usual, zuke));
    assert.deepEqual([layout!.off, layout!.groups[0]!.decks], [["a/2", "a/3", "a/4"], ["a/1"]]);
    const less = arrange(layout, apps, decks);
    assert.deepEqual(sketch(less), { Anki: ["Core"], WaniKani: ["Reviews", "Lessons"], off: ["Zuke", "Japanese", "Korean"] });
    // Everything is where it was, so there is nothing to keep.
    assert.equal(save(layout, withDeck(less, less.off[0]!, {})), null);
  });

  it("puts one back without those around it, and under the deck around it if that is there", () => {
    const less = arrange(with_({ off: ["a/2", "a/3", "a/4"] }), apps, decks);
    const one = arrange(save(null, withDeck(less, less.off[2]!, {})), apps, decks);
    assert.deepEqual(sketch(one), { Anki: ["Core", "Zuke \u203a Korean"], WaniKani: ["Reviews", "Lessons"], off: ["Zuke", "Japanese"] });
    const apart = arrange(with_({ groups: [{ id: "made:1", name: "Mine", decks: ["a/2", "w/reviews"] }], off: ["a/3"] }), apps, decks);
    assert.deepEqual((sketch(withDeck(apart, apart.off[0]!, {})) as Record<string, string[]>).Mine, ["Zuke", "Korean", "Japanese", "Reviews"]);
  });

  it("sends the decks of a deleted group back to their apps", () => {
    const shown = arrange(with_({ groups: [{ id: "made:1", name: "Mine", decks: ["w/reviews", "a/3"] }, { id: ownGroup("a"), name: null, decks: ["a/2", "a/1"] }] }), apps, decks);
    assert.deepEqual(sketch(withoutGroup(shown, shown.groups[0]!, {})), { Anki: ["Zuke", "Korean", "Japanese", "Core"], WaniKani: ["Lessons", "Reviews"], off: [] });
  });

  it("keeps what is not there right now, and forgets what its app no longer has", () => {
    const before = with_({ groups: [{ id: "made:1", name: "Mine", decks: ["w/reviews", "a/99", "a/1"] }, { id: ownGroup("gone"), name: null, decks: ["gone/1", "a/2"] }], off: ["w/lessons"] });
    const known = { a: decks.a }, shown = arrange(before, apps, known);
    assert.deepEqual(save(before, shown, {}, known), {
      groups: [{ id: "made:1", name: "Mine", decks: ["a/1", "w/reviews"] }, { id: ownGroup("a"), name: null, decks: ["a/2", "a/3", "a/4"] }, { id: ownGroup("w"), name: null, decks: [] }, { id: ownGroup("gone"), name: null, decks: ["gone/1"] }],
      off: ["w/lessons"], fresh: {},
    });
  });

  it("saves nothing for what the page starts with, and does save a new name or place for new decks", () => {
    const usual = arrange(null, apps, decks), named = { ...usual, groups: usual.groups.map((g) => (g.id === ownGroup("a") ? { ...g, name: "Cards" } : g)) };
    assert.equal(save(null, usual), null);
    assert.equal(save(null, usual, { a: ownGroup("a"), w: "made:9" }), null);
    assert.equal(save(null, named)!.groups[0]!.name, "Cards");
    assert.deepEqual(save(null, usual, { a: OFF })!.fresh, { a: OFF });
  });
});

describe("what is kept of an arrangement", () => {
  it("holds each deck and group once, and nothing else", () => {
    assert.deepEqual([null, [], "x", { groups: 4 }].map(readGroups), [null, null, null, null]);
    assert.deepEqual(readGroups({
      groups: [{ id: "made:1", name: "  Mine ", decks: ["a/1", "a/1", 4, "nonsense", "w/two words"] }, { id: "made:1", name: "Twice", decks: [] }, { id: "made:2", name: " " }, { id: "app:a", name: "" }, null, { id: "'; --", name: "x" }],
      off: ["a/1", "a/2"], fresh: { a: "off", w: "made:1", x: 4, "b c": "off" }, more: true,
    }), { groups: [{ id: "made:1", name: "Mine", decks: ["a/1", "w/two words"] }, { id: "app:a", name: null, decks: [] }], off: ["a/2"], fresh: { a: "off", w: "made:1" } });
  });

  it("counts a deck inside another with that one", () => assert.deepEqual(outermost(arrange(null, apps, decks).groups[0]!.decks, within).map((d) => d.label), ["Core", "Zuke"]));
});
