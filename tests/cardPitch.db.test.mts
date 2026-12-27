import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { available, body, finish, plainDecks, serve } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { createConnection, updateConnection } = await import("../lib/connections");
const { setDeckPitch } = await import("../lib/deckAudio");
const { followRename, listDecks } = await import("../lib/decks");
const { open } = await import("../lib/connections");
const { studyPitch, studyTurn } = await import("../lib/study");

const WORDS: [id: number, kanji: string[], kana: string[], pos: string, gloss: string, pitch?: Record<string, number>][] = [
  [1, ["閉める"], ["しめる"], "v1", "to close", { しめる: 2 }], [2, ["飲む"], ["のむ"], "v5m", "to drink", { のむ: 1 }], [3, ["勉強"], ["べんきょう"], "vs", "study", { べんきょう: 0 }], [4, ["来る"], ["くる"], "vk", "to come", { くる: 1 }],
  [5, [], ["コーヒー"], "n", "coffee", { コーヒー: 3 }], [6, ["山"], ["やま"], "n", "mountain"], [7, ["橋"], ["はし"], "n", "bridge", { はし: 2 }], [8, ["箸"], ["はし"], "n", "chopsticks", { はし: 1 }], [9, ["有る"], ["ある"], "v5aru", "to be"],
];
type Note = { kind: string; fields: Record<string, string>; tags?: string[] };

describe("pitch accent on flashcards", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const me = { id: "", is_admin: true, languages: [{ language: "ja" }] }, other = { id: "", is_admin: false, languages: [{ language: "ja" }] };
  let id = "", url = "", notes: Record<number, Note> = {}, backs: Record<string, string> = {}, deck = "Mine";
  const asked: string[] = [];
  const card = { stamp: "1", kind: "review", number: 1, front: "", back: "", css: "", waits: ["1m", "2d", "4d", "5d"], autoplay: true, replays: true };
  before(async () => {
    await ready();
    const person = async (username: string, invite?: string) => auth.createAccount({ username, password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC", invite });
    me.id = await person("Me");
    other.id = await person("Other", await auth.createInvite(me.id, null));
    await query("INSERT INTO dictionary_versions (language, version, loaded_at) VALUES ('ja', '1', now())");
    for (const [entry, kanji, kana, pos, gloss, pitch] of WORDS) {
      await query("INSERT INTO dictionary_entries (id, common, data) VALUES ($1, true, $2)", [entry, JSON.stringify({ kanji, kana, pitch, senses: [{ pos: [pos], notes: [], glosses: [gloss] }] })]);
      for (const term of [...kanji, ...kana]) await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ($1, $2)", [term, entry]);
    }
    // The note of a card has the number of the card and 1000 more.
    const info = (n: number) => { const note = notes[n - 1000]; return note ? { noteId: n, modelName: note.kind, tags: note.tags ?? [], cards: [n - 1000], fields: Object.fromEntries(Object.entries(note.fields).map(([name, value], order) => [name, { value, order }])) } : {}; };
    url = await serve(
      async (req, res) => {
        const { action, params } = JSON.parse(await body(req));
        asked.push(action);
        const results: Record<string, () => unknown> = {
          deckNamesAndIds: () => ({ Mine: 2, "Mine::Verbs": 3, "Zuke::Japanese": 4, French: 5 }), getDeckStats: () => ({}), multi: () => plainDecks(params.actions),
          cardsToNotes: () => params.cards.filter((c: number) => notes[c]).map((c: number) => c + 1000), notesInfo: () => params.notes.map(info),
          modelTemplates: () => ({ Card: { Front: "{{Word}}", Back: backs[params.modelName] ?? "{{FrontSide}}" } }), findNotes: () => Object.entries(notes).filter(([, n]) => params.query === `"note:${n.kind}"`).map(([c]) => Number(c) + 1000),
        };
        res.end(JSON.stringify({ result: results[action]?.() ?? [], error: null }));
      },
      async (req, res) => { const { action } = JSON.parse(await body(req)); res.end(JSON.stringify({ zuke: 1, ...(action && { study: { name: deck, cards: [{ ...card, id: "1", deck }], counts: { new: 1, learning: 0, review: 0 }, later: null, undo: false, counted: false } }) })); },
    );
  });
  beforeEach(async () => {
    await query("DELETE FROM connections");
    id = await createConnection(me, { type: "anki", config: { url, decks: { Mine: "ja", "Zuke::Japanese": "ja", French: "fr" } }, secret: "a key" });
    await query("UPDATE connections SET state = state || '{\"ankiweb\": {\"account\": null}}' WHERE id = $1", [id]);
    notes = {}; backs = {}; asked.length = 0;
  });
  after(() => finish(() => pool().end()));

  /** How it would be drawn, by card. */
  const found = async (all: number[], made: number[] = []) => Object.fromEntries(Object.entries(await studyPitch(me.id, id, all.map(String), made.map(String))).map(([c, p]) => [c, `${p.word} ${p.kana} ${p.fall}`]));
  const basic = (...fronts: string[]) => Object.fromEntries(fronts.map((front, i) => [i + 1, { kind: "Basic", fields: { Word: front, Meaning: "" } }]));

  it("is that of the word on the card, in the form the card has it in", async () => {
    notes = basic("閉める", "閉めます / 閉める<br>しめます / しめる", "飲みます", "勉強する", "勉強します", "来ます", "コーヒー");
    assert.deepEqual(await found([1, 2, 3, 4, 5, 6, 7]), { 1: "閉める しめる 2", 2: "閉める しめる 2", 3: "飲みます のみます 3", 4: "勉強する べんきょうする 0", 5: "勉強します べんきょうします 6", 6: "来ます きます 2", 7: "コーヒー コーヒー 3" });
  });

  it("is left out where the dictionary or the card does not settle it", async () => {
    // No accent known, two words that sound the same, and a sentence.
    notes = basic("山", "はし", "橋を渡ってください。", "橋");
    assert.deepEqual(await found([1, 2, 3, 4, 99]), { 4: "橋 はし 2" });
  });

  it("is not added to a card that shows one, and is to one that keeps it to itself", async () => {
    const note = { kind: "Kaishi", fields: { Word: "橋", "Pitch Accent": "<span>はし</span>" } };
    notes = { 1: note, 2: { ...note, fields: { Word: "橋", "Pitch Accent": "" } } };
    backs = { Kaishi: "{{FrontSide}}<hr id=answer>{{#Pitch Accent}}<div>{{Pitch Accent}}</div>{{/Pitch Accent}}" };
    assert.deepEqual(await found([1, 2]), { 2: "橋 はし 2" });
    // The templates are known from here on, for as long as somebody studies.
    notes = { 1: { ...note, kind: "Kaishi 1.5k" } };
    backs = { "Kaishi 1.5k": "{{FrontSide}}<!-- {{Pitch Accent}} -->" };
    assert.deepEqual(await found([1]), { 1: "橋 はし 2" });
  });

  it("is only for cards that Zuke made, where only those are asked for", async () => {
    notes = { 1: { kind: "Basic", fields: { Word: "橋" } }, 2: { kind: "Basic", fields: { Word: "橋" }, tags: ["zuke"] }, 3: { kind: "Zuke", fields: { Word: "箸", Reading: "はし" } } };
    assert.deepEqual(await found([], [1, 2, 3]), { 2: "橋 はし 2", 3: "箸 はし 1" });
    await assert.rejects(studyPitch(other.id, id, ["1"], []), /not connected/);
    asked.length = 0;
    assert.deepEqual(await studyPitch(me.id, id, ["x", "1; drop"], [""]), {});
    assert.deepEqual(asked, []);
  });

  it("finds the field with the word from other cards of the kind, once", async () => {
    // Field by field a card would say that はな is its word.
    notes = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [i + 1, { kind: "Core", fields: { Index: String(i), Hint: i === 6 ? "山" : "", Word: ["橋", "箸", "閉める", "飲む"][i % 4]! } }]));
    assert.deepEqual(await found([7]), { 7: "閉める しめる 2" });
    assert.ok(asked.includes("findNotes"));
    asked.length = 0;
    assert.deepEqual(await found([8, 9]), { 8: "飲む のむ 1", 9: "橋 はし 2" });
    assert.deepEqual(asked, ["cardsToNotes", "notesInfo"]);
  });

  it("is chosen for each deck, and goes on in the decks inside", async () => {
    const shown = async () => Object.fromEntries((await listDecks(me, id)).map((d) => [d.name, d.pitch])), kept = async () => (await query<{ pitch: object }>("SELECT config->'pitch' AS pitch FROM connections WHERE id = $1", [id]))[0]!.pitch;
    const during = async (name: string) => { deck = name; return (await studyTurn(me, id, { deck: "2" })).cards[0]!.pitch; };
    assert.deepEqual(await shown(), { Mine: "zuke", "Mine::Verbs": "zuke", "Zuke::Japanese": "zuke", French: null });
    assert.deepEqual([await during("Mine"), await during("French")], ["zuke", "none"]);
    await setDeckPitch(me, id, { deck: "Mine", cards: "all" });
    assert.deepEqual([await during("Mine"), await during("Mine::Verbs"), await during("Zuke::Japanese")], ["all", "all", "zuke"]);
    await setDeckPitch(me, id, { deck: "Mine::Verbs", cards: "zuke" });
    await setDeckPitch(me, id, { deck: "Zuke::Japanese", cards: "none" });
    assert.deepEqual(await shown(), { Mine: "all", "Mine::Verbs": "zuke", "Zuke::Japanese": "none", French: null });

    // Changing something else about the app keeps it, and so does another name.
    await updateConnection(me, id, { config: { wordDeck: "" } });
    await followRename(open((await query<Parameters<typeof open>[0]>("SELECT * FROM connections WHERE id = $1", [id]))[0]!), "Mine", "Core");
    assert.deepEqual(await kept(), { Core: "all", "Core::Verbs": "zuke", "Zuke::Japanese": "none" });
    await followRename(open((await query<Parameters<typeof open>[0]>("SELECT * FROM connections WHERE id = $1", [id]))[0]!), "Core", "Mine");

    // What it would be anyway is not kept, and a deck takes along those inside it.
    await setDeckPitch(me, id, { deck: "Zuke::Japanese", cards: "zuke" });
    await setDeckPitch(me, id, { deck: "Mine", cards: "all" });
    assert.deepEqual(await kept(), { Mine: "all" });
    await setDeckPitch(me, id, { deck: "Mine", cards: "zuke" });
    assert.deepEqual(await kept(), {});

    await assert.rejects(setDeckPitch(me, id, { deck: "Mine", cards: "some" }), /Choose which/);
    await assert.rejects(setDeckPitch(me, id, { deck: "Gone", cards: "all" }), /no longer there/);
    await assert.rejects(setDeckPitch(other, id, { deck: "Mine", cards: "all" }), /does not exist/);
  });
});
