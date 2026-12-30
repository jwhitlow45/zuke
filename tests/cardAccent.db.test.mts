import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { available, body, finish, plainDecks, serve } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { createConnection, updateConnection } = await import("../lib/connections");
const { setDeckAccents, setDeckKana } = await import("../lib/deckAudio");
const { followRename, listDecks } = await import("../lib/decks");
const { open } = await import("../lib/connections");
const { studyAccents, studyTurn } = await import("../lib/study");

const WORDS: [id: number, kanji: string[], kana: string[], pos: string, gloss: string, pitch?: Record<string, number>][] = [
  [1, ["閉める"], ["しめる"], "v1", "to close", { しめる: 2 }], [2, ["飲む"], ["のむ"], "v5m", "to drink", { のむ: 1 }], [3, ["勉強"], ["べんきょう"], "vs", "study", { べんきょう: 0 }], [4, ["来る"], ["くる"], "vk", "to come", { くる: 1 }],
  [5, [], ["コーヒー"], "n", "coffee", { コーヒー: 3 }], [6, ["山"], ["やま"], "n", "mountain"], [7, ["橋"], ["はし"], "n", "bridge", { はし: 2 }], [8, ["箸"], ["はし"], "n", "chopsticks", { はし: 1 }], [9, ["有る"], ["ある"], "v5aru", "to be"],
];
type Note = { kind: string; deck?: string; fields: Record<string, string>; tags?: string[] };

after(() => finish(() => pool().end()));

describe("how words are said on flashcards", { skip: !available && "no Postgres on localhost:5433" }, () => {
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
          modelTemplates: () => ({ Card: { Front: "{{Word}}", Back: backs[params.modelName] ?? "{{FrontSide}}" } }), findNotes: () => Object.entries(notes).filter(([, n]) => params.query.startsWith(`"note:${n.kind}"`) && (!n.deck || (!params.query.includes(`-"deck:${n.deck}"`) && (!params.query.includes(` ("deck:`) || params.query.includes(`"deck:${n.deck}"`))))).map(([c]) => Number(c) + 1000),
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

  /** How it would be drawn, by card. */
  const found = async (all: number[], made: number[] = []) => Object.fromEntries(Object.entries(await studyAccents(me, id, "ja", all.map(String), made.map(String))).map(([c, p]) => [c, "kana" in p ? `${p.word} ${p.kana} ${p.fall}` : p]));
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
    await assert.rejects(studyAccents(other, id, "ja", ["1"], []), /not connected/);
    asked.length = 0;
    for (const [language, card] of [["ja", "1; drop"], ["fr", "1"], ["", "1"]] as const) assert.deepEqual(await studyAccents(me, id, language, ["x", card], [""]), {});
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

  it("looks for the field in decks of the same language only", async () => {
    const of = (deck: string, from: number, fields: Note["fields"]) => Array.from({ length: 30 }, (_, i) => [from + i, { kind: "Plain", deck, fields }] as const);
    notes = Object.fromEntries([...of("Mine", 1, { One: "to close", Two: "閉める" }), ...of("French", 101, { One: "はな", Two: "nose" })]);
    assert.deepEqual(await found([7]), { 7: "閉める しめる 2" });
  });

  it("is chosen for each deck, and goes on in the decks inside", async () => {
    const shown = async () => Object.fromEntries((await listDecks(me, id)).map((d) => [d.name, d.accents?.cards ?? null])), kept = async () => (await query<{ pitch: object }>("SELECT config->'pitch' AS pitch FROM connections WHERE id = $1", [id]))[0]!.pitch;
    const during = async (name: string) => { deck = name; return (await studyTurn(me, id, { deck: "2" })).cards[0]!.accents; };
    assert.deepEqual(await shown(), { Mine: "zuke", "Mine::Verbs": "zuke", "Zuke::Japanese": "zuke", French: null });
    assert.deepEqual([await during("Mine"), await during("French")], ["zuke", "none"]);
    await setDeckAccents(me, id, { deck: "Mine", cards: "all" });
    assert.deepEqual([await during("Mine"), await during("Mine::Verbs"), await during("Zuke::Japanese")], ["all", "all", "zuke"]);
    await setDeckAccents(me, id, { deck: "Mine::Verbs", cards: "zuke" });
    await setDeckAccents(me, id, { deck: "Zuke::Japanese", cards: "none" });
    assert.deepEqual(await shown(), { Mine: "all", "Mine::Verbs": "zuke", "Zuke::Japanese": "none", French: null });

    // Changing something else about the app keeps it, and so does another name.
    await updateConnection(me, id, { config: { wordDeck: "" } });
    await followRename(open((await query<Parameters<typeof open>[0]>("SELECT * FROM connections WHERE id = $1", [id]))[0]!), "Mine", "Core");
    assert.deepEqual(await kept(), { Core: "all", "Core::Verbs": "zuke", "Zuke::Japanese": "none" });
    await followRename(open((await query<Parameters<typeof open>[0]>("SELECT * FROM connections WHERE id = $1", [id]))[0]!), "Core", "Mine");

    // What it would be anyway is not kept, and a deck takes along those inside it.
    await setDeckAccents(me, id, { deck: "Zuke::Japanese", cards: "zuke" });
    await setDeckAccents(me, id, { deck: "Mine", cards: "all" });
    assert.deepEqual(await kept(), { Mine: "all" });
    await setDeckAccents(me, id, { deck: "Mine", cards: "zuke" });
    assert.deepEqual(await kept(), {});

    await assert.rejects(setDeckAccents(me, id, { deck: "Mine", cards: "some" }), /Choose which/);
    await assert.rejects(setDeckAccents(me, id, { deck: "Gone", cards: "all" }), /no longer there/);
    await assert.rejects(setDeckAccents(other, id, { deck: "Mine", cards: "all" }), /does not exist/);
  });

  it("is the stress or the tones in other languages, with their own dictionary", async () => {
    const words: [language: string, word: string, reading: string | null, said: string | null][] = [
      ["ru", "слово", "сло́во", "сло́во"], ["ru", "замок", null, "за́мок"], ["ru", "замок", null, "замо́к"], ["it", "telefono", null, "tele\u0331fono"],
      ["zh", "學生", "xuésheng", null], ["vi", "cảm ơn", null, null], ["vi", "nước", "渃", null], ["vi", "nước", "著", null], ["th", "ดี", "dii", null], ["th", "น้ำ", "náam", null],
    ];
    for (const language of ["ru", "it", "zh", "vi", "th"]) await query("INSERT INTO dictionary_versions (language, version, loaded_at) VALUES ($1, '1', now()) ON CONFLICT DO NOTHING", [language]);
    for (const [i, [language, word, reading, said]] of words.entries()) await query("INSERT INTO wiktionary_words (language, id, key, word, reading, said, data) VALUES ($1, $2, $3, $4, $5, $6, '[]')", [language, i, word.toLowerCase(), word, reading, said]);
    await query("INSERT INTO wiktionary_forms (language, key, word, word_key, note) VALUES ('zh', '学生', '學生', '學生', 'Simplified-Chinese')");
    notes = Object.fromEntries([["ru", "слово"], ["ru", "замок"], ["it", "telefono"], ["zh", "学生"], ["vi", "cảm ơn"], ["th", "ดี"], ["ru", "незнакомо"]].map(([kind, word], i) => [i + 1, { kind, fields: { Word: word, Meaning: "" } }])) as typeof notes;
    const all = async (language: string) => studyAccents(me, id, language, ["1", "2", "3", "4", "5", "6", "7"], []);
    assert.deepEqual(await all("ru"), { 1: { word: "слово", said: "сло́во" } });
    assert.deepEqual(await all("it"), { 3: { word: "telefono", said: "tele\u0331fono" } });
    assert.deepEqual(await all("zh"), { 4: { word: "学生", reading: "xuésheng" } });
    assert.deepEqual(await all("vi"), { 5: { word: "cảm ơn", reading: "cảm ơn" } });
    assert.deepEqual(await all("th"), { 6: { word: "ดี", reading: "dii" } });
    // A deck that nobody has chosen a language for is not one of these.
    await query(`UPDATE connections SET config = config || '{"decks": {"Mine": "ja", "Russian": "ru"}}' WHERE id = $1`, [id]);
    const of = (deck: string, from: number, fields: Note["fields"]) => Array.from({ length: 30 }, (_, i) => [from + i, { kind: "Any", deck, fields }] as const);
    notes = Object.fromEntries([...of("Russian", 1, { One: "слово", Two: "word" }), ...of("Mine", 101, { One: "to close", Two: "閉める" }), ...of("Other", 201, { One: "number", Two: "слово" })]);
    assert.deepEqual(await studyAccents(me, id, "ru", ["3"], []), { 3: { word: "слово", said: "сло́во" } });
  });
});

describe("the options of a deck", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const me = { id: "", is_admin: true, languages: [{ language: "ja" }, { language: "ru" }] };
  let id = "";
  const languages = { Core: "ja", "Zuke::Japanese": "ja", "Zuke::Russian": "ru", Slovo: "ru", French: "fr", Hanzi: "zh", English: "en", "Kanji::N5": "ja" };
  const names = ["Core", "Zuke", "Zuke::Japanese", "Zuke::Russian", "Slovo", "French", "Hanzi", "English", "Kanji", "Kanji::N5", "Loose"];
  before(async () => {
    await ready();
    await query("DELETE FROM users");
    me.id = await auth.createAccount({ username: "Owner", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }, { language: "ru", goal_minutes: 60 }], timezone: "UTC" });
    const card = { id: "1", stamp: "1", kind: "review", number: 1, front: "", back: "", css: "", waits: ["1m", "2d", "4d", "5d"], autoplay: true, replays: true };
    const url = await serve(
      async (req, res) => { const { action, params } = JSON.parse(await body(req)); const results: Record<string, () => unknown> = { deckNamesAndIds: () => Object.fromEntries(names.map((n, i) => [n, i + 2])), getDeckStats: () => ({}), multi: () => plainDecks(params.actions) }; res.end(JSON.stringify({ result: results[action]?.() ?? [], error: null })); },
      async (req, res) => { const { action, deck: asked } = JSON.parse(await body(req)); const deck = names[Number(asked ?? 2) - 2] ?? "Core"; res.end(JSON.stringify({ zuke: 1, ...(action && { study: { name: deck, cards: [{ ...card, deck }], counts: { new: 1, learning: 0, review: 0 }, later: null, undo: false, counted: false } }) })); },
    );
    id = await createConnection(me, { type: "anki", config: { url, decks: languages, wordDeck: "auto" }, secret: "a key" });
    await query("UPDATE connections SET state = state || '{\"ankiweb\": {\"account\": null}}' WHERE id = $1", [id]);
  });
  const view = async () => Object.fromEntries((await listDecks(me, id)).map((d) => [d.name, d]));

  it("are those that make sense in its language", async () => {
    const decks = await view(), of = (name: string) => [decks[name]!.accents?.kind ?? null, decks[name]!.kana !== null, decks[name]!.voices, decks[name]!.play !== null];
    assert.deepEqual(Object.fromEntries(names.map((n) => [n, of(n)])), {
      Core: ["pitch", true, true, true], "Zuke::Japanese": ["pitch", true, true, true], "Zuke::Russian": ["stress", false, true, true], Slovo: ["stress", false, true, true],
      French: [null, false, true, true], Hanzi: ["tones", false, true, true], English: [null, false, false, true],
      // Two kinds inside, one, and none, which is studied in the first language somebody learns.
      Zuke: [null, true, true, true], Kanji: ["pitch", true, true, true], "Kanji::N5": ["pitch", true, true, true], Loose: ["pitch", true, true, true],
    });
    // Nothing can be saved in a language without a dictionary, so no card there gets audio from a video.
    assert.deepEqual([decks["Zuke::Japanese"]!.audio, decks.French!.audio, decks.English!.audio], [true, false, null]);
  });

  it("say when a deck shows kana, and those inside follow", async () => {
    const kept = async () => (await query<{ kana: object }>("SELECT config->'kana' AS kana FROM connections WHERE id = $1", [id]))[0]!.kana;
    const during = async (name: string) => (await studyTurn(me, id, { deck: String(names.indexOf(name) + 2) })).cards[0]!.kana;
    await setDeckKana(me, id, { deck: "Kanji", when: "answer" });
    const { Kanji, "Kanji::N5": inside } = await view();
    assert.deepEqual([Kanji!.kana, inside!.kana], [{ own: "answer", around: null }, { own: null, around: { deck: "Kanji", when: "answer" } }]);
    await setDeckKana(me, id, { deck: "Kanji::N5", when: "usual" });
    assert.deepEqual(await kept(), { Kanji: "answer", "Kanji::N5": "usual" });
    await setDeckKana(me, id, { deck: "Kanji", when: "tap", inside: true });
    assert.deepEqual(await kept(), { Kanji: "tap" });
    await setDeckKana(me, id, { deck: "Kanji", when: "usual", inside: true });
    assert.deepEqual(await kept(), {});
    await assert.rejects(setDeckKana(me, id, { deck: "Kanji", when: "never" }), /Choose when/);
    await setDeckKana(me, id, { deck: "Core", when: "shown" });
    await updateConnection(me, id, { config: { wordDeck: "" } });
    assert.deepEqual(await kept(), { Core: "shown" });
    assert.deepEqual([await during("Core"), await during("French")], ["shown", null]);
  });
});
