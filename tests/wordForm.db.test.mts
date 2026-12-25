import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { available, body, finish, serve, standInFor } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { encrypt } = await import("../lib/crypto");
const { open } = await import("../lib/connections");
const { deliverWords, saveWord } = await import("../lib/words");
const { formHtml, formMarkdown, formOf, withoutForm, withoutFormMarkdown } = await import("../lib/wordForm");
const { lookupAt } = await import("../lib/dictionary");
const { anki } = await import("../lib/sources/anki");

const NAMES = ["Word", "Reading", "Meaning", "Sentence", "Source", "Picture"];
const ZUKE = { Recognize: { Front: "{{Word}} {{Sentence}}", Back: "{{FrontSide}}<hr id=answer>{{Reading}} {{Meaning}} {{Picture}} {{Source}}" } };

describe("forms on cards", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let userId = "";
  const connect = async (type: string, config: object) => {
    const [row] = await query<Parameters<typeof open>[0]>("INSERT INTO connections (user_id, type, name, config, secret, allow_private) VALUES ($1, $2, $2, $3, $4, true) RETURNING *", [userId, type, JSON.stringify(config), encrypt("key")]);
    return open(row!);
  };
  /** An Anki with one note type. */
  const app = async (templates: object = ZUKE, names = NAMES) => {
    const notes = new Map<number, Record<string, string>>(), changed: number[] = [];
    const url = await serve(async (req, res) => {
      const { action, params = {} } = JSON.parse(await body(req)), say = (result: unknown) => res.end(JSON.stringify({ result, error: null }));
      if (action === "modelNames") return say(["Zuke"]);
      if (action === "modelFieldNames") return say(names);
      if (action === "modelTemplates") return say(templates);
      if (action === "deckNames") return say(["D"]);
      if (action === "addNote") {
        const same = [...notes].find(([, n]) => n.Word === params.note.fields.Word);
        if (same && !params.note.options.allowDuplicate) return res.end(JSON.stringify({ result: null, error: "cannot create note because it is a duplicate" }));
        const id = 10 + notes.size; notes.set(id, Object.fromEntries(names.map((n) => [n, params.note.fields[n] ?? ""]))); return say(id);
      }
      if (action === "findNotes") return say([...notes.keys()].filter((id) => params.query.endsWith(`"Word:${notes.get(id)!.Word}"`)));
      if (action === "notesInfo") return say(params.notes.map((id: number) => (notes.has(id) ? { noteId: id, modelName: "Zuke", fields: Object.fromEntries(names.map((n, order) => [n, { value: notes.get(id)![n] ?? "", order }])) } : {})));
      if (action === "updateNoteFields") { changed.push(params.note.id); Object.assign(notes.get(params.note.id)!, params.note.fields); return say(null); }
      return say(null);
    });
    return { notes, changed, c: await connect("anki", { url, wordDeck: "D" }) };
  };
  const looked = async (c: { id: string }) => (await query<{ with_form: boolean | null }>("SELECT d.with_form FROM word_deliveries d JOIN saved_words w ON w.id = d.word_id WHERE connection_id = $1 ORDER BY w.created_at", [c.id])).map((r) => r.with_form);
  const text = (html: string) => html.replace(/<br>|<\/span>/g, "|").replace(/<[^>]*>/g, "").replace(/\|+/g, "|").replace(/\u00a0/g, " ");
  const eat = { language: "ja", word: "食べる", reading: "たべる", meaning: "to eat", sentence: "魚を食べなかったよ。", matched: "食べなかった" };

  before(async () => {
    await ready();
    userId = await auth.createAccount({ username: "Forms", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    const words: [string, string, string, string][] = [["食べる", "たべる", "v1", "to eat"], ["奢る", "おごる", "v5r", "to treat"], ["奢り", "おごり", "n", "treat"], ["魚", "さかな", "n", "fish"], ["私", "わたし", "pn", "I"]];
    for (const [i, [kanji, kana, pos, gloss]] of words.entries()) {
      await query("INSERT INTO dictionary_entries (id, common, data) VALUES ($1, $2, $3)", [i + 1, kanji !== "奢り", JSON.stringify({ kanji: [kanji], kana: [kana], senses: [{ pos: [pos], notes: [], glosses: [gloss] }] })]);
      for (const term of [kanji, kana]) await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ($1, $2)", [term, i + 1]);
    }
  });
  after(() => finish(() => pool().end()));

  it("waits for the dictionary, and then goes on the cards that are there", async () => {
    const { notes, changed, c } = await app();
    await saveWord(userId, eat);
    await saveWord(userId, { ...eat, word: "魚", reading: "さかな", meaning: "fish", matched: "魚" });
    await deliverWords(c);
    assert.deepEqual([await looked(c), notes.get(10)!.Meaning], [[null, false], "to eat"]);
    await query("INSERT INTO dictionary_versions (language, version, loaded_at) VALUES ('ja', '1', now())");
    await deliverWords(c);
    assert.deepEqual(await looked(c), [true, false]);
    assert.equal(text(notes.get(10)!.Meaning!), "to eat食べ|&nbsp;|な|negative|かった|past|食べる| dictionary form|食べない| negative|る becomes ない.|食べなかった| past|い becomes かった.|");
    assert.equal(withoutForm(notes.get(10)!.Meaning!), "to eat");
    assert.deepEqual((await anki.voices!.read(c, ["10"]))[0]!.fields.slice(0, 3), ["食べる", "たべる", "to eat"], "no words of the card");
    await query("UPDATE word_deliveries SET with_form = NULL");
    await deliverWords(c);
    assert.deepEqual([changed, notes.get(11)!.Meaning], [[10], "fish"], "only once, and only where there is a form");
    // The card two sentences share has the first one.
    await saveWord(userId, { ...eat, sentence: "もう食べた", matched: "食べた" });
    notes.get(10)!.Meaning = "to eat, says somebody";
    await deliverWords(c);
    assert.deepEqual([await looked(c), notes.size, notes.get(10)!.Meaning], [[true, false, true], 2, "to eat, says somebody"]);
    await query("DELETE FROM saved_words");
    await query("DELETE FROM connections");
  });

  it("does not give the answer away on somebody's own cards", async () => {
    const id = await saveWord(userId, eat), form = (await formOf(eat))!, word = { ...eat, id, title: null, url: null, image_url: null, created_at: new Date() };
    const both = await app({ ...ZUKE, Produce: { Front: "{{Meaning}}", Back: "{{Word}} {{Notes}}" } }, [...NAMES, "Notes"]);
    both.notes.set(10, { Word: "食べる", Meaning: "to eat", Sentence: "魚を<b>食べなかった</b>よ。", Notes: "" });
    await anki.addForm!(both.c, word, "10", form);
    assert.deepEqual([both.notes.get(10)!.Meaning, both.notes.get(10)!.Notes], ["to eat", formHtml(form)]);
    const none = await app({ Produce: { Front: "{{Meaning}}", Back: "{{Word}}" } });
    none.notes.set(10, { Word: "食べる", Meaning: "to eat" });
    await anki.addForm!(none.c, word, "10", form);
    await anki.addForm!(none.c, word, "99", form);
    assert.deepEqual(none.changed, []);
    await query("DELETE FROM saved_words");
    await query("DELETE FROM connections");
  });

  it("finds the form the dictionary shows, or none", async () => {
    assert.equal(await formOf({ ...eat, matched: null }), null);
    assert.equal(await formOf({ ...eat, sentence: "x" }), null);
    // A noun, though a verb is written the same way.
    const treat = { language: "ja", word: "奢る", reading: "おごる", sentence: "私のおごりだ", matched: "おごり" };
    assert.equal(await formOf(treat), null);
    assert.equal((await lookupAt("おごりだ", "私の", "ja")).results[0]!.word, "奢り");
    await query("INSERT INTO dictionary_versions (language, version, loaded_at) VALUES ('es', '1', now())");
    await query("INSERT INTO wiktionary_words (language, id, key, word, data) VALUES ('es', 1, 'hablar', 'hablar', $1)", [JSON.stringify([{ pos: ["v"], notes: [], glosses: ["to speak"] }])]);
    await query("INSERT INTO wiktionary_forms (language, key, word, word_key, note) VALUES ('es', 'hablé', 'hablar', 'hablar', 'first-person singular preterite')");
    const spoke = await formOf({ language: "es", word: "hablar", reading: null, sentence: "Ayer hablé con ella", matched: "hablé" });
    assert.match(text(formHtml(spoke!)), /^hablé first-person singular preterite/);
  });

  it("goes on Mochi cards in Markdown", async () => {
    const cards: Record<string, { content: string }> = {};
    let asked = 0;
    const restore = await standInFor((_, path, req, sent) => {
      if (path === "/api/cards/") { cards.card1 = JSON.parse(sent); return { json: { id: "card1" } }; }
      if (path === "/api/cards/card1") { if (req.method === "POST") { asked++; Object.assign(cards.card1!, JSON.parse(sent)); } return { json: { id: "card1", ...cards.card1 } }; }
      return { json: { docs: [{ id: "abc", name: "Shows" }] } };
    });
    try {
      const c = await connect("mochi", { wordDeck: "abc" });
      await saveWord(userId, eat);
      await deliverWords(c);
      const { content } = cards.card1!, form = formMarkdown((await formOf(eat))!, (t) => t);
      assert.ok(content.endsWith(`\n\nto eat\n\n${form}`));
      assert.equal(form.replace(/\u00a0/g, " "), "食べ · **な** negative · **かった** past\n\n- 食べる dictionary form\n- 食べ**ない** negative. る becomes ない.\n- 食べな**かった** past. い becomes かった.");
      assert.ok(withoutFormMarkdown(`${content}\n\nmine`).endsWith("\n\nto eat\n\nmine"));
      await query("UPDATE word_deliveries SET with_form = NULL");
      await deliverWords(c);
      assert.deepEqual([cards.card1!.content, asked], [content, 1]);
    } finally { restore(); }
  });
});
