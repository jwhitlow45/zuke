import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { after, before, describe, it } from "node:test";
import { available, body, finish, plainDecks, serve, standInFor } from "./helpers.mts";

const { pool, query, ready, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { encrypt } = await import("../lib/crypto");
const { listConnections, open, updateConnection } = await import("../lib/connections");
const { ankiFile, played, readAloud, sentenceHtml, swapAudio } = await import("../lib/cards");
const { chooseAudio, deliverWords, highlightWord, knownWords, listWords, removeWord, saveWord, sendWordsNow, wantsAudio } = await import("../lib/words");
const { setDeckAudio } = await import("../lib/deckAudio");
const { createDeck, listDecks, removeDeck, renameDeck, wordDeckChoices } = await import("../lib/decks");
const { insertEntry } = await import("../lib/entries");
const { anki, fillFields } = await import("../lib/sources/anki");
const { mochi: mochiSource } = await import("../lib/sources/mochi");
const { wanikani } = await import("../lib/sources/wanikani");
const { spotify, finishSpotify } = await import("../lib/sources/spotify");
const { loadDictionary, lookup, lookupAt } = await import("../lib/dictionary");
const { participle, readRow, rowsIn, simplifiedCharacters } = await import("../lib/wiktionary");
const { candidates, lookupKey, verbsWithin } = await import("../lib/spelling");
type Connection = import("../lib/sources/types").Connection;

const context = { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 };

describe("words and flashcards", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let userId = "";
  const connect = async (type: string, config: object, secret = "key") => {
    const [row] = await query<Parameters<typeof open>[0]>("INSERT INTO connections (user_id, type, name, config, secret, allow_private) VALUES ($1, $2, $2, $3, $4, true) RETURNING *", [userId, type, JSON.stringify(config), encrypt(secret)]);
    return open(row!);
  };
  const reload = async (c: Connection) => (await query<{ state: Record<string, unknown> }>("SELECT state FROM connections WHERE id = $1", [c.id]))[0]!.state;
  const counted = async (c: Connection) => (await query<{ decks: object }>("SELECT config->'decks' AS decks FROM connections WHERE id = $1", [c.id]))[0]!.decks;
  const sent = (c: Connection) => query<{ word: string; error: string | null }>("SELECT w.word, d.error FROM word_deliveries d JOIN saved_words w ON w.id = d.word_id WHERE d.connection_id = $1 ORDER BY w.created_at", [c.id]);

  before(async () => {
    await ready();
    userId = await auth.createAccount({ username: "Words", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    await saveWord(userId, { language: "ja", word: "食べる", reading: "たべる", meaning: "to eat", sentence: "りんごを食べたい <b>。", matched: "食べたい", title: "Video", url: "https://www.youtube.com/watch?v=abc", image_url: "https://i.ytimg.com/vi/abc/mqdefault.jpg" });
    await saveWord(userId, { language: "es", word: "perro", meaning: "dog", sentence: "El perro" });
  });
  after(() => finish(() => pool().end()));

  it("keeps one copy of a word from the same sentence", async () => {
    const twice = { language: "es", word: "gato", meaning: "cat", sentence: "Un gato" };
    const ids = await Promise.all([saveWord(userId, twice), saveWord(userId, twice)]);
    assert.equal(ids[0], ids[1]);
    await query("DELETE FROM saved_words WHERE id = $1", [ids[0]]);
    await saveWord(userId, { language: "es", word: "perro", meaning: "dog", sentence: "El perro" });
    assert.equal((await listWords(userId)).length, 2);
    await assert.rejects(saveWord(userId, { language: "ja", word: "x", url: "javascript:alert(1)" }), /http/);
  });

  it("turns off the highlight of one word, in every sentence it was or will be saved from", async () => {
    const hot = { language: "ja", word: "辛い", meaning: "x" };
    const [first] = await Promise.all([saveWord(userId, { ...hot, reading: "からい", sentence: "一" }), saveWord(userId, { ...hot, reading: "からい", sentence: "二" }), saveWord(userId, { ...hot, reading: "つらい", sentence: "一" })]);
    const plain = async () => (await knownWords(userId, "ja")).filter((k) => k.word === "辛い" && k.plain).map((k) => [k.reading, k.ids.length]);
    assert.deepEqual(await plain(), [], "highlighted until somebody says otherwise");
    assert.equal(await highlightWord(userId, first, false), true);
    assert.deepEqual(await plain(), [["からい", 2]], "another reading is another word");
    await saveWord(userId, { ...hot, reading: "からい", sentence: "三" });
    assert.deepEqual([await plain(), (await listWords(userId)).filter((w) => w.word === "辛い").map((w) => w.highlighted).sort()], [[["からい", 3]], [false, false, false, true]]);
    const other = await auth.createAccount({ username: "Somebody", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], invite: await auth.createInvite(userId, null) });
    assert.deepEqual([await highlightWord(other, first, true), await highlightWord(userId, "no id", true)], [false, false]);
    assert.equal(await highlightWord(userId, first, true), true);
    assert.deepEqual(await plain(), []);
    await query("DELETE FROM saved_words WHERE word = '辛い'");
  });

  it("writes cards that cannot carry markup from a subtitle", () => {
    assert.equal(sentenceHtml({ sentence: "a <i>word</i>", matched: "word" }), "a &lt;i&gt;<b>word</b>&lt;/i&gt;");
  });

  it("writes a file Anki can import", async () => {
    const lines = ankiFile(await listWords(userId)).split("\n");
    assert.equal(lines[0], "#separator:tab");
    assert.ok(lines.some((l) => l.startsWith("食べる\tたべる\tto eat\tりんごを<b>食べたい</b>")));
    assert.ok(lines.slice(4, 6).every((l) => l.split("\t").length === 7));
  });

  it("sends what Anki refused again once another note type is chosen", async () => {
    const url = await serve(async (req, res) => {
      const { action, params } = JSON.parse(await body(req));
      const result = { deckNames: ["Mine"], modelNames: ["Rules", "Basic"], modelFieldNames: params?.modelName === "Basic" ? ["Front", "Back"] : ["Kanji number"], addNote: 1 }[action as string] ?? null;
      res.end(JSON.stringify({ result, error: null }));
    });
    const c = await connect("anki", { url, noteType: "Rules", wordDeck: "Mine" });
    await deliverWords(c);
    assert.ok((await sent(c)).every((d) => /Choose another note type/.test(d.error ?? "")));
    await updateConnection({ id: userId } as never, c.id, { config: { url, noteType: "Basic", wordDeck: "Mine" } });
    const [row] = await query<Parameters<typeof open>[0]>("SELECT * FROM connections WHERE id = $1", [c.id]);
    await deliverWords(open(row!));
    assert.deepEqual((await sent(c)).map((d) => d.error), [null, null]);
    await query("DELETE FROM connections WHERE id = $1", [c.id]);
  });

  it("makes Anki cards once, in a deck for each language", async () => {
    const calls: { action: string; params: Record<string, never> }[] = [];
    const url = await serve(async (req, res) => {
      const { action, params } = JSON.parse(await body(req));
      calls.push({ action, params });
      const result = { deckNames: ["Zuke::Spanish"], modelNames: ["Basic"], modelFieldNames: ["Word", "Reading", "Meaning", "Sentence", "Source", "Picture"], addNote: 1 }[action as string] ?? null;
      res.end(JSON.stringify({ result, error: action === "addNote" && params.note.fields.Word === "perro" ? "cannot create note because it is a duplicate" : null }));
    });
    const c = await connect("anki", { url, wordDeck: "zuke:automatic" });
    await deliverWords(c);
    await deliverWords(c);
    const notes = calls.filter((x) => x.action === "addNote").map((x) => (x.params as unknown as { note: { deckName: string; fields: Record<string, string> } }).note);
    assert.deepEqual(notes.map((n) => n.deckName), ["Zuke::Japanese", "Zuke::Spanish"]);
    assert.equal(notes[0]!.fields.Sentence, "りんごを<b>食べたい</b> &lt;b&gt;。");
    assert.deepEqual(await sent(c), [{ word: "食べる", error: null }, { word: "perro", error: null }]);
    assert.deepEqual((await knownWords(userId, "ja")).find((k) => k.word === "食べる")!.apps, [c.name], "removing the word can say that its card goes too");
    // The Spanish deck was there already, and not counting it may have been a choice.
    assert.deepEqual(await counted(c), { "Zuke::Japanese": "ja" });
  });

  /** Enough of Anki to look after decks, notes, and reviews. */
  const pretendAnki = async () => {
    const day = 86_400_000, now = Date.now();
    const decks = new Map<string, { id: number; reviews: [at: number, ms: number][] }>([["Default", { id: 1, reviews: [] }], ["Japanese", { id: 2, reviews: [] }], ["Japanese::Verbs", { id: 3, reviews: [] }], ["Korean", { id: 4, reviews: [] }]]);
    const notes = new Map<number, { deck: string; word: string; tag: string }>();
    const state = { closed: false, asleep: Promise.resolve(), next: 100, decks, notes, at: (daysAgo: number, hour = 0) => now - daysAgo * day - hour * 3600_000 };
    const url = await serve(async (req, res) => {
      if (state.closed) return void req.socket.destroy();
      const { action, method, params = {} } = JSON.parse(await body(req));
      await state.asleep;
      const say = (result: unknown, error: string | null = null) => res.end(JSON.stringify({ result, error }));
      if (req.url === "/api/v1") {
        assert.equal(method, "decks.update");
        for (const [name, d] of [...decks]) if (name === params.deck.name || name.startsWith(`${params.deck.name}::`)) { decks.delete(name); decks.set(params.name + name.slice(params.deck.name.length), d); }
        return res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }));
      }
      if (action === "deckNames") return say([...decks.keys()]);
      if (action === "deckNamesAndIds") return say(Object.fromEntries([...decks].map(([name, d]) => [name, d.id])));
      if (action === "getDeckStats") return say(Object.fromEntries([...decks.values()].map((d) => [d.id, { deck_id: d.id, total_in_deck: 10, new_count: 1, learn_count: 0, review_count: 2 }])));
      if (action === "multi") return say(plainDecks(params.actions));
      if (action === "createDeck") { if (!decks.has(params.deck)) decks.set(params.deck, { id: state.next++, reviews: [] }); return say(1); }
      if (action === "deleteDecks") { assert.equal(params.cardsToo, true); for (const name of [...decks.keys()]) if (params.decks.some((d: string) => name === d || name.startsWith(`${d}::`))) decks.delete(name); return say(null); }
      if (action === "cardReviews") return say(decks.get(params.deck)!.reviews.filter(([at]) => at > params.startID).map(([at, ms]) => [at, 1, 0, 3, 1, 1, 2500, ms, 1]));
      if (action === "modelNames") return say(["Zuke"]);
      if (action === "modelFieldNames") return say(["Word", "Reading", "Meaning", "Sentence", "Source", "Picture"]);
      if (action === "addNote") {
        const { deckName, fields, tags, options } = params.note;
        if (!options.allowDuplicate && [...notes.values()].some((n) => n.deck === deckName && n.word === fields.Word)) return say(null, "cannot create note because it is a duplicate");
        notes.set(++state.next, { deck: deckName, word: fields.Word, tag: tags[0] });
        return say(state.next);
      }
      if (action === "findNotes") return say([...notes].filter(([, n]) => n.tag === "zuke" && params.query === `tag:zuke "note:Zuke" "Word:${n.word}"`).map(([id]) => id));
      if (action === "deleteNotes") { for (const id of params.notes) notes.delete(id); return say(null); }
      return say(null, "unsupported action");
    });
    return { url, ...state, close: (closed: boolean) => { state.closed = closed; }, sleep: () => { let wake = () => {}; state.asleep = new Promise((r) => { wake = r; }); return wake; } };
  };
  const words = (a: { notes: Map<number, { word: string }> }) => [...a.notes.values()].map((n) => n.word).sort();

  it("takes the card along when a word is removed", async () => {
    const a = await pretendAnki();
    const c = await connect("anki", { url: a.url, wordDeck: "Japanese" });
    const save = (word: string, sentence: string) => saveWord(userId, { language: "ja", word, reading: "よみ", meaning: "x", sentence });
    const cards = () => words(a).filter((w) => w.startsWith("例"));
    const [one, again, other, theirs] = [await save("例一", "一。"), await save("例一", "二。"), await save("例二", "三。"), await save("例三", "四。")];
    a.notes.set(1, { deck: "Japanese", word: "例三", tag: "" });
    await deliverWords(c);
    assert.deepEqual(cards(), ["例一", "例三", "例二"].sort());

    assert.equal(await removeWord("00000000-0000-0000-0000-000000000000", one), false, "somebody else removed it");
    await removeWord(userId, one);
    await deliverWords(c);
    assert.ok(cards().includes("例一"), "the other sentence still needs it");
    await removeWord(userId, again);
    await removeWord(userId, theirs);
    await deliverWords(c);
    assert.deepEqual(cards(), ["例三", "例二"].sort(), "a card somebody made on their own stays");

    // While Anki is closed it waits, and the same word saved again meanwhile gets a card of its own.
    a.close(true);
    await removeWord(userId, other);
    await assert.rejects(deliverWords(c));
    const back = await save("例二", "三。");
    a.close(false);
    const old = [...a.notes].find(([, n]) => n.word === "例二")![0];
    await Promise.all([deliverWords(c), deliverWords(c)]);
    const fresh = [...a.notes].filter(([, n]) => n.word === "例二").map(([id]) => id);
    assert.ok(fresh.length === 1 && fresh[0] !== old);
    // From before Zuke kept the names of cards.
    await query("UPDATE word_deliveries SET card = NULL WHERE word_id = $1", [back]);
    await removeWord(userId, back);
    await deliverWords(c);
    assert.deepEqual(cards(), ["例三"]);
    // Two copies removed at the same moment do not each leave the card to the other.
    const both = await Promise.all([save("例四", "五。"), save("例四", "六。")]);
    await deliverWords(c);
    await Promise.all(both.map((id) => removeWord(userId, id)));
    await deliverWords(c);
    assert.deepEqual(cards(), ["例三"]);
    assert.equal((await query("SELECT 1 FROM card_removals")).length, 0);
    await query("DELETE FROM connections WHERE id = $1", [c.id]);
  });

  it("keeps two words apart that are spelled the same", async () => {
    const a = await pretendAnki();
    const c = await connect("anki", { url: a.url, wordDeck: "Japanese" });
    const save = (reading: string, sentence: string) => saveWord(userId, { language: "ja", word: "辛い", reading, sentence });
    const cards = () => words(a).filter((w) => w === "辛い").length;
    const [hard, spicy] = [await save("つらい", "辛いって辛い。"), await save("からい", "辛いって辛い。")];
    assert.notEqual(hard, spicy);
    assert.equal(await save("からい", "辛いって辛い。"), spicy);
    await deliverWords(c);
    assert.equal(cards(), 2);
    const again = await save("からい、つらい", "もう一度。");
    const more = await save("からい", "まだ辛い。");
    await deliverWords(c);
    assert.equal(cards(), 2, "another sentence shares the card of its own reading");
    for (const id of [spicy, more, again]) await removeWord(userId, id);
    await deliverWords(c);
    assert.equal(cards(), 1);
    await removeWord(userId, hard);
    await deliverWords(c);
    assert.equal(cards(), 0);
    await query("DELETE FROM connections WHERE id = $1", [c.id]);
  });

  it("moves to telling saved words apart by their reading without losing any", async () => {
    const db = await pool().connect();
    try {
      await db.query("BEGIN");
      await db.query("DROP INDEX saved_words_each_idx");
      const rows = [["辛い", "つらい"], ["辛い", "つらい"], ["辛い", "からい"], ["辛い", null], ["辛い", null]];
      for (const [i, [word, reading]] of rows.entries()) await db.query("INSERT INTO saved_words (user_id, language, word, reading, sentence, created_at) VALUES ($1, 'ja', $2, $3, '同じ', now() + $4 * interval '1 second')", [userId, word, reading, i]);
      const { readFile } = await import("node:fs/promises");
      const schema = await readFile("db/schema.sql", "utf8");
      await db.query(schema);
      await db.query(schema);
      assert.deepEqual((await db.query("SELECT reading FROM saved_words WHERE sentence = '同じ' ORDER BY created_at")).rows.map((r) => r.reading), ["つらい", "からい", null]);
    } finally {
      await db.query("ROLLBACK");
      db.release();
    }
  });

  it("puts the word that is meant before others spelled the same", async () => {
    const entries: Record<string, [word: string, pos: string, glosses: string[], forms?: Record<string, string>][]> = {
      es: [
        ["ojalar", "v", ["to make buttonholes"], { ojalá: "informal second-person singular imperative vos-form" }], ["ojalá", "adv", ["I hope"]],
        ["fría", "n", ["cold beer"]], ["frío", "adj", ["cold", "cool"], { fría: "singular feminine" }],
        ["cara", "n", ["face", "side"]], ["caro", "adj", ["dear"], { cara: "singular feminine" }],
        ["ayudarme", "v", ["infinitive of ayudar combined with me"]], ["ayudar", "v", ["to help"], { ayudarme: "infinitive" }],
        ["dar", "v", ["to give"], { di: "first-person singular indicative preterite" }],
        ["decir", "v", ["to say"], { di: "informal second-person singular imperative", dime: "informal second-person singular imperative" }],
        ["vino", "n", ["wine"]], ["venir", "v", ["to come"], { vino: "third-person singular indicative preterite" }],
        ["pilar", "n", ["pillar"]], ["Pilar", "name", ["a female given name"]],
      ],
      fr: [["est", "n", ["east"]], ["être", "v", ["to be"], { est: "third-person singular present indicative" }], ["dire", "v", ["to say"], { dis: "first-person singular present indicative" }]],
      de: [["fragen", "v", ["to ask"]], ["Frage", "n", ["question"], { fragen: "nominative plural" }], ["spielen", "v", ["to play"], { spiele: "first-person singular present indicative" }], ["Spiel", "n", ["game"], { spiele: "nominative plural" }]],
      ko: [["안", "n", ["inside"]], ["안", "adv", ["not"]], ["잘", "adv", ["well"]], ["잘하다", "v", ["to do well"]], ["오", "num", ["five"]], ["오다", "v", ["to come"]], ["외다", "v", ["to recite"], { 오네: "alternative Gyeongsang" }]],
      ru: [["замок", "n", ["castle"]], ["замок", "n", ["lock"]]],
      hr: [["vod", "n", ["conduit"], { voda: "genitive singular" }], ["voda", "n", ["water"]]],
      zh: [["貴", "char", ["expensive"]], ["后", "char", ["empress"]], ["後", "char", ["after"], { 后: "Simplified-Chinese" }], ["馬", "char", ["horse"], { 吗: "alternative Simplified-Chinese" }], ["嗎", "char", ["question particle"], { 吗: "Simplified-Chinese" }]],
    };
    await query("DELETE FROM wiktionary_words");
    await query("DELETE FROM wiktionary_forms");
    for (const [language, list] of Object.entries(entries)) {
      for (const [id, [word, pos, glosses, forms]] of list.entries()) {
        await query("INSERT INTO wiktionary_words (language, id, key, word, data) VALUES ($1, $2, $3, $4, $5)", [language, id, lookupKey(word, language), word, JSON.stringify(glosses.map((g) => ({ pos: [pos], notes: [], glosses: [g] })))]);
        for (const [form, note] of Object.entries(forms ?? {})) await query("INSERT INTO wiktionary_forms (language, key, word, word_key, note) VALUES ($1, $2, $3, $4, $5)", [language, form, word, lookupKey(word, language), note]);
      }
    }
    const first = async (language: string, line: string, tapped: string) => {
      const [r] = (await lookupAt(line.slice(line.indexOf(tapped)), line.slice(0, line.indexOf(tapped)), language)).results;
      return r && [r.matched, r.word, r.senses[0]!.glosses[0]];
    };
    assert.deepEqual(await first("es", "Ojalá venga.", "Ojalá"), ["Ojalá", "ojalá", "I hope"]);
    assert.deepEqual(await first("es", "Está fría.", "fría"), ["fría", "frío", "cold"]);
    assert.deepEqual(await first("es", "La cara.", "cara"), ["cara", "cara", "face"]);
    assert.deepEqual(await first("es", "El vino.", "vino"), ["vino", "vino", "wine"]);
    assert.deepEqual(await first("es", "¿Puedes ayudarme?", "ayudarme"), ["ayudarme", "ayudar", "to help"]);
    assert.deepEqual(await first("es", "Dímelo.", "Dímelo"), ["Dímelo", "decir", "to say"]);
    assert.deepEqual(await first("es", "Díselo.", "Díselo"), ["Díselo", "decir", "to say"]);
    assert.deepEqual(await first("es", "¿Dónde está Pilar?", "Pilar"), ["Pilar", "Pilar", "a female given name"]);
    assert.deepEqual(await first("fr", "Il est tard.", "est"), ["est", "être", "to be"]);
    assert.deepEqual(await first("fr", "Alors, dis-moi.", "dis-moi"), ["dis", "dire", "to say"]);
    assert.deepEqual(await first("de", "Ich habe Fragen.", "Fragen"), ["Fragen", "Frage", "question"]);
    assert.deepEqual(await first("de", "Ich will fragen.", "fragen"), ["fragen", "fragen", "to ask"]);
    assert.deepEqual(await first("de", "Die Spiele.", "Spiele"), ["Spiele", "Spiel", "game"]);
    assert.deepEqual(await first("de", "Ich spiele.", "spiele"), ["spiele", "spielen", "to play"]);
    assert.deepEqual(await first("ko", "안 돼.", "안"), ["안", "안", "not"]);
    assert.deepEqual(await first("ko", "잘하네요.", "잘하네요"), ["잘하", "잘하다", "to do well"]);
    assert.deepEqual(await first("ko", "비가 오네요.", "오네요"), ["오", "오다", "to come"]);
    assert.deepEqual(await first("zh", "以后", "后"), ["后", "后", "after"]);
    assert.deepEqual(await first("zh", "好吗?", "吗"), ["吗", "吗", "question particle"]);
    // Text for learners prints the stress. It is the word's own spelling with the mark or without it, and it tells two words apart.
    await query("UPDATE wiktionary_words SET said = CASE id WHEN 0 THEN 'за́мок' WHEN 1 THEN 'замо́к' END WHERE language = 'ru'");
    await query("UPDATE wiktionary_words SET said = CASE id WHEN 0 THEN 'vȏd' WHEN 1 THEN 'vòda' END WHERE language = 'hr'");
    assert.deepEqual(await first("ru", "Он сломал замо́к.", "замо́к"), ["замо́к", "замок", "lock"]);
    assert.deepEqual(await first("ru", "За́мок стоит.", "За́мок"), ["За́мок", "замок", "castle"]);
    assert.deepEqual(await first("hr", "To je vòda.", "vòda"), ["vòda", "voda", "water"]);
    assert.deepEqual(await first("hr", "To je voda.", "voda"), ["voda", "voda", "water"]);
    await query("DELETE FROM wiktionary_words");
    await query("DELETE FROM wiktionary_forms");
  });

  it("looks after decks, and the time logged from them follows", async () => {
    const a = await pretendAnki();
    const me = { id: userId, is_admin: true };
    const c = await connect("anki", { url: a.url, wordDeck: "zuke:automatic", decks: { Japanese: "ja" } });
    const review = (deck: string, daysAgo: number, seconds: number) => a.decks.get(deck)!.reviews.push([a.at(daysAgo), seconds * 1000]);
    const count = async () => {
      const fresh = open((await query<Parameters<typeof open>[0]>("SELECT * FROM connections WHERE id = $1", [c.id]))[0]!);
      const { entries = [], gone = [], state } = await anki.poll(fresh, context);
      await transaction(async (db) => {
        for (const e of entries) await insertEntry(db, userId, e.entry, e.onDuplicate);
        await db.query("DELETE FROM entries WHERE user_id = $1 AND external_id = ANY($2::text[])", [userId, gone]);
        await db.query("UPDATE connections SET state = state || $2 WHERE id = $1", [c.id, JSON.stringify(state)]);
      });
    };
    const logged = async () => Object.fromEntries((await query<{ series: string; language: string; total: string }>("SELECT series, language, sum(seconds)::text AS total FROM entries WHERE connection_id = $1 GROUP BY 1, 2 ORDER BY 1", [c.id])).map((r) => [`${r.series}/${r.language}`, Number(r.total)]));
    const choose = async (decks: object) => { const { updateConnection } = await import("../lib/connections"); await updateConnection(me, c.id, { config: { decks } }); };
    review("Japanese", 40, 100); review("Japanese::Verbs", 40, 10); review("Japanese::Verbs", 30, 1); review("Japanese", 2, 200); review("Japanese::Verbs", 2, 20); review("Japanese::Verbs", 1, 2); review("Korean", 50, 7);
    await count();
    assert.deepEqual(await logged(), { "Japanese/ja": 333 });

    // Chosen later, a deck brings its past along, and takes its part out of the deck around it.
    await choose({ Japanese: "ja", "Japanese::Verbs": "ko", Korean: "ko" });
    await count();
    assert.deepEqual(await logged(), { "Japanese/ja": 300, "Japanese::Verbs/ko": 33, "Korean/ko": 7 });
    await choose({ Japanese: "ja", "Japanese::Verbs": "ja", Korean: "ko" });
    assert.deepEqual(await logged(), { "Japanese/ja": 300, "Japanese::Verbs/ja": 33, "Korean/ko": 7 });

    await renameDeck(me, c.id, { deck: "Japanese", name: " 日本語::  Core " });
    await count();
    assert.deepEqual(await logged(), { "日本語::Core/ja": 300, "日本語::Core::Verbs/ja": 33, "Korean/ko": 7 });
    await renameDeck(me, c.id, { deck: "日本語::Core", name: "Japanese" });
    await choose({ Japanese: "ja", Korean: "ko" });
    await count();
    assert.deepEqual(await logged(), { "Japanese/ja": 333, "Korean/ko": 7 });

    await createDeck(me, c.id, { name: "Zuke::Japanese", language: "ja" });
    await createDeck(me, c.id, { name: "Japanese::Songs", language: "ja" });
    assert.deepEqual(await counted(c), { Japanese: "ja", Korean: "ko", "Zuke::Japanese": "ja" }, "one inside a deck of the same language follows it");
    await removeDeck(me, c.id, { deck: "Japanese::Songs" });
    const list = await listDecks(me, c.id);
    assert.deepEqual(list.map((d) => [d.name, d.cards, d.due, d.language, d.follows, d.saved, d.needed]), [
      ["Default", 10, 3, null, null, false, false], ["Japanese", 20, 3, "ja", null, false, false], ["Japanese::Verbs", 10, 3, "ja", "Japanese", false, false], ["Korean", 10, 3, "ko", null, false, false], ["Zuke::Japanese", 10, 3, "ja", null, true, true],
    ]);
    await assert.rejects(createDeck(me, c.id, { name: "Korean" }), /already/);
    await assert.rejects(createDeck(me, c.id, { name: " :: " }), /name/);
    await assert.rejects(renameDeck(me, c.id, { deck: "Default", name: "Mine" }), /belongs/);
    await assert.rejects(renameDeck(me, c.id, { deck: "Japanese", name: "Japanese::More" }), /inside itself/);
    await assert.rejects(removeDeck(me, c.id, { deck: "Zuke::Japanese" }), /Saved words/);
    await assert.rejects(removeDeck({ id: "00000000-0000-0000-0000-000000000000", is_admin: true }, c.id, { deck: "Korean" }), /does not exist/);

    // The reviews go with the cards, and the time stays.
    await removeDeck(me, c.id, { deck: "Japanese::Verbs" });
    await removeDeck(me, c.id, { deck: "Korean" });
    review("Japanese", 0, 5);
    await count();
    assert.deepEqual(await logged(), { "Japanese/ja": 338, "Korean/ko": 7 });
    const [kept] = await query<{ config: { decks: object } }>("SELECT config FROM connections WHERE id = $1", [c.id]);
    assert.deepEqual(kept!.config.decks, { Japanese: "ja", "Zuke::Japanese": "ja" });
    await query("DELETE FROM entries WHERE connection_id = $1", [c.id]);
    await query("DELETE FROM connections WHERE id = $1", [c.id]);
  });

  it("puts each word in the deck picked for it, and finds words by deck", async () => {
    const a = await pretendAnki();
    const me = { id: userId, is_admin: true };
    const c = await connect("anki", { url: a.url, wordDeck: "zuke:automatic", decks: { Japanese: "ja", Korean: "ko" } });
    const save = (word: string, deck?: string, connection = c.id) => saveWord(userId, { language: "ja", word, meaning: "x", sentence: `${word}。`, ...(deck && { deck: { connection, deck } }) });
    const deckOf = (word: string) => [...a.notes.values()].find((n) => n.word === word)?.deck;
    const delivery = async (id: string) => (await query<{ deck: string | null; deck_name: string | null; error: string | null }>("SELECT deck, deck_name, error FROM word_deliveries WHERE word_id = $1 AND connection_id = $2", [id, c.id]))[0];
    const byDeck = async (deck: string) => (await listWords(userId, 500, { connection: c.id, deck })).map((w) => w.word).sort();
    const choices = async () => { const all = await wordDeckChoices(userId, "ja"); return { app: all.apps.find((x) => x.connection === c.id)!, last: all.last }; };

    // From before Zuke kept the deck of each card.
    const old = await save("古い");
    await query("INSERT INTO word_deliveries (word_id, connection_id, card) VALUES ($1, $2, '7')", [old, c.id]);
    const { app } = await choices();
    assert.deepEqual(app.decks.map((d) => d.name), ["Japanese", "Japanese::Verbs", "Zuke::Japanese"], "the decks that count as Japanese, and the one Zuke makes");
    assert.equal(app.usual, "Zuke::Japanese");

    await save("普通");
    await save("他", "Korean", "00000000-0000-0000-0000-000000000000");
    const picked = await save("動詞", "Japanese::Verbs");
    assert.deepEqual((await choices()).last, { connection: c.id, deck: "Japanese::Verbs" });
    await deliverWords(c);
    assert.deepEqual([deckOf("普通"), deckOf("他"), deckOf("動詞")], ["Zuke::Japanese", "Zuke::Japanese", "Japanese::Verbs"], "only a deck app of one's own can be picked");
    assert.deepEqual(await delivery(old), { deck: "Zuke::Japanese", deck_name: "Zuke::Japanese", error: null }, "filled in from where words go now");
    assert.deepEqual(await byDeck("Japanese::Verbs"), ["動詞"]);
    assert.deepEqual(await byDeck("Japanese"), ["動詞"], "a deck holds the decks inside it");
    const counts = Object.fromEntries((await listDecks(me, c.id)).map((d) => [d.name, d.words]));
    assert.deepEqual([counts.Japanese, counts["Japanese::Verbs"], counts.Korean], [1, 1, 0]);
    assert.ok(counts["Zuke::Japanese"]! >= 3);

    await renameDeck(me, c.id, { deck: "Japanese", name: "日本語" });
    assert.deepEqual(await byDeck("日本語::Verbs"), ["動詞"]);
    assert.deepEqual((await choices()).last, { connection: c.id, deck: "日本語::Verbs" }, "the pick follows the deck");

    // The cards go with a deleted deck. A word still on its way goes where saved words go instead.
    const waiting = await save("待つ", "日本語::Verbs");
    await removeDeck(me, c.id, { deck: "日本語::Verbs" });
    assert.equal((await delivery(picked))!.error, "Its deck was deleted.");
    assert.deepEqual(await byDeck("日本語"), []);
    await deliverWords(c);
    assert.equal((await delivery(waiting))!.deck, "Zuke::Japanese");
    await query("DELETE FROM saved_words WHERE user_id = $1 AND word = ANY($2::text[])", [userId, ["古い", "普通", "他", "動詞", "待つ"]]);
    await query("DELETE FROM connections WHERE id = $1", [c.id]);
  });

  it("looks after decks and cards on jpdb and Mochi", async () => {
    const calls: string[] = [];
    const restore = await standInFor((host, path, req, text) => {
      calls.push(`${host}${path} ${text}`);
      if (path === "/api/v1/list-user-decks") return { json: { decks: [[7, "Anime", 12, false], [8, "Never forget", 3, true]] } };
      if (path === "/api/v1/parse") return { json: { vocabulary: [[1, 2, "食べる", "たべる"]] } };
      if (path.startsWith("/api/decks/") && req.method === "GET") return { json: { docs: path.includes("bookmark") ? [] : [{ id: "abc", name: "Shows" }, { id: "old", name: "Old", "trashed?": "2026-01-01" }], bookmark: "b" } };
      if (path === "/api/cards/") return { json: { id: "card1" } };
      if (path === "/api/cards/card1") return { status: 404 };
      return { json: {} };
    });
    try {
      const me = { id: userId, is_admin: true };
      const jpdb = await connect("jpdb", { wordDeck: "7" }), mochi = await connect("mochi", { wordDeck: "abc" });
      assert.deepEqual((await listDecks(me, jpdb.id)).map((d) => [d.id, d.name, d.cards, d.builtIn, d.saved]), [["7", "Anime", 12, false, true], ["8", "Never forget", 3, true, false]]);
      assert.deepEqual((await listDecks(me, mochi.id)).map((d) => [d.id, d.name, d.cards, d.saved]), [["abc", "Shows", null, true]]);
      await renameDeck(me, jpdb.id, { deck: "7", name: "Shows" });
      const waiting = async () => Object.fromEntries((await listConnections(me.id)).map((c) => [c.type, c.waiting])), before = await waiting();
      const [haus] = await query<{ id: string }>("INSERT INTO saved_words (user_id, language, word) VALUES ($1, 'de', 'Haus') RETURNING id", [me.id]);
      // jpdb takes Japanese only.
      assert.deepEqual([(await waiting()).jpdb! - before.jpdb!, (await waiting()).mochi! - before.mochi!], [0, 1]);
      await query("DELETE FROM saved_words WHERE id = $1", [haus!.id]);
      await assert.rejects(removeDeck(me, jpdb.id, { deck: "8" }), /belongs/);
      await assert.rejects(removeDeck(me, mochi.id, { deck: "abc" }), /Saved words/);
      await query("UPDATE connections SET config = '{}' WHERE id = $1", [mochi.id]);
      await removeDeck(me, mochi.id, { deck: "abc" });
      assert.ok(calls.includes('jpdb.io/api/v1/deck/rename {"id":7,"name":"Shows"}'));
      assert.match(calls.at(-1)!, /^app\.mochi\.cards\/api\/decks\/abc \{"trashed\?":"\d{4}-/);

      const id = await saveWord(userId, { language: "ja", word: "食べる", reading: "たべる", meaning: "to eat", sentence: "もう食べる。" });
      await query("INSERT INTO word_deliveries (word_id, connection_id, card) SELECT id, $1, 'x' FROM saved_words WHERE id <> $2", [jpdb.id, id]);
      await query("INSERT INTO word_deliveries (word_id, connection_id, card) SELECT id, $1, 'x' FROM saved_words WHERE id <> $2", [mochi.id, id]);
      await deliverWords(jpdb);
      await deliverWords(mochi);
      assert.deepEqual(await query("SELECT deck, deck_name FROM word_deliveries WHERE word_id = $1 AND connection_id = $2", [id, jpdb.id]), [{ deck: "7", deck_name: "Anime" }]);
      await removeWord(userId, id);
      calls.length = 0;
      await deliverWords(jpdb);
      await deliverWords(mochi);
      assert.equal(calls[0], 'jpdb.io/api/v1/deck/remove-vocabulary {"id":7,"vocabulary":[[1,2]]}');
      assert.match(calls[1]!, /^app\.mochi\.cards\/api\/cards\/card1 \{"trashed\?"/);
      assert.equal((await query("SELECT 1 FROM card_removals")).length, 0, "a card that is gone already counts as removed");
      await query("DELETE FROM connections WHERE id = ANY($1::uuid[])", [[jpdb.id, mochi.id]]);
    } finally { restore(); }
  });

  it("sends words around a deck that was deleted on Mochi or jpdb", async () => {
    const calls: string[] = [];
    let decks: { id: string; name: string }[] = [{ id: "usual", name: "Usual" }];
    const restore = await standInFor((host, path, req, text) => {
      calls.push(`${path} ${text}`);
      if (path.startsWith("/api/decks/")) return { json: { docs: path.includes("bookmark") ? [] : decks } };
      if (path === "/api/cards/") return decks.some((d) => text.includes(`"deck-id":"${d.id}"`)) ? { json: { id: "card" } } : { status: 422 };
      if (path === "/api/v1/list-user-decks") return { json: { decks: [[7, "Anime", 12, false]] } };
      if (path === "/api/v1/deck/remove-vocabulary") return { status: 400, json: { error: "bad_deck" } };
      return { json: {} };
    });
    try {
      const c = await connect("mochi", { wordDeck: "usual" });
      const before = (await listWords(userId)).map((w) => w.id);
      await query("INSERT INTO word_deliveries (word_id, connection_id, card, deck) SELECT unnest($1::uuid[]), $2, 'x', 'usual'", [before, c.id]);
      const save = (word: string, deck: string) => saveWord(userId, { language: "ja", word, sentence: `${word}。`, deck: { connection: c.id, deck } });
      const went = async () => Object.fromEntries((await query<{ word: string; deck: string }>("SELECT w.word, d.deck FROM word_deliveries d JOIN saved_words w ON w.id = d.word_id WHERE d.connection_id = $1 AND w.id <> ALL($2::uuid[])", [c.id, before])).map((r) => [r.word, r.deck]));
      const ids = [await save("一番", "deleted"), await save("二番", "usual")];
      await deliverWords(c);
      assert.deepEqual(await went(), { 一番: "usual", 二番: "usual" }, "one picked for it goes where saved words go");
      // Where saved words go is gone. More words wait for it than are sent at once, and the one after them still goes.
      decks = [{ id: "other", name: "Other" }];
      for (let i = 0; i < 21; i++) ids.push(await save(`待つ${i}`, "deleted"));
      ids.push(await save("最後", "other"));
      await assert.rejects(deliverWords(c), /no longer there/);
      assert.deepEqual(await went(), { 一番: "usual", 二番: "usual", 最後: "other" });
      await query("UPDATE connections SET config = '{\"wordDeck\":\"other\"}' WHERE id = $1", [c.id]);
      await deliverWords({ ...c, config: { wordDeck: "other" } });
      assert.equal(Object.keys(await went()).length, 23, "and they go once another is chosen, some at a time");
      await query("DELETE FROM saved_words WHERE id = ANY($1::uuid[])", [ids]);
      // On jpdb the words went with the deck, so there is nothing left to remove. A deck that is there is tried again.
      const jpdb = await connect("jpdb", {});
      await query("INSERT INTO card_removals (connection_id, card, word) VALUES ($1, '5:1:2', '食べる')", [jpdb.id]);
      await deliverWords(jpdb);
      assert.equal((await query("SELECT 1 FROM card_removals")).length, 0);
      await query("INSERT INTO card_removals (connection_id, card, word) VALUES ($1, '7:1:2', '食べる')", [jpdb.id]);
      await assert.rejects(deliverWords(jpdb));
      await query("DELETE FROM connections WHERE id = ANY($1::uuid[])", [[c.id, jpdb.id]]);
    } finally { restore(); }
  });

  it("keeps words waiting while Anki is closed", async () => {
    const c = await connect("anki", { url: "http://127.0.0.1:9", wordDeck: "Deck" });
    await assert.rejects(deliverWords(c));
    assert.equal((await sent(c)).length, 0);
  });

  it("leaves the database alone while an app does not answer, and still sends every word once", async () => {
    const a = await pretendAnki();
    const c = await connect("anki", { url: a.url, wordDeck: "Japanese" });
    const others = (await listWords(userId)).map((w) => w.word);
    const wake = a.sleep();
    const ids: string[] = [], deliveries: Promise<unknown>[] = [];
    for (let i = 0; i < 20; i++) {
      ids.push(await saveWord(userId, { language: "ja", word: `待${i}`, sentence: `${i}。` }));
      deliveries.push(deliverWords(c));
    }
    // Among the words the first delivery is about to send.
    await removeWord(userId, ids[0]!);
    await Promise.all(deliveries.slice(1));
    assert.equal(pool().idleCount, pool().totalCount, "nothing holds on to a client");
    assert.equal(a.notes.size, 0);
    wake();
    await deliveries[0];
    assert.deepEqual(words(a), [...others, ...ids.map((_, i) => `待${i}`).slice(1)].sort());
    assert.equal((await query("SELECT 1 FROM card_removals")).length, 0);
    await query("DELETE FROM saved_words WHERE id = ANY($1::uuid[])", [ids]);
    await query("DELETE FROM connections WHERE id = $1", [c.id]);
  });

  it("lets a delivery take over from one that was cut off", async () => {
    const a = await pretendAnki();
    const c = await connect("anki", { url: a.url, wordDeck: "Japanese" });
    await query("UPDATE connections SET delivering = 'cut off', delivering_until = now() + interval '1 minute' WHERE id = $1", [c.id]);
    await deliverWords(c);
    assert.equal(a.notes.size, 0);
    await query("UPDATE connections SET delivering_until = now() - interval '1 second' WHERE id = $1", [c.id]);
    await deliverWords(c);
    assert.equal(a.notes.size, (await listWords(userId)).length);
    assert.deepEqual(await query("SELECT delivering, delivering_until, deliver_again FROM connections WHERE id = $1", [c.id]), [{ delivering: null, delivering_until: null, deliver_again: false }]);
    await query("DELETE FROM connections WHERE id = $1", [c.id]);
  });

  it("fills other people's note types by the names of their fields", () => {
    const word = { word: "犬", reading: "いぬ", meaning: "dog", sentence: "犬だ", matched: "犬", title: "T", url: null, image_url: null, id: "", language: "ja", created_at: new Date() };
    assert.deepEqual(fillFields(["Expression", "ExpressionReading", "MainDefinition", "Sentence", "PitchPosition"], word), { Expression: "犬", ExpressionReading: "いぬ", MainDefinition: "dog", Sentence: "<b>犬</b>だ" });
    assert.deepEqual(fillFields(["Front", "Back"], word), { Front: "犬", Back: "いぬ<br><br>dog<br><br><b>犬</b>だ" });
    assert.equal(fillFields(["Key Image", "Word"], word), null);
    // The sound goes in a field for it, and without one on the back, beside the picture when there is a field for that.
    assert.equal(fillFields(["Word", "Picture", "SentenceAudio", "WordAudio"], word, "[sound:a.mp3]")!.SentenceAudio, "[sound:a.mp3]");
    assert.deepEqual(fillFields(["Word", "Sentence", "Picture"], word, "[sound:a.mp3]"), { Word: "犬", Sentence: "<b>犬</b>だ", Picture: "[sound:a.mp3]" });
    assert.match(fillFields(["Front", "Back"], word, "[sound:a.mp3]")!.Back!, /\[sound:a\.mp3\]$/);
  });

  it("has a card without audio read aloud", () => {
    const say = (language: string, sentence: string, matched: string | null = null) => readAloud({ language, word: "音楽", matched, sentence });
    assert.equal(say("ja", "色っていいよな。 [笑い]\n<え>"), "[anki:tts lang=ja_JP]色っていいよな。 &lt;え&gt;[/anki:tts]");
    // Nothing but the description of a sound leaves the word itself.
    assert.equal(say("ja", "[音楽]", "音楽"), "[anki:tts lang=ja_JP]音楽[/anki:tts]");
    assert.equal(say("ja", "\uff3b音楽\uff3d"), "[anki:tts lang=ja_JP]音楽[/anki:tts]");
    assert.deepEqual(["pt", "no", "yue", "sv"].map((l) => /lang=(\w+)/.exec(say(l, "a"))![1]), ["pt_BR", "nb_NO", "zh_HK", "sv_SE"]);
    assert.equal(say("la", "a"), "");
    // The sound of a sentence takes the voice's place, but music does not say its own name.
    const plays = (sentence: string) => played({ language: "ja", word: "音楽", matched: "音楽", sentence }, "a.mp3");
    assert.equal(plays("いい音楽だ。 [笑い]"), "[sound:a.mp3]");
    assert.equal(plays("[音楽]"), "[anki:tts lang=ja_JP]音楽[/anki:tts][sound:a.mp3]");
    assert.equal(plays(""), "[sound:a.mp3]");
  });

  it("gives a card the audio of its sentence", async () => {
    const word = { id: "0b8f7c1e-1111-4222-8333-944444444444", word: "犬", reading: "いぬ", meaning: "dog", sentence: "犬だ", matched: "犬", title: "T", url: null, image_url: null, language: "ja", created_at: new Date() };
    const about = { making: async () => {}, readOtherwise: [], audio: async () => Buffer.from("an mp3") };
    const calls: [string, Record<string, never>][] = [];
    const url = await serve(async (req, res) => {
      const { action, params } = JSON.parse(await body(req));
      calls.push([action, params]);
      res.end(JSON.stringify({ error: null, result: { deckNames: ["D"], modelNames: ["Zuke"], modelFieldNames: ["Word", "Reading", "Meaning", "Sentence", "Source", "Picture"], addNote: 9 }[action as string] ?? null }));
    });
    await anki.send!(await connect("anki", { url, wordDeck: "D" }), word, "D", about);
    const file = `zuke-${word.id}.mp3`;
    assert.deepEqual(calls.find(([action]) => action === "storeMediaFile")![1], { filename: file, data: Buffer.from("an mp3").toString("base64") });
    assert.equal((calls.find(([action]) => action === "addNote")![1] as unknown as { note: { fields: Record<string, string> } }).note.fields.Picture, `[sound:${file}]`);

    const asked: [string, string][] = [];
    let status = 200;
    const restore = await standInFor((_, path, __, text) => { asked.push([path, text]); return path.includes("attachments") ? { status, json: {} } : { json: { id: "card1" } }; });
    try {
      const c = await connect("mochi", { wordDeck: "abc" });
      assert.equal(await mochiSource.send!(c, word, "abc", about), "card1");
      assert.match(JSON.parse(asked[0]![1]).content, /!\[\]\(@media\/0b8f7c1e11114222\.mp3\)$/);
      assert.equal(asked[1]![0], "/api/cards/card1/attachments/0b8f7c1e11114222.mp3");
      assert.match(asked[1]![1], /name="file"; filename="0b8f7c1e11114222\.mp3"\r\nContent-Type: audio\/mpeg\r\n\r\nan mp3\r\n--/);
      // The card is made by then, so it must not be made a second time over its sound.
      status = 500;
      assert.equal(await mochiSource.send!(c, word, "abc", about), "card1");
    } finally {
      restore();
    }
    await query("DELETE FROM connections WHERE type IN ('anki', 'mochi') AND config->>'wordDeck' IN ('D', 'abc')");
  });

  it("puts audio on a card that is there, or takes it off, and touches nothing else on it", () => {
    const word = { id: "0b8f7c1e-1111-4222-8333-944444444444", word: "犬", reading: "いぬ", meaning: "dog", sentence: "犬 & 猫だ", matched: "犬", title: "T", url: null, image_url: null, language: "ja", created_at: new Date() };
    const sound = `[sound:zuke-${word.id}.mp3]`, voice = readAloud(word), text = "<b>犬</b> &amp; 猫だ";
    const off = (fields: Record<string, string>, w = word) => swapAudio(fields, w, false, "Back"), on = (fields: Record<string, string>, w = word) => swapAudio(fields, w, true, "Back");
    assert.deepEqual(off({ Sentence: text, Back: `mine ${sound} too` }), { Back: `mine ${voice} too` });
    assert.deepEqual(on({ Sentence: text, Back: `mine ${voice} too` }), { Back: `mine ${sound} too` });
    // Anki's editor writes some letters another way once somebody opened the card there.
    assert.deepEqual(on({ Sentence: text, Back: `[anki:tts lang=ja_JP]犬&nbsp;&amp;&nbsp;猫だ[/anki:tts]` }), { Back: sound });
    assert.deepEqual([off({ Sentence: text, Back: "$& mine" }), on({ Sentence: text, Back: sound })], [null, null], "nothing to do");
    assert.equal(on({ Sentence: "another", Back: "[anki:tts lang=ja_JP]another[/anki:tts]" }), null, "a card that was made from another sentence");
    assert.equal(on({ Sentence: text, Back: "mine" }), null, "somebody took the voice off");
    // No device reads Latin, so there the sound comes and goes alone.
    const latin = { ...word, language: "la", word: "canis", matched: "canis", sentence: "canis est" };
    assert.deepEqual(on({ Sentence: "<b>canis</b> est", Back: "x" }, latin), { Back: `x${sound}` });
    assert.deepEqual(off({ Sentence: "<b>canis</b> est", Back: `x${sound}` }, latin), { Back: "x" });
    assert.equal(on({ Sentence: "alius", Back: "x" }, latin), null);
  });

  it("gives cards audio by deck and by word, and changes the cards that are there", async () => {
    const before = userId;
    userId = await auth.createAccount({ username: "Listener", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], invite: await auth.createInvite(before, null) });
    const decks: Record<string, number> = { Default: 1, "Zuke::Japanese": 2, "Zuke::Japanese::Verbs": 3, Korean: 4 };
    const notes = new Map<number, { deck: string; fields: Record<string, string> }>(), media = new Map<string, string>();
    let asked: string[] = [], next = 10;
    const url = await serve(async (req, res) => {
      const { action, params = {} } = JSON.parse(await body(req));
      asked.push(action);
      const say = (result: unknown) => res.end(JSON.stringify({ result, error: null }));
      const names = ["Word", "Reading", "Meaning", "Sentence", "Source", "Picture"];
      if (action === "deckNames") return say(Object.keys(decks));
      if (action === "deckNamesAndIds") return say(decks);
      if (action === "multi") return say(plainDecks(params.actions));
      if (action === "getDeckStats") return say(Object.fromEntries(Object.values(decks).map((id) => [id, { deck_id: id, total_in_deck: 1, new_count: 0, learn_count: 0, review_count: 0 }])));
      if (action === "modelNames") return say(["Zuke"]);
      if (action === "modelFieldNames") return say(names);
      if (action === "addNote") { notes.set(++next, { deck: params.note.deckName, fields: Object.fromEntries(names.map((n) => [n, params.note.fields[n] ?? ""])) }); return say(next); }
      if (action === "notesInfo") return say(params.notes.map((id: number) => (notes.has(id) ? { noteId: id, fields: Object.fromEntries(names.map((n, order) => [n, { value: notes.get(id)!.fields[n], order }])) } : {})));
      if (action === "updateNoteFields") { Object.assign(notes.get(params.note.id)!.fields, params.note.fields); return say(null); }
      if (action === "storeMediaFile") { media.set(params.filename, Buffer.from(params.data, "base64").toString()); return say(params.filename); }
      if (action === "deleteMediaFile") { media.delete(params.filename); return say(null); }
      if (action === "findNotes") return say([...notes].filter(([, n]) => Object.values(n.fields).some((f) => f.includes(params.query.replaceAll('"', "")))).map(([id]) => id));
      return say(null);
    });
    const me = { id: userId, is_admin: true };
    const c = await connect("anki", { url, wordDeck: "Zuke::Japanese", decks: { "Zuke::Japanese": "ja", Korean: "ko" } });
    const [plex] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, enabled) VALUES ($1, 'plex', 'Shows', '{}', false) RETURNING id", [userId]);
    // Its sound is there already, so that nothing has to be cut.
    const save = async (word: string, deck?: string, sound: string | null = "an mp3") => {
      const id = await saveWord(userId, { language: "ja", word, meaning: "x", sentence: `${word}だ。`, heard_at: { connection: plex!.id, item: "7", start: 1, end: 2 }, ...(deck && { deck: { connection: c.id, deck } }) });
      if (sound) await query("INSERT INTO word_audio (word_id, audio) VALUES ($1, $2)", [id, Buffer.from(sound)]);
      return id;
    };
    const picture = (word: string) => [...notes.values()].find((n) => n.fields.Word === word)?.fields.Picture;
    const voice = (word: string) => `[anki:tts lang=ja_JP]${word}だ。[/anki:tts]`, sound = (id: string) => `[sound:zuke-${id}.mp3]`;
    const shown = async (id: string) => (await listWords(userId)).find((w) => w.id === id)!.on_card;
    const known = async (word: string) => (await knownWords(userId, "ja")).find((k) => k.word === word)!.audio;
    const set = async () => Object.fromEntries((await listDecks(me, c.id)).map((d) => [d.name, d.audio]));
    const kept = () => query("SELECT deck, wanted FROM audio_decks WHERE connection_id = $1 ORDER BY deck", [c.id]);

    // On for the decks Zuke makes and off for others, until somebody says otherwise. A deck inside another follows it.
    assert.deepEqual(await set(), { Default: null, "Zuke::Japanese": true, "Zuke::Japanese::Verbs": true, Korean: false });
    const first = await save("一");
    assert.deepEqual([await wantsAudio(first), await shown(first)], [true, true]);
    await deliverWords(c);
    assert.deepEqual([picture("一"), await shown(first), await known("一")], [sound(first), true, true]);

    await setDeckAudio(me, c.id, { deck: "Zuke::Japanese", on: false });
    assert.deepEqual(await set(), { Default: null, "Zuke::Japanese": false, "Zuke::Japanese::Verbs": false, Korean: false });
    assert.equal(picture("一"), sound(first), "cards already made stay as they are");
    const second = await save("二", undefined, null), third = await save("三", "Zuke::Japanese::Verbs");
    assert.deepEqual([await wantsAudio(second), await wantsAudio(third)], [false, false]);
    assert.equal(await shown(second), false, "nothing was fetched for it, and it can still be chosen");
    await deliverWords(c);
    assert.deepEqual([picture("二"), picture("三"), media.size], [voice("二"), voice("三"), 1]);
    assert.deepEqual([await shown(second), await shown(third), await known("三")], [false, false, false]);

    // A deck inside goes its own way, and following again leaves nothing behind.
    await setDeckAudio(me, c.id, { deck: "Zuke::Japanese::Verbs", on: true });
    assert.deepEqual([(await set())["Zuke::Japanese"], (await set())["Zuke::Japanese::Verbs"]], [false, true]);
    assert.deepEqual((await wordDeckChoices(userId, "ja")).apps.find((a) => a.connection === c.id)!.decks, [{ id: "Zuke::Japanese", name: "Zuke::Japanese", audio: false }, { id: "Zuke::Japanese::Verbs", name: "Zuke::Japanese::Verbs", audio: true }]);
    const fourth = await save("四", "Zuke::Japanese::Verbs");
    await deliverWords(c);
    assert.equal(picture("四"), sound(fourth));
    await setDeckAudio(me, c.id, { deck: "Zuke::Japanese::Verbs", on: false });
    assert.deepEqual(await kept(), [{ deck: "2", wanted: false }]);
    await setDeckAudio(me, c.id, { deck: "Zuke::Japanese", on: true });
    assert.deepEqual(await kept(), []);

    await setDeckAudio(me, c.id, { deck: "Korean", on: true });
    assert.deepEqual([(await set()).Korean, await kept()], [true, [{ deck: "4", wanted: true }]]);
    await setDeckAudio(me, c.id, { deck: "Korean", on: false });
    assert.deepEqual([(await set()).Korean, await kept()], [false, []]);

    // One word, whatever its deck says, on a card that is there and on one still to be made.
    assert.equal(await chooseAudio(userId, first, false), true);
    assert.equal(await shown(first), false);
    await sendWordsNow(userId);
    assert.deepEqual([picture("一"), media.has(`zuke-${first}.mp3`)], [voice("一"), false]);
    await chooseAudio(userId, third, true);
    await sendWordsNow(userId);
    assert.deepEqual([picture("三"), media.get(`zuke-${third}.mp3`), await shown(third)], [sound(third), "an mp3", true]);
    asked = [];
    await sendWordsNow(userId);
    assert.ok(!asked.includes("notesInfo"), "done once");
    const fifth = await save("五");
    await chooseAudio(userId, fifth, false);
    assert.equal(await wantsAudio(fifth), false);
    await deliverWords(c);
    assert.equal(picture("五"), voice("五"));

    // Back and forth ends where it was left, and a card that is gone is no trouble.
    for (const on of [false, true, false, true]) { await chooseAudio(userId, first, on); await Promise.all([sendWordsNow(userId), sendWordsNow(userId)]); }
    assert.equal(picture("一"), sound(first));
    notes.clear();
    await chooseAudio(userId, first, false);
    await deliverWords(c);
    assert.deepEqual(await query("SELECT with_audio FROM word_deliveries WHERE word_id = $1", [first]), [{ with_audio: false }]);

    // Only one's own words and decks, and only apps that play audio.
    const other = await auth.createAccount({ username: "Elsewhere", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], invite: await auth.createInvite(before, null) });
    assert.equal(await chooseAudio(other, first, true), false);
    await assert.rejects(setDeckAudio({ id: other, is_admin: false }, c.id, { deck: "Zuke::Japanese", on: false }), /does not exist/);
    await assert.rejects(setDeckAudio(me, c.id, { deck: "Nowhere", on: false }), /no longer there/);
    const jpdb = await connect("jpdb", { wordDeck: "7" });
    await assert.rejects(setDeckAudio(me, jpdb.id, { deck: "7", on: false }), /takes no audio/);
    // Without an app that plays any there is nothing to choose.
    await query("DELETE FROM connections WHERE id = $1", [c.id]);
    assert.deepEqual([await shown(second), await known("二")], [null, null]);
    await query("DELETE FROM users WHERE id = $1", [userId]);
    userId = before;
  });

  it("puts audio on a Mochi card and takes it off again", async () => {
    const cards: Record<string, { content: string }> = {}, files = new Set<string>();
    const restore = await standInFor((_, path, req, text) => {
      const file = /attachments\/(.+)$/.exec(path)?.[1];
      if (file) { if (req.method === "DELETE") files.delete(file); else files.add(file); return { json: {} }; }
      if (path === "/api/cards/") { cards.card1 = JSON.parse(text); return { json: { id: "card1" } }; }
      if (path === "/api/cards/card1") { if (!cards.card1) return { status: 404 }; if (req.method === "POST") Object.assign(cards.card1, JSON.parse(text)); return { json: cards.card1 }; }
      return { json: { docs: [{ id: "abc", name: "Zuke" }] } };
    });
    try {
      const c = await connect("mochi", { wordDeck: "abc" });
      const id = await saveWord(userId, { language: "ja", word: "犬", reading: "いぬ", meaning: "dog", sentence: "犬だ" });
      await query("INSERT INTO word_audio (word_id, audio) VALUES ($1, 'an mp3')", [id]);
      await query("INSERT INTO word_deliveries (word_id, connection_id, card) SELECT id, $1, 'x' FROM saved_words WHERE id <> $2", [c.id, id]);
      await deliverWords(c);
      const line = `\n\n![](@media/${id.replaceAll("-", "").slice(0, 16)}.mp3)`, content = cards.card1!.content;
      assert.ok(content.endsWith(line));
      cards.card1!.content += "\n\nmine";
      await chooseAudio(userId, id, false);
      await deliverWords(c);
      assert.deepEqual([cards.card1!.content, files.size], [`${content.replace(line, "")}\n\nmine`, 0]);
      await chooseAudio(userId, id, true);
      await deliverWords(c);
      assert.deepEqual([cards.card1!.content, files.size], [`${content.replace(line, "")}\n\nmine${line}`, 1]);
      await setDeckAudio({ id: userId, is_admin: true }, c.id, { deck: "abc", on: false });
      assert.deepEqual((await listDecks({ id: userId, is_admin: true }, c.id)).map((d) => d.audio), [false]);
      delete cards.card1;
      await chooseAudio(userId, id, false);
      await deliverWords(c);
      await query("DELETE FROM saved_words WHERE id = $1", [id]);
      await query("DELETE FROM connections WHERE id = $1", [c.id]);
    } finally {
      restore();
    }
  });

  it("sends Japanese to jpdb, and says when it does not know a word", async () => {
    const seen: [string, unknown][] = [];
    const restore = await standInFor((host, path, req, text) => {
      assert.equal(host, "jpdb.io");
      assert.equal(req.headers.authorization, "Bearer key");
      const input = JSON.parse(text) as { text: string };
      seen.push([path, input]);
      // Asked once, to keep the name of the deck each card went into.
      if (path === "/api/v1/list-user-decks") return { json: { decks: [[7, "Anime", 0, false]] } };
      if (path === "/api/v1/parse") return { json: { tokens: [], vocabulary: input.text === "食べる" ? [[1358280, 1, "食べる", "たべる"]] : [] } };
      return { json: {} };
    });
    try {
      await saveWord(userId, { language: "ja", word: "ズケ", sentence: "" });
      const c = await connect("jpdb", { wordDeck: "7" });
      await deliverWords(c);
      assert.deepEqual(seen.filter(([p]) => p !== "/api/v1/parse" && p !== "/api/v1/list-user-decks"), [
        ["/api/v1/deck/add-vocabulary", { id: 7, vocabulary: [[1358280, 1]] }],
        ["/api/v1/set-card-sentence", { vid: 1358280, sid: 1, sentence: "りんごを食べたい <b>。" }],
      ]);
      assert.deepEqual(await sent(c), [{ word: "食べる", error: null }, { word: "ズケ", error: "jpdb does not have this word." }]);
    } finally { restore(); }
  });

  it("writes Mochi cards in Markdown", async () => {
    const cards: { content: string }[] = [];
    const restore = await standInFor((host, path, req, text) => {
      if (path.startsWith("/api/decks/")) return { json: { docs: path.includes("bookmark") ? [] : [{ id: "abc", name: "Shows" }], bookmark: "b" } };
      assert.equal(`${host}${path}`, "app.mochi.cards/api/cards/");
      assert.equal(req.headers.authorization, `Basic ${Buffer.from("key:").toString("base64")}`);
      cards.push(JSON.parse(text));
      return { json: { id: "1" } };
    });
    try {
      await deliverWords(await connect("mochi", { wordDeck: "abc" }));
      assert.equal(cards[0]!.content, "# 食べる\n\nりんごを**食べたい** \\<b\\>。\n\n---\n\nたべる\n\nto eat\n\n[Video](https://www.youtube.com/watch?v=abc)");
    } finally { restore(); }
  });

  // Field names and paging are as WaniKani documents them.
  it("counts WaniKani answers from the change in totals", async () => {
    let answered = 10;
    const statistic = (id: number, total: number) => ({ id, object: "review_statistic", data: { subject_id: id, subject_type: "kanji", meaning_correct: total, meaning_incorrect: 1, reading_correct: total, reading_incorrect: 0, hidden: false } });
    const asked: string[] = [];
    const restore = await standInFor((host, path, req) => {
      asked.push(path);
      if (req.headers.authorization !== "Bearer key") return { status: 401, json: { error: "Unauthorized. Nice try.", code: 401 } };
      if (path === "/v2/user") return { json: { object: "user", data: { username: "crab", level: 7 } } };
      if (path.includes("page_after_id")) return { json: { object: "collection", pages: { per_page: 500, next_url: null, previous_url: null }, data: [statistic(2, 5)] } };
      return { json: { object: "collection", pages: { per_page: 500, next_url: `https://${host}/v2/review_statistics?page_after_id=1`, previous_url: null }, data: [statistic(1, answered)] } };
    });
    try {
      const c = await connect("wanikani", { secondsPerAnswer: 6 });
      assert.match((await wanikani.test(c)).message, /crab, level 7/);
      const first = await wanikani.poll(c, context);
      assert.deepEqual(first.entries, [], "years of old reviews are not logged as today's");
      answered = 13;
      const second = await wanikani.poll({ ...c, state: first.state! }, context);
      assert.deepEqual([second.entries![0]!.entry.units, second.entries![0]!.entry.seconds], [6, 36]);
      assert.ok(asked.at(-2)!.includes("updated_after="));
      await assert.rejects(wanikani.test({ ...c, secret: "wrong" }), /refused the token/);
    } finally { restore(); }
  });

  it("counts Spotify podcasts, and songs only when asked", async () => {
    let playing: unknown = null;
    let refreshes = 0;
    const restore = await standInFor((host, path, req, text) => {
      if (host === "accounts.spotify.com") {
        const form = new URLSearchParams(text);
        assert.equal(req.headers.authorization, `Basic ${Buffer.from("id:shh").toString("base64")}`);
        if (form.get("grant_type") === "authorization_code") return { json: { access_token: "a1", expires_in: 3600, refresh_token: "r1" } };
        if (form.get("refresh_token") === "expired") return { status: 400, json: { error: "invalid_grant" } };
        refreshes++;
        return { json: { access_token: "a2", expires_in: 3600, refresh_token: "r2" } };
      }
      if (path === "/v1/me") return { json: { id: "u", display_name: "J" } };
      return playing ? { json: playing } : { status: 204 };
    });
    try {
      const signedIn = await finishSpotify("id", "shh", "code", "https://zuke.example/api/spotify/callback");
      assert.equal(signedIn.account, "J");
      const c = await connect("spotify", { clientId: "id" }, signedIn.secret);
      const idle = await spotify.poll(c, context);
      assert.deepEqual(idle.playing, []);
      assert.equal(JSON.parse(idle.secret!).refreshToken, "r2", "a replaced credential is handed back to be stored");
      playing = { is_playing: true, item: { type: "episode", id: "e", name: "#900", languages: ["ja-JP"], show: { id: "s", name: "Nihongo con Teppei" }, external_urls: { spotify: "https://open.spotify.com/episode/e" } } };
      const podcast = (await spotify.poll(c, context)).playing![0]!;
      assert.deepEqual([podcast.item.library, podcast.item.series, podcast.item.tracks[0]!.language, podcast.item.category], ["Spotify (Podcasts)", "Nihongo con Teppei", "ja-JP", "listening"]);
      const song = (name: string, artist: string, isrc?: string) => ({ is_playing: true, item: { type: "track", id: "t", name, artists: [{ id: "a", name: artist }], album: { name: "Album" }, external_ids: { isrc }, external_urls: { spotify: "https://open.spotify.com/track/t" } } });
      playing = song("アイドル", "YOASOBI");
      assert.equal((await spotify.poll(c, context)).playing!.length, 0);
      const counting = { ...c, config: { ...c.config, songs: "count" } };
      const songs = (await spotify.poll(counting, context)).playing![0]!;
      assert.deepEqual([songs.key, songs.item.library, songs.item.title, songs.item.series, songs.item.url, songs.item.mediaRef], ["track/t", "Spotify (Music)", "アイドル", "YOASOBI", "https://open.spotify.com/track/t", { spotify: "t" }]);
      playing = song("Idol", "Somebody");
      assert.equal((await spotify.poll(counting, context)).playing!.length, 0);
      playing = song("Lemon", "Kenshi Yonezu", "JPU901800001");
      const guess = (await spotify.poll(counting, context)).playing![0]!;
      assert.deepEqual([guess.key, guess.item.series, guess.item.originalLanguage, guess.item.tracks[0]!.language, guess.item.reviewReason], ["track/t", "Kenshi Yonezu", "ja", null, "Guessed from the label, which is in Japan."]);
      assert.equal(refreshes, 1, "one sign in lasts for many looks");
      await spotify.poll({ ...counting, secret: JSON.stringify({ clientSecret: "shh", refreshToken: "r2" }) }, context);
      assert.equal(refreshes, 1, "nor does the refresh token Spotify hands back in its place");
      await spotify.poll({ ...counting, secret: JSON.stringify({ clientSecret: "shh", refreshToken: "signed-in-again" }) }, context);
      assert.equal(refreshes, 2, "signing in again may grant more, so it starts afresh");
      await assert.rejects(spotify.poll({ ...c, id: "other", secret: JSON.stringify({ clientSecret: "shh", refreshToken: "expired" }) }, context), /new sign-in/);
    } finally { restore(); }
  });

  it("looks words up in other languages", async () => {
    await query("INSERT INTO wiktionary_words (language, id, key, word, reading, data) VALUES ('es', 1, 'hablar', 'hablar', NULL, $1), ('zh', 1, '學生', '學生', 'xuéshēng', $1), ('es', 2, 'a lo largo de', 'a lo largo de', NULL, $1)", [JSON.stringify([{ pos: ["v"], notes: [], glosses: ["meaning"] }])]);
    await query("INSERT INTO wiktionary_forms (language, key, word, word_key, note) VALUES ('es', 'hablaba', 'hablar', 'hablar', 'imperfect'), ('zh', '学生', '學生', '學生', 'Simplified-Chinese')");
    const [verb] = await lookup("Hablaba con él", "es");
    assert.deepEqual([verb!.word, verb!.matched, verb!.steps], ["hablar", "Hablaba", ["imperfect"]]);
    assert.equal((await lookup("a lo largo de la calle", "es"))[0]!.matched, "a lo largo de");
    const [student] = await lookup("学生们都来了", "zh");
    assert.deepEqual([student!.word, student!.reading], ["学生", "學生 xuéshēng"]);
    assert.deepEqual(await lookup("!!", "es"), []);
  });

  it("survives a dictionary download that drops halfway, and holds no transaction open for it", async () => {
    const word = (id: number) => JSON.stringify({ id: String(id), kanji: [], kana: [{ text: `かな${id}`, common: true, tags: [], appliesToKanji: ["*"] }], sense: [{ partOfSpeech: ["n"], misc: [], info: [], dialect: [], appliesToKanji: ["*"], appliesToKana: ["*"], gloss: [{ type: null, text: "x" }] }] });
    const file = gzipSync(`{"words":[\n${[1, 2, 3].map(word).join(",\n")}\n]}`);
    let how: "cut" | "short" | "whole" = "cut";
    let open = -1;
    const url = await serve(async (_, res) => {
      if (how !== "cut") return void res.end(how === "short" ? file.subarray(0, -20) : file);
      res.setHeader("Content-Length", file.length);
      res.write(file.subarray(0, 20));
      await new Promise((r) => setTimeout(r, 100));
      open = (await query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%'")).length;
      res.destroy();
    });
    const real = globalThis.fetch;
    globalThis.fetch = (async (to: string, options?: RequestInit) => (String(to).startsWith(url) ? real(to, options) : Response.json({ tag_name: "1", assets: [{ name: "jmdict-eng-1.json.tgz", browser_download_url: url }] }))) as typeof fetch;
    await query("INSERT INTO dictionary_entries (id, common, data) VALUES (9, true, '{}')");
    try {
      await assert.rejects(loadDictionary("ja", () => {}));
      assert.equal(open, 0);
      how = "short";
      await assert.rejects(loadDictionary("ja", () => {}), /unexpected end of file/);
      how = "whole";
      await assert.rejects(loadDictionary("ja", () => {}), /only 3 words/, "the first and the last line are read too");
      assert.deepEqual(await query("SELECT id FROM dictionary_entries"), [{ id: 9 }], "what was there before is kept");
    } finally {
      globalThis.fetch = real;
      await query("DELETE FROM dictionary_entries WHERE id = 9");
    }
  });

  it("does not join a particle to the start of the next word", async () => {
    const entry = (kanji: string[], kana: string[], pos: string, notes: string[] = []) => JSON.stringify({ kanji, kana, senses: [{ pos: [pos], notes, glosses: ["x"] }] });
    await query("INSERT INTO dictionary_entries (id, common, data) VALUES (100, true, $1), (101, true, $2), (102, false, $3), (103, true, $4), (104, false, $5), (105, false, $6)", [
      entry(["派手"], ["はで"], "adj-na", ["uk"]), entry([], ["は"], "prt"), entry([], ["ハデス"], "n"), entry(["出"], ["で"], "n", ["uk"]), entry([], ["で"], "prt"), entry([], ["でず"], "n"),
    ]);
    await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ('派手', 100), ('はで', 100), ('は', 101), ('ハデス', 102), ('はです', 102), ('出', 103), ('で', 103), ('で', 104), ('でず', 105)");
    // 今日|は|です|ね: はで runs into the middle of です, and Hades is only katakana, so neither is offered.
    assert.deepEqual((await lookup("はですね", "ja")).map((r) => r.word), ["は"]);
    assert.equal((await lookup("ハデスは", "ja"))[0]!.word, "ハデス");
    // A longer match that ends where a word does is kept.
    assert.equal((await lookup("はでな", "ja"))[0]!.word, "派手");
    // The particle, not the more common 出 read the same.
    assert.equal((await lookup("でずっと", "ja"))[0]!.word, "で");
  });

  it("puts a grammar word before a rare one spelled the same", async () => {
    const entry = (kanji: string[], kana: string[], pos: string, notes: string[] = []) => JSON.stringify({ kanji, kana, senses: [{ pos: [pos], notes, glosses: ["x"] }] });
    await query("INSERT INTO dictionary_entries (id, common, data) VALUES (110, false, $1), (111, false, $2), (112, false, $3), (113, false, $4), (114, false, $5), (115, false, $6), (116, false, $7)", [
      entry(["鱒"], ["ます"], "n", ["uk"]), entry([], ["ます"], "aux-v"), entry(["箇"], ["つ"], "ctr", ["uk"]), entry([], ["つ"], "prt", ["arch"]), entry([], ["っつ"], "prt", ["col"]), entry([], ["バイ"], "int"), entry([], ["ばい"], "prt"),
    ]);
    await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ('鱒', 110), ('ます', 110), ('ます', 111), ('箇', 112), ('つ', 112), ('つ', 113), ('つ', 114), ('っつ', 114), ('バイ', 115), ('ばい', 115), ('ばい', 116)");
    // The ます of 思います, not trout.
    assert.equal((await lookup("ます", "ja"))[0]!.word, "ます");
    // Not an archaic particle, nor one only filed under the same letters.
    assert.equal((await lookup("つは", "ja"))[0]!.word, "箇");
    // Katakana is the word in katakana, not a particle in hiragana.
    assert.equal((await lookup("バイ", "ja"))[0]!.word, "バイ");
  });

  it("finds the phrase from any of its words, and says what each of them means", async () => {
    // The meaning of a particle is told by its number in JMdict, so の has the real one.
    const words: [number, string[], string[], string[], string, string[]?][] = [
      [900, [], ["どうしたの"], ["exp"], "what's wrong?"], [901, ["如何"], ["どう"], ["adv"], "how", ["uk"]], [902, ["為る"], ["する"], ["vs-i"], "to do", ["uk"]], [1469800, [], ["の"], ["prt"], "indicates question"],
      [904, ["床に就く", "床につく"], ["とこにつく"], ["exp", "v5k"], "to go to bed"], [905, ["床"], ["とこ", "ゆか"], ["n"], "bed"], [906, ["就く"], ["つく"], ["v5k"], "to take (a seat)"], [907, ["吐く"], ["つく"], ["v5k"], "to breathe out", ["uk"]], [908, [], ["に"], ["prt"], "at, in"],
      [909, ["如何"], ["いかが"], ["adv"], "how", ["uk"]], [910, ["烏賊"], ["いか"], ["n"], "squid", ["uk"]], [911, [], ["が"], ["prt"], "indicates the subject"],
      [912, [], ["には"], ["prt"], "for"], [913, [], ["は"], ["prt"], "indicates the topic"], [914, ["日本"], ["にほん"], ["n"], "Japan"],
      [915, ["誰"], ["だれ"], ["pn"], "who", ["uk"]], [916, ["垂れ"], ["たれ", "だれ"], ["n"], "sauce", ["uk"]],
    ];
    await query("INSERT INTO dictionary_entries (id, common, data) SELECT * FROM unnest($1::int[], $2::boolean[], $3::jsonb[])", [words.map((w) => w[0]), words.map(() => true), words.map(([, kanji, kana, pos, gloss, notes]) => JSON.stringify({ kanji, kana, senses: [{ pos, notes: notes ?? [], glosses: [gloss] }] }))]);
    const terms = words.flatMap(([id, kanji, kana]) => [...kanji, ...kana].map((t) => [t, id] as const));
    await query("INSERT INTO dictionary_terms (term, entry_id) SELECT * FROM unnest($1::text[], $2::int[])", [terms.map((t) => t[0]), terms.map((t) => t[1])]);
    try {
      const tap = async (line: string, at: number) => (await lookupAt(line.slice(at), line.slice(0, at), "ja")).results;
      const said = (r: Awaited<ReturnType<typeof tap>>) => r[0]?.parts?.map((p) => `${p.tapped ? "*" : ""}${p.text}: ${p.word}, ${p.gloss}`);
      for (const [at, word] of [[2, "如何"], [4, "為る"], [6, "の"]] as const) {
        const found = await tap("え、どうしたの？", at);
        assert.deepEqual([found[0]!.word, found[0]!.back ?? 0, found[1]!.word, found[1]!.back ?? 0], ["どうしたの", at - 2, word, 0]);
      }
      assert.deepEqual(said(await tap("え、どうしたの？", 4)), ["どう: どう, how", "*した: する, to do", "の: の, indicates question"]);
      // The つく the phrase is spelled with, not the one usually written in kana.
      assert.deepEqual(said(await tap("床についた", 2)), ["床: 床, bed", "に: に, particle", "*ついた: つく, to take (a seat)"]);
      // No squid in "how".
      assert.equal(said(await tap("いかがですか", 0)), undefined);
      // Small words that only meet keep their own meanings.
      assert.equal((await tap("日本には", 3))[0]!.word, "は");
      assert.equal((await tap("だれですか", 0))[0]!.word, "誰");
    } finally {
      await query("DELETE FROM dictionary_terms WHERE entry_id = ANY($1::int[])", [words.map((w) => w[0])]);
      await query("DELETE FROM dictionary_entries WHERE id = ANY($1::int[])", [words.map((w) => w[0])]);
    }
  });

  it("reads unpunctuated speech the way kuromoji does", async () => {
    const entry = (kanji: string[], kana: string[], pos: string[], notes: string[] = []) => JSON.stringify({ kanji, kana, senses: [{ pos, notes, glosses: ["x"] }] });
    const words: [number, string[], string[], string[], string[]?, boolean?][] = [
      [120, ["猫"], ["ねこ"], ["n"]], [121, [], ["ね", "ねえ"], ["prt"]], [122, ["根"], ["ね"], ["n"]], [123, ["運送"], ["うんそう"], ["n", "vs"]], [124, [], ["うん"], ["int"]],
      [125, ["使う"], ["つかう"], ["v5u", "vt"]], [131, [], ["マイ"], ["adj-no"]], [126, ["分"], ["ぶん"], ["n"]], [127, ["分"], ["ふん"], ["ctr"]], [128, ["準備"], ["じゅんび"], ["n", "vs"]], [129, ["海豚"], ["いるか"], ["n"], ["uk"]], [130, ["居る"], ["いる"], ["v1", "vi"], ["uk"]],
      [132, ["要る"], ["いる"], ["v5r", "vi"], ["uk"]], [133, ["寝る"], ["ねる"], ["v1", "vi"]], [134, ["辛い"], ["からい"], ["adj-i"]], [135, ["辛い"], ["つらい"], ["adj-i"]], [136, ["行く"], ["いく"], ["v5k-s", "vi"]], [137, ["行う"], ["おこなう"], ["v5u", "vt"]],
      [138, ["風"], ["かぜ"], ["n"]], [139, ["風"], ["ふう"], ["n", "suf"]], [140, ["二人", "２人"], ["ふたり"], ["n"]], [141, ["人"], ["にん"], ["ctr"]], [142, ["其れ"], ["それ"], ["pn"], ["uk"]], [143, [], ["それを"], ["conj"], [], false],
      [144, [], ["を"], ["prt"]], [145, ["捏ねる"], ["こねる"], ["v1", "vt"], ["uk"]],
    ];
    await query("INSERT INTO dictionary_entries (id, common, data) SELECT * FROM unnest($1::int[], $2::boolean[], $3::jsonb[])", [words.map((w) => w[0]), words.map((w) => w[5] ?? true), words.map(([, kanji, kana, pos, notes]) => entry(kanji, kana, pos, notes))]);
    const terms = words.flatMap(([id, kanji, kana]) => [...kanji, ...kana].map((t) => [t, id] as const));
    await query("INSERT INTO dictionary_terms (term, entry_id) SELECT * FROM unnest($1::text[], $2::int[])", [terms.map((t) => t[0]), terms.map((t) => t[1])]);
    const first = async (text: string, before = "") => { const { results } = await lookupAt(text, before, "ja"); return [results[0]?.word, results[0]?.matched, results[0]?.back ?? 0]; };
    // ね, then これ: not a cat. うん, then そう: not shipping. いる, then か: not a dolphin.
    assert.deepEqual(await first("ねこれは"), ["ね", "ね", 0]);
    assert.deepEqual(await first("うんそうそう"), ["うん", "うん", 0]);
    assert.deepEqual(await first("いるかな", "ここに"), ["居る", "いる", 0]);
    // ねえ is ね drawn out, not a root.
    assert.equal((await first("ねえあとは", "から"))[0], "ね");
    // A tap on the わ of 使わない looks up the word it is part of, and says how it was changed.
    assert.deepEqual(await first("わないで", "言葉は多分使"), ["使う", "使わないで", 1]);
    assert.deepEqual((await lookupAt("わないで", "言葉は多分使", "ja")).results[0]!.steps, ["negative", "without doing"]);
    // Even when the caption broke the line in the middle of it.
    assert.deepEqual(await first("てね", "お茶をたくさん準備し"), ["準備", "準備して", 3]);
    // The 分 of 15分 is minutes.
    assert.equal((await lookupAt("分から", "15", "ja")).results[0]!.reading, "ふん");
    // A piece of a name is no answer: the マイ of マイケル is not "my".
    assert.deepEqual(await lookup("マイケルジャクソンみたいな", "ja"), []);
    // Without a word to snap back to, the tap stands.
    assert.deepEqual(await first("使う"), ["使う", "使う", 0]);
    // A word cut by a caption line break is still found, and the line break said where it fell.
    assert.deepEqual(await first("わないで", "言葉は多分使\n"), ["使う", "使わないで", 1]);
    // But two lines are not read as one where a word ends at the break: not the 捏ねる of とこ|ね.
    assert.deepEqual(await first("ね\nだからあなたは", "あなたは誰だっていうとこ"), ["ね", "ね", 0]);
    // A short word in kana that is written in kanji is something else: the ね of 仕事もね, not 寝る.
    assert.deepEqual(await first("ねさせていただいた", "仕事も"), ["ね", "ね", 0]);
    // 居る, not 要る, by how it conjugates. 辛かった read つらかった, as kuromoji hears it. 行った is 行く.
    assert.equal((await first("いるんですよ", "人が"))[0], "居る");
    assert.equal((await lookupAt("辛かったな", "", "ja")).results[0]!.reading, "つらい");
    assert.equal((await first("行ったの", "どこ"))[0], "行く");
    // 風 after こんな or という is a way of doing something.
    assert.equal((await lookupAt("風に", "どんな", "ja")).results[0]!.reading, "ふう");
    // A counter goes with its number: 2人 is ふたり.
    assert.deepEqual(await first("人で", "2"), ["二人", "2人", 1]);
    // A rare phrase across words is those words: それ and を, not "even so".
    assert.deepEqual(await first("それを"), ["其れ", "それ", 0]);
  });

  it("reads set phrases, endings and grunts as they were meant", async () => {
    const sense = (pos: string[], glosses: string[], notes: string[] = []) => ({ pos, notes, glosses });
    const words: [number, string[], string[], ReturnType<typeof sense>[]][] = [
      [200, ["良い"], ["よい", "えい"], [sense(["adj-i"], ["good"]), sense(["suf", "adj-i"], ["easy to"])]], [201, ["良かったら"], ["よかったら"], [sense(["exp"], ["if you like"])]],
      [202, [], ["よし"], [sense(["int"], ["alright"])]], [203, [], ["えい"], [sense(["int"], ["hyah!"])]],
      [204, [], ["そう"], [sense(["aux", "adj-na"], ["appearing that"])]], [205, ["然う"], ["そう"], [sense(["adv"], ["in that way"], ["uk"]), sense(["int"], ["really?"])]],
      [206, ["楽しい"], ["たのしい"], [sense(["adj-i"], ["fun"])]], [207, ["音楽"], ["おんがく"], [sense(["n"], ["music"])]],
      [208, [], ["ん"], [sense(["int"], ["yes"]), sense(["int"], ["huh?"]), sense(["prt"], ["'s"])]], [209, ["脛"], ["すね"], [sense(["n"], ["shin"])]],
      [210, ["お願い"], ["おねがい"], [sense(["n", "vs"], ["request"])]], [211, ["お願いします"], ["おねがいします"], [sense(["exp"], ["please"])]],
      [212, ["出来る"], ["できる"], [sense(["v1", "vi"], ["to be able to"], ["uk"])]], [213, ["出来た"], ["できた"], [sense(["exp", "adj-f"], ["of fine character"])]],
      [214, ["学ぶ"], ["まなぶ"], [sense(["v5b", "vt"], ["to study"])]], [215, ["如何"], ["どう"], [sense(["adv"], ["how"], ["uk"])]], [216, ["如何か"], ["どうか"], [sense(["adv"], ["please"], ["uk"])]],
    ];
    await query("INSERT INTO dictionary_entries (id, common, data) SELECT * FROM unnest($1::int[], $2::boolean[], $3::jsonb[])", [words.map((w) => w[0]), words.map(() => true), words.map(([, kanji, kana, senses]) => JSON.stringify({ kanji, kana, senses }))]);
    const terms = words.flatMap(([id, kanji, kana]) => [...kanji, ...kana].map((t) => [t, id] as const));
    await query("INSERT INTO dictionary_terms (term, entry_id) SELECT * FROM unnest($1::text[], $2::int[])", [terms.map((t) => t[0]), terms.map((t) => t[1])]);
    const best = async (text: string, before = "") => {
      const found = (await lookupAt(text, before, "ja")).results[0];
      return found && [found.word, found.matched, found.steps.join(), found.senses[0]!.glosses[0]];
    };
    // A set phrase before the word it is a form of, but not a plain past: ゴムでできた is made of rubber.
    assert.deepEqual(await best("よかったらどうぞ"), ["良かったら", "よかったら", "", "if you like"]);
    assert.deepEqual(await best("お願いします"), ["お願いします", "お願いします", "", "please"]);
    assert.deepEqual(await best("できた", "ゴムで"), ["出来る", "できた", "past", "to be able to"]);
    // The よし of よし、決まり and the えい of a swing are cheers, not old forms of 良い.
    assert.deepEqual(await best("よし、決まり"), ["よし", "よし", "", "alright"]);
    assert.deepEqual(await best("えい！", "私も"), ["えい", "えい", "", "hyah!"]);
    // The そう of 楽しそう is part of the word. After a noun it is "so", as in captions without commas.
    assert.deepEqual(await best("そうだね", "楽し"), ["楽しい", "楽しそう", "looks", "fun"]);
    assert.deepEqual(await best("そう皆さん", "音楽"), ["然う", "そう", "", "in that way"]);
    // ん？ asks, and the んですね of やったんですね is not 脛, a shin.
    assert.deepEqual(await best("ん？ なに"), ["ん", "ん", "", "huh?"]);
    assert.equal((await best("ねそうで", "やったんです"))?.[0], "ね");
    // The past だ of 学んだ belongs to its verb. The か of どうかな wonders, not "please".
    assert.deepEqual(await best("学んだ"), ["学ぶ", "学んだ", "past", "to study"]);
    assert.deepEqual(await best("どうかな"), ["如何", "どう", "", "how"]);
  });

  it("knows quick and rough speech, and verbs in kana, for the words they are", async () => {
    const sense = (pos: string[], gloss: string, notes: string[] = []) => ({ pos, notes, glosses: [gloss] });
    const words: [number, boolean, string[], string[], ReturnType<typeof sense>[]][] = [
      [300, true, ["凄い"], ["すごい"], [sense(["adj-i"], "amazing", ["uk"])]], [301, true, ["行く"], ["いく"], [sense(["v5k-s", "vi"], "to go")]], [302, true, ["見る"], ["みる"], [sense(["v1", "vt"], "to see")]],
      [303, false, ["海松"], ["みる"], [sense(["n"], "sea staghorn", ["uk"])]], [304, true, ["受ける"], ["うける"], [sense(["v1", "vt"], "to receive")]], [305, true, ["受け取る"], ["うけとる"], [sense(["v5r", "vt"], "to accept")]],
      [306, true, ["吸う"], ["すう"], [sense(["v5u", "vt"], "to breathe in")]], [307, false, ["済みません"], ["すいません"], [sense(["int"], "excuse me", ["uk"])]], [308, true, ["聞く"], ["きく"], [sense(["v5k", "vt"], "to hear")]],
    ];
    await query("INSERT INTO dictionary_entries (id, common, data) SELECT * FROM unnest($1::int[], $2::boolean[], $3::jsonb[])", [words.map((w) => w[0]), words.map((w) => w[1]), words.map(([, , kanji, kana, senses]) => JSON.stringify({ kanji, kana, senses }))]);
    const terms = words.flatMap(([id, , kanji, kana]) => [...kanji, ...kana].map((t) => [t, id] as const));
    await query("INSERT INTO dictionary_terms (term, entry_id) SELECT * FROM unnest($1::text[], $2::int[])", [terms.map((t) => t[0]), terms.map((t) => t[1])]);
    const best = async (text: string, before = "") => {
      const found = (await lookupAt(text, before, "ja")).results[0];
      return found && [found.word, found.matched, found.conjugation?.steps.map((s) => s.form).join(" ")];
    };
    assert.deepEqual(await best("すげえ！"), ["凄い", "すげえ", "rough"]);
    assert.deepEqual(await best("行こっか。", "そろそろ"), ["行く", "行こっか", "shall-we"]);
    // Not 海松, seaweed, which is also みる and usually in kana.
    assert.deepEqual(await best("みた。", "映画を"), ["見る", "みた", "past"]);
    // Not 受ける as うけておった.
    assert.deepEqual(await best("うけとった。", "電報を"), ["受け取る", "うけとった", "past"]);
    assert.deepEqual(await best("すいませんでした", "お邪魔して"), ["済みません", "すいません", undefined]);
    // The でした after ません is an ending, not a word of its own.
    assert.deepEqual(await best("行きませんでした", "学校に"), ["行く", "行きませんでした", "polite negative past"]);
    // Everybody, not "don't try to hear".
    assert.deepEqual(await best("聞いてみんな喜んだ", "知らせを"), ["聞く", "聞いて", "te"]);
  });

  it("picks the word that fits the rest of the sentence", async () => {
    const sense = (pos: string[], gloss: string, notes: string[] = []) => ({ pos, notes, glosses: [gloss] });
    // With the numbers JMdict gives them, which the corrections are kept by.
    const words: [number, boolean, string[], string[], ReturnType<typeof sense>[]][] = [
      [1310640, true, ["止む"], ["やむ"], [sense(["v5m", "vi"], "to cease")]], [1490210, true, ["病む"], ["やむ"], [sense(["v5m", "vi", "vt"], "to fall ill")]],
      [1012170, false, ["迄に"], ["までに"], [sense(["adv"], "by", ["uk"])]], [1525680, true, ["迄"], ["まで"], [sense(["prt"], "until (a time)", ["uk"])]],
      [1305510, true, ["仕様がない"], ["しょうがない", "しようがない"], [sense(["exp", "adj-i"], "there's no (other) way", ["uk"])]], [1379620, true, ["生姜"], ["しょうが"], [sense(["n"], "ginger", ["uk"])]],
      [2020140, true, ["行ってきます"], ["いってきます"], [sense(["exp"], "I'm off")]], [1587040, true, ["言う"], ["いう", "ゆう"], [sense(["v5u", "vt"], "to say")]],
      [1576260, true, ["一日"], ["いちにち", "いちじつ"], [sense(["n", "adv"], "one day")]], [2225040, true, ["１日", "一日"], ["ついたち"], [sense(["n"], "first day of the month")]],
      [1582710, true, ["日本"], ["にっぽん", "にほん"], [sense(["n"], "Japan")]], [1302680, true, ["山"], ["やま"], [sense(["n", "ctr"], "mountain")]], [2085690, false, ["山"], ["さん", "ざん"], [sense(["suf"], "Mt.")]],
      [1589590, true, ["終わり"], ["おわり"], [sense(["n", "n-suf"], "end")]], [1589600, true, ["終わる"], ["おわる"], [sense(["v5r", "vi"], "to end")]],
      [2733410, false, [], ["だよね"], [sense(["exp"], "it is, isn't it?")]], [2089020, true, [], ["だ"], [sense(["aux-v", "cop"], "be")]],
      [2122590, false, ["って言うか"], ["っていうか"], [sense(["exp", "conj"], "or rather (say)", ["uk"])]], [2757880, false, ["って言う"], ["っていう"], [sense(["conj"], "meaning", ["uk"])]],
      [1375610, true, ["成る"], ["なる"], [sense(["v5r", "vi"], "to become", ["uk"])]], [1212670, true, ["慣れる"], ["なれる"], [sense(["v1", "vi"], "to get used to")]],
      [1432680, true, ["痛い"], ["いたい"], [sense(["adj-i"], "painful")]], [1577980, true, ["居る"], ["いる"], [sense(["v1", "vi"], "to be", ["uk"])]],
      [2820690, true, [], ["いい"], [sense(["adj-i"], "good")]], [2028980, true, [], ["ね"], [sense(["prt"], "right?")]], [1008530, true, [], ["とか"], [sense(["prt"], "among other things")]],
      [2244400, false, ["何なら"], ["なんなら"], [sense(["adv"], "if you like")]], [2119750, false, ["何だ"], ["なんだ"], [sense(["int"], "what!", ["uk"])]], [1555930, true, ["涙"], ["なみだ", "なんだ"], [sense(["n"], "tear")]], [2140410, true, [], ["なのだ", "なんだ"], [sense(["aux"], "it is assuredly that")]], [1577100, true, ["何"], ["なに", "なん"], [sense(["pn"], "what")]], [1157170, true, ["為る"], ["する"], [sense(["vs-i"], "to do", ["uk"])]], [2179800, false, ["凄い"], ["すっごい", "すんごい"], [sense(["adj-i"], "incredible", ["uk"])]],
    ];
    await query("DELETE FROM dictionary_terms");
    await query("DELETE FROM dictionary_entries");
    await query("INSERT INTO dictionary_entries (id, common, data) SELECT * FROM unnest($1::int[], $2::boolean[], $3::jsonb[])", [words.map((w) => w[0]), words.map((w) => w[1]), words.map(([, , kanji, kana, senses]) => JSON.stringify({ kanji, kana, senses }))]);
    const terms = words.flatMap(([id, , kanji, kana]) => [...kanji, ...kana].map((t) => [t, id] as const));
    await query("INSERT INTO dictionary_terms (term, entry_id) SELECT * FROM unnest($1::text[], $2::int[])", [terms.map((t) => t[0]), terms.map((t) => t[1])]);
    // The tap falls on the bar.
    const tapped = async (marked: string) => {
      const [before, text] = marked.split("|") as [string, string];
      const { results: [found] } = await lookupAt(text, before, "ja");
      return found && `${found.senses[0]!.glosses[0]}, ${found.reading?.split("、")[0] ?? found.word}, ${found.matched}, ${found.back ?? 0}`;
    };
    const cases = {
      // Rain stops, people fall ill.
      "雨が|やむ": "to cease, やむ, やむ, 0",
      // Particles that mean something together, which the first alone does not.
      "9時|までに帰る": "by, までに, までに, 0", "駅|まで行く": "until (a time), まで, まで, 0",
      "そう|だよね": "it is, isn't it?, だよね, だよね, 0", "英語|っていうか": "or rather (say), っていうか, っていうか, 0",
      // Said as one. Neither ginger nor saying something.
      "だって、|しょうがないじゃん": "there's no (other) way, しょうがない, しょうがない, 0", "|いってきます！": "I'm off, いってきます, いってきます, 0",
      // A date, and a day. The number is part of either, wherever it is tapped.
      "四月|一日に会う": "first day of the month, ついたち, 一日, 0", "|一日が過ぎる": "one day, いちにち, 一日, 0", "4月|1日に": "first day of the month, ついたち, 1日, 0", "4月1|日に": "first day of the month, ついたち, 1日, 1",
      // As they are read in speech. A mark before the word does not make it a suffix.
      "|日本に行く": "Japan, にほん, 日本, 0", "なに？|山とか": "mountain, やま, 山, 0",
      "もう|終わりだよ": "end, おわり, 終わり, 0",
      "強く|なれる": "to become, なる, なれる, 0", "仕事に|なれる": "to get used to, なれる, なれる, 0",
      // Ouch, and an "er" after いて, where captions leave out the comma.
      "|いてえ！": "painful, いたい, いてえ, 0", "バンドが|いてえその曲が": "to be, いる, いて, 0",
      "何でも|いいです": "good, いい, いい, 0", "動物|とかね、いる": "among other things, とか, とか, 0", "動物とか|ね、いる": "right?, ね, ね, 0",
      // What somebody says at first, and neither tears nor what explains.
      "|なんだ": "what!, なんだ, なんだ, 0", "え、|なんだいつもの店か": "what!, なんだ, なんだ, 0", "なん|だ": "what!, なんだ, なんだ, 2", "これは|なんだ": "what, なん, なん, 0", "|なんだった": "what, なん, なん, 0", "そう|なんだ": "it is assuredly that, なのだ, なんだ, 0",
      // Not 成る as なんな, nor する as すん.
      "|なんなら旅行も外していいよ": "if you like, なんなら, なんなら, 0", "なん|なら旅行も": "if you like, なんなら, なんなら, 2", "|すんごいたくさん": "incredible, すんごい, すんごい, 0",
    };
    const answers = await Promise.all(Object.keys(cases).map(async (c) => [c, await tapped(c)]));
    assert.deepEqual(Object.fromEntries(answers), cases);
  });

  it("says how to recognize saved words, once for each word", async () => {
    await query("INSERT INTO dictionary_entries (id, common, data) VALUES (1, true, $1), (2, false, $2)", [JSON.stringify({ kanji: ["食べる"], kana: ["たべる"], senses: [{ pos: ["v1", "vt"] }, { pos: ["v1"] }] }), JSON.stringify({ kanji: ["食べる"], kana: ["ほか"], senses: [{ pos: ["n"] }] })]);
    await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ('食べる', 1), ('食べる', 2)");
    await saveWord(userId, { language: "ja", word: "食べる", reading: "たべる", sentence: "たべた", matched: "たべた", url: "http://localhost:3939/watch?c=plex&id=42&t=9" });
    await saveWord(userId, { language: "es", word: "hablar", sentence: "Hablaba" });
    const known = (await knownWords(userId, "ja")).find((k) => k.word === "食べる")!;
    assert.deepEqual([known.ids.length, known.pos.toSorted(), known.kana], [2, ["v1", "vt"], true]);
    // The first one was saved from a link that names no video.
    assert.deepEqual(known.videos, ["plex/42"]);
    assert.deepEqual((await knownWords(userId, "es")).find((k) => k.word === "hablar")!.forms, ["hablaba"]);
    assert.deepEqual(await knownWords(userId, "fr"), []);
  });

  it("remembers nothing about a connection it did not save", async () => assert.deepEqual(await reload(await connect("mochi", {})), {}));
});

describe("Wiktionary", () => {
  it("tries the longest match first, and splits joined words", () => {
    assert.deepEqual(candidates("casa grande. El", "es"), ["casa grande", "casa"]);
    assert.deepEqual(candidates("l'homme est", "fr"), ["l'homme est", "l'homme", "homme", "l'"]);
    assert.deepEqual(candidates("faim ?", "fr"), ["faim"]);
    assert.deepEqual(candidates("학교에서 만나요", "ko"), ["학교에서", "학교에", "학교", "학"]);
  });
  it("finds the verb behind what is written onto its end", () => {
    assert.deepEqual(verbsWithin("Dis-moi tout", "fr"), [["Dis", "Dis"]]);
    assert.deepEqual(verbsWithin("dímelo ya", "es"), [["díme", "dímelo"], ["dime", "dímelo"], ["dí", "dímelo"], ["di", "dímelo"]]);
    assert.deepEqual(verbsWithin("camelo", "es").map(([v]) => v), ["came", "came", "ca", "ca"]);
    assert.deepEqual(verbsWithin("casa", "es"), []);
    assert.deepEqual(verbsWithin("잘하네요", "ko"), [["잘하다", "잘하"]]);
    assert.deepEqual(verbsWithin("음악을", "ko"), []);
  });
  it("ignores marks that only dictionaries print", () => {
    assert.equal(lookupKey("говори́ть", "ru"), "говорить");
    assert.equal(lookupKey("كِتَاب", "ar"), "كتاب");
    assert.equal(lookupKey("kȕća", "hr"), "kuća");
    assert.equal(lookupKey("Mamá", "es"), "mamá");
    assert.equal(lookupKey("IŞIK", "tr"), "ışık");
  });
  it("finds Croatian participles inside whole tenses", () => {
    const form = (form: string, note = "past perfect") => participle({ form, word: "govoriti", note });
    assert.deepEqual(form("bio sam govorio"), { form: "govorio", word: "govoriti", note: "past participle" });
    assert.deepEqual(form("govorit ćemo", "plural future future-i"), { form: "govorit", word: "govoriti", note: "future" });
    assert.equal(form("bu\u030Fde\u0304m govorio", "singular future future-ii")!.note, "past participle");
    assert.equal(form("govorim"), null);
    assert.equal(form("bilo je"), null);
  });
  it("reads a file row by row, whatever is inside the texts", () => {
    const rows = [["a]b", "", "n", "", 0, ["[{\\", 'say "\\"'], 0, ""], ["é먹", "", "n", "", 0, [{ tag: "div", content: ["]", { tag: "a" }] }], 0, ""], []];
    for (const file of [JSON.stringify(rows), JSON.stringify(rows, null, 2)]) assert.deepEqual([...rowsIn(Buffer.from(file))], rows);
    assert.deepEqual([...rowsIn(Buffer.from("[]"))], []);
    assert.throws(() => [...rowsIn(Buffer.from(JSON.stringify(rows).slice(0, -4)))], /cut short/);
  });
  it("keeps definitions and drops examples", () => {
    const item = { tag: "li", content: [{ tag: "div", content: [{ tag: "div", data: { content: "tags" }, content: [{ tag: "span", title: "slang", data: { content: "tag" }, content: "sl" }] }, "to eat", { tag: "details", content: "3 examples" }] }] };
    const word = readRow(["먹다", "", "v", "v", 0, [{ tag: "div", content: [{ tag: "div", data: { content: "Grammar-content" }, content: "먹다 • (meokda) (infinitive 먹어)" }, { tag: "ol", data: { content: "glosses" }, content: [item] }] }], 0, ""]);
    assert.deepEqual(word, { word: "먹다", reading: "meokda", senses: [{ pos: ["v"], notes: ["slang"], glosses: ["to eat"] }] });
    assert.deepEqual(readRow(["먹었어요", "", "non-lemma", "v", 0, [["먹다", ["past", "polite"]]], 0, ""]), [{ form: "먹었어요", word: "먹다", note: "past, polite" }]);
  });
  it("names a form by what is said most, not by what comes first in the alphabet", () => {
    const read = (form: string, ...found: [string, string[]][]) => (readRow([form, "", "non-lemma", "", 0, found, 0, ""]) as { word: string; note: string }[]).map((f) => [f.word, f.note]);
    assert.deepEqual(read("gusta", ["gustar", ["informal second-person singular imperative"]], ["gustar", ["third-person singular present indicative"]]), [["gustar", "third-person singular present indicative"]]);
    assert.deepEqual(read("dímelo", ["a", ["gerund"]], ["b", ["dative singular"]], ["b", ["genitive singular"]], ["b", ["instrumental singular"]]), [["a", "gerund"], ["b", "dative singular or genitive singular"]]);
    assert.deepEqual(read("hay", ["ahí", ["Internet"]], ["ahí", ["alt-of"]], ["ahí", ["alternative"]]), [["ahí", "alt-of, Internet"]]);
  });
  it("learns simplified characters from the words they are in", () => {
    const words = (...pairs: string[]) => pairs.map((p) => { const [form, word] = p.split(" "); return { form: form!, word: word!, note: "Simplified-Chinese" }; });
    const learned = simplifiedCharacters([...words("昂贵 昂貴", "贵客 貴客", "以后 以後", "后来 後來", "今后 今後", "皇后们 皇后們", "头发 頭髮", "发现 發現", "发生 發生", "里程碑 里程碑", "公里数 公里數", "这里 這裡"), { form: "贵姓", word: "他姓", note: "alternative Simplified-Chinese" }]);
    assert.deepEqual(learned.filter((f) => "贵后发里".includes(f.form)), [
      { form: "贵", word: "貴", note: "Simplified-Chinese" },
      { form: "后", word: "後", note: "Simplified-Chinese" },
      { form: "发", word: "髮", note: "Simplified-Chinese, less often" },
      { form: "发", word: "發", note: "Simplified-Chinese" },
      { form: "里", word: "裡", note: "Simplified-Chinese, less often" },
    ]);
    assert.deepEqual(learned.filter((f) => f.form === f.word), []);
  });
});
