import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import { ankiConnect, available, finish } from "./helpers.mts";
import { query, one, schema } from "../lib/db";
import { plainWords } from "../lib/cardText";
import { readLearned, wordsOnCards } from "../lib/learned";
import { fieldsFor, saveRead } from "../lib/wordFields";
import { fieldsOn } from "../lib/cardWords";
import { sayKnown, vocabulary, wordsSaid } from "../lib/vocabulary";
import type { Connection } from "../lib/sources/types";

const skip = available ? false : "Postgres is not running.";
after(finish);

const ENTRIES: [id: number, common: boolean, kanji: string[], kana: string[], pos: string, gloss: string][] = [
  [1, true, ["食べる"], ["たべる"], "v1", "to eat"], [2, true, ["猫"], ["ねこ"], "n", "cat"], [3, true, ["生"], ["なま"], "n", "raw"], [4, true, ["生"], ["せい"], "n", "life"],
  [5, true, ["雨"], ["あめ"], "n", "rain"], [6, true, ["魚"], ["さかな"], "n", "fish"], [7, true, ["勉強"], ["べんきょう"], "vs", "study"], [8, true, ["あ"], ["あ"], "int", "ah"],
];

before(async () => {
  if (skip) return;
  await query("INSERT INTO dictionary_versions (language, version) VALUES ('ja', '1')");
  for (const [id, common, kanji, kana, pos, gloss] of ENTRIES) {
    await query("INSERT INTO dictionary_entries (id, common, data) VALUES ($1, $2, $3)", [id, common, JSON.stringify({ kanji, kana, senses: [{ pos: [pos], notes: [], glosses: [gloss] }] })]);
    for (const term of new Set([...kanji, ...kana])) await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ($1, $2)", [term, id]);
  }
});

test("a field is read without its markup and furigana", () => {
  assert.equal(plainWords("<b>食[た]べる</b>[sound:a.mp3]")[0], "食べる");
  assert.equal(plainWords("<ruby>猫<rt>ねこ</rt></ruby>")[0], "猫");
  assert.equal(plainWords("食[た]べ 物[もの]")[0], "食べ物");
  assert.equal(plainWords("〜ながら (while)<br>ながら")[0], "ながら");
  assert.equal(plainWords("&nbsp;雨、天気")[0], "雨");
});

test("brackets are left out, unless there is nothing else in the field", () => {
  assert.deepEqual(["【閉める】", "［閉める］", " <b>【閉[し]める】</b> ", "(v1)【閉める】", "[閉める]", "(v1)［閉める］", "[閉める](v1)", "【閉める】。", "～【閉める】"].map((field) => plainWords(field)), Array.from({ length: 9 }, () => ["閉める"]));
  assert.deepEqual(["閉める【しめる】", "【他】閉める", "閉める[しめる]", "[sound:a.mp3]", "(閉める)", "【】"].map((field) => plainWords(field)), [["閉める"], ["閉める"], ["閉める"], [], [], []]);
  assert.deepEqual(["【開ける】【閉める】", "【開ける】、【閉める】", "【開ける】/【閉める】", "[開ける]、[閉める]", "【開ける】、［閉める］", "[開ける]【閉[し]める】"].map((field) => plainWords(field)), Array.from({ length: 6 }, () => ["開ける", "閉める"]));
});

test("quotes around a word are no part of it", () => {
  assert.deepEqual(["『閉める』", "<b>「閉[し]める」</b>", "~「閉める」。"].map((field) => plainWords(field)), Array.from({ length: 3 }, () => ["閉める"]));
  assert.deepEqual(plainWords("『開ける』、「閉める」"), ["開ける", "閉める"]);
  assert.deepEqual(["「はい」と「いいえ」", "彼は「はい」", "「」"].map((field) => plainWords(field)), [["「はい」と「いいえ」"], ["彼は「はい」"], ["「」"]]);
});

test("the word on a card is found whichever field it is in", { skip }, async () => {
  const cards = [
    { card: "a", kind: "Core", fields: ["1", "猫が魚を食べる。", "to eat", "食べる", "たべる"] },
    { card: "b", kind: "Core", fields: ["2", "生の魚", "raw", "生", "なま"] },
    { card: "c", kind: "Core", fields: ["3", "生と死", "life", "生", "せい"] },
    { card: "d", kind: "Core", fields: ["4", "変な言葉", "nothing", "変言葉", "へん"] },
    { card: "e", kind: "Basic", fields: ["cat", "猫"] },
    { card: "k1", kind: "Kana", fields: ["あ", "a"] },
    { card: "k2", kind: "Kana", fields: ["あ", "a"] },
    { card: "p", kind: "Verbs", fields: ["<div>食べます&nbsp; /&nbsp;食べる</div><div>たべます / たべる</div>", "tabemasu / taberu<br>to eat"] },
    { card: "k3", kind: "Kana", fields: ["ちょ", "cho"] },
    { card: "m1", kind: "Polite", fields: ["食べます", "たべます", "to eat"] },
    { card: "m2", kind: "Polite", fields: ["勉強します", "べんきょうします", "to study"] },
    { card: "s", kind: "Suru", fields: ["勉強する", "to study"] },
    { card: "f", kind: "Furigana", fields: ["生[せい]", "life"] },
    { card: "q", kind: "Quoted", fields: ["【生】", "せい", "life"] },
  ];
  assert.deepEqual(Object.fromEntries(await wordsOnCards(cards, await fieldsOn(cards, "ja"))), { a: 1, b: 3, c: 4, d: null, e: 2, k1: null, k2: null, p: 1, k3: null, m1: 1, m2: 7, s: 7, f: 4, q: 4 });
});

test("the field with the word is found once for all cards of a kind, and looked for again later where there was none", { skip }, async () => {
  const [{ id: user }] = await query<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ('mixed', 'x') RETURNING id") as [{ id: string }];
  const notes: Record<number, [kind: string, word: string]> = {}, asked: string[] = [];
  const add = (from: number, kind: string, ...words: string[]) => words.forEach((word, i) => { notes[from + i] = [kind, word]; });
  const url = await ankiConnect({
    findNotes: ({ query }) => { asked.push(query); return Object.keys(notes).map(Number).filter((n) => !query.startsWith('"note:') || query.startsWith(`"note:${notes[n]![0]}"`)); },
    notesInfo: (params) => params.notes.map((noteId: number) => ({ noteId, modelName: notes[noteId]![0], fields: { Number: { value: String(noteId), order: 0 }, Word: { value: notes[noteId]![1], order: 1 } } })),
  });
  const [{ id }] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, allow_private) VALUES ($1, 'anki', 'Anki', $2, true) RETURNING id", [user, JSON.stringify({ url, decks: { Core: "ja" } })]) as [{ id: string }];
  const connection = async () => ({ ...(await query<Connection>("SELECT * FROM connections WHERE id = $1", [id]))[0]!, secret: "" });
  const read = async () => { await readLearned(await connection()); return Object.fromEntries((await query<{ card: string; entry_id: number | null }>("SELECT card, entry_id FROM learned_cards WHERE connection_id = $1", [id])).map((r) => [r.card, r.entry_id])); };
  const kept = async () => (await connection()).state.wordFields as Record<string, number>;
  const many = (count: number, ...words: string[]) => Array.from({ length: count }, (_, i) => words[i % words.length]!);
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    // Sentences first, with one word among them. A deck of single kanji says nothing about words, however many it gets.
    add(1, "Mixed", "食べる", ...many(29, "魚を食べる。", "雨の日。"));
    add(101, "Kanji", ...many(30, "猫", "魚", "雨"));
    assert.deepEqual([...new Set(Object.values(await read()))], [null]);
    assert.deepEqual(await kept(), { "ja/Mixed": -1, "ja/Kanji": -1 });
    await query("INSERT INTO card_recordings (connection_id, card, deck, state, says) VALUES ($1, '1', 'Core', 'waiting', '{}'), ($1, '2', 'Core', 'waiting', '{x}')", [id]);

    // Looked at again at once, and then not for three hours.
    await read();
    add(31, "Mixed", ...many(40, "食べる", "勉強する"));
    add(131, "Kanji", "猫");
    const all = await read();
    assert.deepEqual([all[31], all[32], all[1], all[131]], [1, 7, undefined, null], "enough new ones to tell by themselves");
    assert.deepEqual(await kept(), { "ja/Mixed": 1, "ja/Kanji": -1 });
    assert.deepEqual(await query("SELECT card, state FROM card_recordings WHERE connection_id = $1 ORDER BY card", [id]), [{ card: "1", state: "unread" }, { card: "2", state: "waiting" }]);
    assert.equal((await read())[1], 1, "read before there was a field, and once more now");

    // Too few to tell. Others of their kind are looked at, but not each time.
    add(201, "Slow", ...many(30, "魚を食べる。"));
    for (let i = 0; i < 2; i++) await read();
    for (const n of Object.keys(notes).filter((n) => Number(n) > 205 && Number(n) < 231)) delete notes[Number(n)];
    add(301, "Slow", ...many(18, "食べる"));
    asked.length = 0;
    assert.equal((await read())[301], null);
    assert.equal(asked.filter((q) => q.startsWith('"note:')).length, 0);
    mock.timers.tick(3 * 3600_000 + 1);
    assert.equal((await read())[301], 1, "without another new card");
    assert.deepEqual(asked.filter((q) => q.startsWith('"note:Slow"')).length, 1);

    // Too few to keep anything at first, so nothing says later that there was no field.
    add(601, "Begins", "食べる", ...many(11, "魚を食べる。"));
    await query("INSERT INTO card_recordings (connection_id, card, deck, state, says) VALUES ($1, '601', 'Core', 'waiting', '{}')", [id]);
    assert.deepEqual([(await read())[601], (await kept())["ja/Begins"]], [null, undefined]);
    add(651, "Begins", ...many(25, "勉強する"));
    assert.equal((await read())[651], 7);
    assert.deepEqual(await query("SELECT state FROM card_recordings WHERE card = '601'"), [{ state: "unread" }]);
    assert.equal((await read())[601], 1);
    await query("DELETE FROM card_recordings WHERE card = '601'");

    // Of a kind without a field, few cards are left, and each has a word. Another kind is gone altogether.
    add(701, "Shrinks", ...many(15, "食べる"), ...many(20, "魚を食べる。"));
    add(751, "Goes", ...many(20, "雨の日。"));
    assert.deepEqual([(await read())[701], (await kept())["ja/Shrinks"], (await kept())["ja/Goes"]], [null, -1, -1]);
    for (let n = 716; n <= 770; n++) delete notes[n];
    mock.timers.tick(3 * 3600_000 + 1);
    assert.deepEqual([(await read())[701], (await kept())["ja/Shrinks"], (await kept())["ja/Goes"]], [1, undefined, undefined]);

    // Twenty would be enough to call it a deck of kanji, and these are ten.
    add(501, "Few", ...many(10, "猫", "魚", "雨"));
    assert.deepEqual([(await read())[501], (await kept())["ja/Few"]], [2, undefined]);

    // Read by other rules, so what has no word is looked at again everywhere.
    await query("UPDATE card_recordings SET state = 'waiting' WHERE connection_id = $1", [id]);
    await query("UPDATE connections SET state = state || '{\"learnedBy\": 0}' || jsonb_build_object('wordFields', state->'wordFields' || '{\"de/Mixed\": 3, \"ja/Gone\": 2}') WHERE id = $1", [id]);
    await read();
    assert.deepEqual(await kept(), { "de/Mixed": 3, "ja/Mixed": 1, "ja/Kanji": -1, "ja/Slow": 1, "ja/Begins": 1 });
    assert.deepEqual(await query("SELECT card, state FROM card_recordings WHERE connection_id = $1 ORDER BY card", [id]), [{ card: "1", state: "unread" }, { card: "2", state: "waiting" }]);
  } finally { mock.timers.reset(); }
});

test("fields found by two at once are both kept, and those once kept for recordings too", { skip }, async () => {
  const [{ id: user }] = await query<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ('fields', 'x') RETURNING id") as [{ id: string }];
  const [{ id }] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, state, allow_private) VALUES ($1, 'anki', 'Anki', $2, $3, true) RETURNING id", [user, JSON.stringify({ url: await ankiConnect({ findNotes: () => [] }) }), JSON.stringify({ voiceFields: { "de/A": 2, "ja/A": 0 }, wordFields: { "ja/A": 1 } })]) as [{ id: string }];
  const connection = async () => ({ ...(await query<Connection>("SELECT * FROM connections WHERE id = $1", [id]))[0]!, secret: "" });
  await query(await schema());
  assert.deepEqual((await connection()).state, { wordFields: { "de/A": 2, "ja/A": 1 } });
  const [one, other] = [await connection(), await connection()];
  const cards = (kind: string, ...fields: string[]) => Array.from({ length: 20 }, (_, i) => ({ card: `${kind}${i}`, kind, fields }));
  assert.deepEqual(await fieldsFor(one, "ja", [...cards("A", "食べる", "x"), ...cards("B", "x", "食べる")], false), { "ja/A": 1, "ja/B": 1 });
  assert.deepEqual(await fieldsFor(other, "ja", [...cards("C", "食べる"), ...cards("D", "食べる").slice(1)], false), { "ja/C": 0, "ja/D": 0 });
  assert.deepEqual((await connection()).state, { wordFields: { "de/A": 2, "ja/A": 1, "ja/B": 1, "ja/C": 0 } }, "19 cards are too few to keep it");

  // One reads its cards before another finds the field, and is done after it.
  const [late, early] = [await connection(), await connection()];
  assert.deepEqual(await fieldsFor(late, "ja", cards("E", "x", "x"), false), { "ja/E": -1 });
  assert.deepEqual(await fieldsFor(early, "ja", cards("E", "x", "食べる"), false), { "ja/E": 1 });
  const learned = () => query("SELECT card, entry_id FROM learned_cards WHERE connection_id = $1", [id]);
  const save = (fields: Record<string, number>) => saveRead(late, fields, (db) => db.query("INSERT INTO learned_cards (connection_id, card, entry_id) VALUES ($1, 'E1', NULL), ($1, 'E2', 1)", [id]));
  await save({ "ja/E": -1 });
  assert.deepEqual(await learned(), [{ card: "E2", entry_id: 1 }], "read once more");
  assert.equal((late.state.wordFields as Record<string, number>)["ja/E"], 1);
  await query("DELETE FROM learned_cards WHERE connection_id = $1", [id]);
  await save({ "ja/E": 1 });
  assert.equal((await learned()).length, 2);

  await query("DELETE FROM learned_cards WHERE connection_id = $1", [id]);
  await save({ "ja/E": 0 });
  assert.equal((await learned()).length, 1, "too few to be sure of the field they were read with");

  // The other way around, what was found stays.
  late.state = {};
  assert.deepEqual(await fieldsFor(late, "ja", cards("E", "x", "x"), false), { "ja/E": 1 });
  assert.equal(((await connection()).state.wordFields as Record<string, number>)["ja/E"], 1);
  assert.deepEqual(await fieldsFor({ ...late, type: "wanikani", state: {} }, "ja", cards("vocabulary", "x", "食べる"), false), { "ja/vocabulary": 0 }, "always first in an app that fills in its own cards");
});

test("words of a video are known from cards and from what somebody says", { skip }, async () => {
  const [{ id: user }] = await query<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ('learner', 'x') RETURNING id") as [{ id: string }];
  const asked: { action: string; params: Record<string, unknown> }[] = [];
  let remembered = [11, 12];
  const NOTES: Record<number, string> = { 11: "食べる", 12: "猫", 13: "雨" };
  const url = await ankiConnect({
    findNotes: ({ query }) => (query.startsWith('"note:') ? [] : remembered),
    notesInfo: ({ notes }) => notes.map((noteId: number) => ({ noteId, modelName: "Core", fields: { English: { value: "x", order: 1 }, Word: { value: NOTES[noteId], order: 0 } } })),
  }, { hears: (action, params) => asked.push({ action, params }) });
  const [connection] = await query<Connection>(
    "INSERT INTO connections (user_id, type, name, config, allow_private) VALUES ($1, 'anki', 'Anki', $2, true) RETURNING *", [user, JSON.stringify({ url, decks: { Core: "ja", "Core::Korean": "ko", French: "fr" } })],
  );
  await readLearned({ ...connection!, secret: "" });
  assert.match(String(asked[0]!.params.query), /^\("deck:Core"\) -"deck:Core::Korean" prop:ivl>=3$/);

  await query("INSERT INTO transcripts (media_key, language, automatic, lines) VALUES ('youtube:abcdefghijk:ja', 'ja', false, $1)", [JSON.stringify([
    { start: 0, end: 1, text: "猫が魚を食べた" }, { start: 1, end: 2, text: "猫が雨を見た" }, { start: 2, end: 3, text: "うん、毎日勉強します" },
  ])]);
  const words = async () => Object.fromEntries((await vocabulary(user, { youtube: "abcdefghijk" }))!.map((w) => [w.word, [w.known, w.spots]]));
  assert.deepEqual(await words(), { 猫: [true, [0, 0, 1, 1, 0, 1]], 食べる: [true, [0, 4, 3]], 魚: [false, [0, 2, 1]], 雨: [false, [1, 2, 1]], 勉強: [false, [2, 5, 5]] });

  await sayKnown(user, "6", true);
  await sayKnown(user, "2", false);
  const after = await words();
  assert.deepEqual([after.魚![0], after.猫![0]], [true, false]);
  await assert.rejects(sayKnown(user, "999", true), /not in the dictionary/);

  // Forgotten again, and one more learned: only the new one is read.
  remembered = [12, 13];
  asked.length = 0;
  const again = async () => ({ ...(await query<Connection>("SELECT * FROM connections WHERE id = $1", [connection!.id]))[0]!, secret: "" });
  await readLearned(await again());
  assert.deepEqual(asked.map((a) => a.params.notes).filter(Boolean), [[13]]);
  // Read by other rules, so none of it can be relied on.
  asked.length = 0;
  await query("UPDATE connections SET state = state - 'learnedBy' WHERE id = $1", [connection!.id]);
  await readLearned(await again());
  assert.deepEqual(asked.map((a) => a.params.notes).filter(Boolean), [[12, 13]]);
  const later = await words();
  assert.deepEqual([later.食べる![0], later.雨![0]], [false, true]);
  assert.equal(await vocabulary(user, { youtube: "zzzzzzzzzzz" }), null);

  // Another file in place of the first.
  await query("UPDATE transcripts SET lines = $1, fetched_at = now() WHERE media_key = 'youtube:abcdefghijk:ja'", [JSON.stringify([{ start: 0, end: 1, text: "魚" }])]);
  assert.deepEqual(Object.keys(await words()), ["魚"]);
  assert.ok(await one("SELECT 1 FROM connections WHERE state ? 'learnedAt'"));
});

test("a phrase counts as its words", { skip }, async () => {
  await query("INSERT INTO dictionary_entries (id, common, data) VALUES (9, true, $1)", [JSON.stringify({ kanji: ["雨が降る"], kana: ["あめがふる"], senses: [{ pos: ["exp", "v5r"], notes: [], glosses: ["to rain"] }] })]);
  await query("INSERT INTO dictionary_entries (id, common, data) VALUES (10, true, $1)", [JSON.stringify({ kanji: ["降る"], kana: ["ふる"], senses: [{ pos: ["v5r"], notes: [], glosses: ["to fall"] }] })]);
  await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ('降る', 10), ('ふる', 10)");
  for (const term of ["雨が降る", "あめがふる"]) await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ($1, 9)", [term]);
  assert.deepEqual((await wordsSaid([{ text: "雨が降る" }])).map((w) => w.word), ["雨", "降る"]);
});

test("two words the tokenizer does not know are two words, and a set form says nothing about its verb", { skip }, async () => {
  for (const [id, kanji, kana, pos] of [[11, [], ["モフモン"], "n"], [12, [], ["ゲロッパ"], "n"], [13, ["行く"], ["いく"], "v5k-s"], [14, ["行かん"], ["いかん"], "exp"]] as const) {
    await query("INSERT INTO dictionary_entries (id, common, data) VALUES ($1, true, $2)", [id, JSON.stringify({ kanji, kana, senses: [{ pos: [pos], notes: [], glosses: ["x"] }] })]);
    for (const term of [...kanji, ...kana]) await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ($1, $2)", [term, id]);
  }
  assert.deepEqual((await wordsSaid([{ text: "モフモンがゲロッパを食べた" }])).map((w) => w.word), ["モフモン", "ゲロッパ", "食べる"]);
  assert.deepEqual((await wordsSaid([{ text: "行かん。" }, { text: "行く。" }, { text: "行った。" }])).map((w) => [w.word, w.spots.length / 3]), [["行く", 2], ["行かん", 1]]);
});
