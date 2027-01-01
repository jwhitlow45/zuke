import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { available, finish } from "./helpers.mts";

const { query, ready } = await import("../lib/db");
const { textKey } = await import("../lib/items");
const { whereSaid } = await import("../lib/said");
const { savedBesides, savedBesidesIn } = await import("../lib/savedPlaces");
const { forgetVocabularies, prepareNextVocabulary, prepareVocabulary, sayKnown, vocabulary, vocabularyIn } = await import("../lib/vocabulary");
const { fetchNextWanted, forgetWanted, sharesOf, wantWatched } = await import("../lib/wanted");
type User = import("../lib/auth").User;

const skip = !available && "no Postgres on localhost:5433";
const path = process.env.PATH, real = globalThis.fetch;
const languages = [{ language: "ja", goal_minutes: 60 }] as User["languages"];
let folder = "", ada = "", ben = "", plex = "";
const HOUR = 3600_000;

const ENTRIES: [id: number, kanji: string[], kana: string[], pos: string][] = [[1, ["食べる"], ["たべる"], "v1"], [2, ["猫"], ["ねこ"], "n"], [3, ["雨"], ["あめ"], "n"], [4, ["降る"], ["ふる"], "v5r"], [5, ["雨が降る"], ["あめがふる"], "exp v5r"]];
const lines = (...texts: string[]) => JSON.stringify(texts.map((text, i) => ({ start: i * 10, end: i * 10 + 9, text })));
const watched = (user: string, language: string, title: string, ref: object, connection: string | null = null, daysAgo = 0) =>
  query("INSERT INTO entries (user_id, category, title, series, source, occurred_at, seconds, language, media_ref, connection_id) VALUES ($1, 'watching', $2, 'Show', 'x', now() - make_interval(days => $3), 60, $4, $5, $6)", [user, title, daysAgo, language, JSON.stringify(ref), connection]);
const save = async (user: string, language: string, word: string, reading: string | null, sentence: string) =>
  (await query<{ id: string }>("INSERT INTO saved_words (user_id, language, word, reading, sentence) VALUES ($1, $2, $3, $4, $5) RETURNING id", [user, language, word, reading, sentence]))[0]!.id;
const wanted = async () => (await query<{ media_key: string }>("SELECT media_key FROM wanted_transcripts ORDER BY media_key")).map((r) => r.media_key);

before(async () => {
  if (skip) return;
  await ready();
  await query("INSERT INTO dictionary_versions (language, version) VALUES ('ja', '1')");
  for (const [id, kanji, kana, pos] of ENTRIES) {
    await query("INSERT INTO dictionary_entries (id, common, data) VALUES ($1, true, $2)", [id, JSON.stringify({ kanji, kana, senses: [{ pos: pos.split(" "), notes: [], glosses: ["x"] }] })]);
    for (const term of [...kanji, ...kana]) await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ($1, $2)", [term, id]);
  }
  [ada, ben] = (await query<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ('ada', 'x'), ('ben', 'x') RETURNING id")).map((r) => r.id) as [string, string];
  await query("INSERT INTO user_languages (user_id, language) SELECT id, l FROM users, unnest(ARRAY['ja', 'es']) l");
  plex = (await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config) VALUES ($1, 'plex', 'Plex', '{\"url\": \"http://127.0.0.1:1\"}') RETURNING id", [ada]))[0]!.id;
  folder = await mkdtemp(join(tmpdir(), "zuke-"));
  process.env.PATH = `${folder}:${path}`;
});
after(async () => {
  process.env.PATH = path;
  globalThis.fetch = real;
  if (folder) await rm(folder, { recursive: true, force: true });
  await finish();
});

test("a word is found in everything else somebody watched", { skip }, async () => {
  await watched(ada, "ja", "Old", { youtube: "aaaaaaaaaaa" }, null, 9);
  await watched(ada, "ja", "New", { plex: "7" }, plex, 1);
  await watched(ada, "ja", "Listened to again", { plex: "7" }, plex);
  await watched(ben, "ja", "Of somebody else", { youtube: "bbbbbbbbbbb" });
  for (const [key, text, shift] of [["youtube:aaaaaaaaaaa:ja", lines("猫が食べた", "雨が降っている"), 0], [`media:${plex}:7:ja`, lines("猫です", "猫と猫", "食べない"), 2], ["youtube:bbbbbbbbbbb:ja", lines("猫だ"), 0], ["youtube:ccccccccccc:ja", lines("猫だよ"), 0]] as const) {
    await query("INSERT INTO transcripts (media_key, language, automatic, lines, shift) VALUES ($1, 'ja', false, $2, $3)", [key, text, shift]);
    await prepareVocabulary(key);
  }
  const cat = await save(ada, "ja", "猫", "ねこ", "猫です。");
  const said = (await whereSaid(ada, cat))!;
  assert.deepEqual(said.videos.map((v) => [v.title, v.url, v.times, v.lines]), [
    // Not the line it was saved from, and once for a line that has it twice.
    ["Listened to again", `/watch?c=${plex}&id=7`, 1, [{ at: 12, text: "猫と猫", from: 0, length: 1 }]],
    ["Old", "/watch?v=aaaaaaaaaaa", 1, [{ at: 0, text: "猫が食べた", from: 0, length: 1 }]],
  ]);
  assert.equal(await whereSaid(ben, cat), null);

  const eat = await save(ada, "ja", "食べる", "たべる", "");
  assert.deepEqual((await whereSaid(ada, eat))!.videos.map((v) => v.lines.map((l) => l.text.slice(l.from, l.from + l.length))), [["食べない"], ["食べた"]]);
  // A phrase is in no list of words, so its lines are read.
  const rain = await save(ada, "ja", "雨が降る", "あめがふる", "");
  assert.deepEqual((await whereSaid(ada, rain))!.videos.map((v) => v.lines.map((l) => [l.at, l.text.slice(l.from, l.from + l.length)])), [[[10, "雨が降っている"]]]);
});

test("a language without lists of words is searched too", { skip }, async () => {
  await watched(ada, "es", "Gatos", { youtube: "ddddddddddd" });
  await query("INSERT INTO transcripts (media_key, language, automatic, lines) VALUES ('youtube:ddddddddddd:es', 'es', false, $1)", [lines("Hola", "El gato come.")]);
  const { videos } = (await whereSaid(ada, await save(ada, "es", "gato", null, "Un gato.")))!;
  assert.deepEqual(videos.map((v) => v.lines), [[{ at: 10, text: "El gato come.", from: 3, length: 4 }]]);
});

test("how much of a video is known shows only to whoever may see it", { skip }, async () => {
  const user = (id: string) => ({ id, languages });
  const videos = ["youtube:aaaaaaaaaaa", `media:${plex}:7`, "youtube:zzzzzzzzzzz", "nonsense"];
  assert.deepEqual(await sharesOf(user(ada), videos, []), {});
  await sayKnown(ada, "2", true);
  assert.deepEqual(await sharesOf(user(ada), videos, []), { "youtube:aaaaaaaaaaa": 25, [`media:${plex}:7`]: 75 });
  await sayKnown(ben, "2", true);
  assert.deepEqual(await sharesOf(user(ben), videos, [`media:${plex}:8`]), { "youtube:aaaaaaaaaaa": 25 });
  assert.deepEqual(await wanted(), []);
  assert.deepEqual(await sharesOf({ id: ada, languages: [{ ...languages[0]!, language: "es" }] }, videos, []), {});
});

test("a word is found in books, as far as somebody has read", { skip }, async () => {
  const id = (await query<{ id: string }>("INSERT INTO books (user_id, kind, title, language, pictures, letters, read_at) VALUES ($1, 'text', 'Night', 'ja', '[]', 30, now()) RETURNING id", [ben]))[0]!.id;
  const chapter = (number: number, title: string | null, read: string, ...texts: string[]) =>
    query("INSERT INTO book_chapters (media_key, book_id, number, title, lines, letters, read) VALUES ($1, $2, $3, $4, $5, 10, $6)", [`book:${id}:${number}`, id, number, title, JSON.stringify(texts.map((text) => ({ text }))), read]);
  await chapter(0, "First", "{[0,2)}", "雨だ。", "また雨が降る。猫だった。", "猫が食べた。");
  await chapter(1, null, "{}", "猫だ。");
  const cat = await save(ben, "ja", "猫", "ねこ", "猫だ。");
  const inBooks = async () => (await whereSaid(ben, cat))!.videos.filter((v) => v.written);
  assert.deepEqual(await inBooks(), []);
  assert.equal(await vocabulary(ben, { book: id, chapter: 0 }), null, "not listed yet");

  while (await prepareNextVocabulary());
  // Only the sentence, and nothing of what comes later in the book.
  assert.deepEqual(await inBooks(), [{ title: "First", series: "Night", url: `/read?b=${id}&ch=0`, written: true, times: 1, lines: [{ at: 1, text: "猫だった。", from: 0, length: 1 }] }]);
  await query("UPDATE book_chapters SET read = '{[0,9)}' WHERE book_id = $1", [id]);
  assert.deepEqual((await inBooks()).map((v) => [v.title, v.lines.map((l) => l.at)]).sort(), [["First", [1, 2]]], "the sentence it was saved from is left out");

  assert.deepEqual((await vocabulary(ben, { book: id, chapter: 0 }))!.map((w) => [w.word, w.known, w.spots]), [["雨", false, [0, 0, 1, 1, 2, 1]], ["猫", true, [1, 7, 1, 2, 0, 1]], ["降る", false, [1, 4, 2]], ["食べる", false, [2, 2, 3]]]);
  const asked = [`book:${id}`, `book:${id}:0`, `book:${id}:1`, `book:${id}:2`];
  assert.deepEqual(await sharesOf({ id: ben, languages }, asked, []), { [`book:${id}`]: 42, [`book:${id}:0`]: 33, [`book:${id}:1`]: 100 });
  assert.deepEqual([await sharesOf({ id: ada, languages }, asked, []), await vocabulary(ada, { book: id, chapter: 0 })], [{}, null], "not for anybody else");

  await query("DELETE FROM books WHERE id = $1", [id]);
  await forgetVocabularies();
  assert.equal((await query("SELECT 1 FROM vocabulary_words WHERE media_key LIKE 'book:%'")).length, 0);
});

test("missing transcripts are fetched one at a time, and YouTube's slowly", { skip }, async () => {
  await query("DELETE FROM entries");
  await query("INSERT INTO entries (user_id, category, title, source, occurred_at, seconds, language, media_ref, status) VALUES ($1, 'watching', 'Unsure', 'x', now(), 60, 'ja', '{\"youtube\": \"sssssssssss\"}', 'review'), ($1, 'watching', 'Not studied', 'x', now(), 60, 'fr', '{\"youtube\": \"ttttttttttt\"}', 'logged')", [ada]);
  for (const [i, id] of ["eeeeeeeeeee", "fffffffffff", "ggggggggggg", "aaaaaaaaaaa"].entries()) await watched(ada, "ja", id, { youtube: id }, null, i);
  await sharesOf({ id: ada, languages }, [], [`media:${plex}:8`]);
  await wantWatched();
  await wantWatched();
  assert.deepEqual(await wanted(), [`media:${plex}:8:ja`, "youtube:eeeeeeeeeee:ja", "youtube:fffffffffff:ja", "youtube:ggggggggggg:ja"]);

  const ytDlp = async (script: string) => { await writeFile(join(folder, "yt-dlp"), `#!/bin/sh\n${script}\n`); await chmod(join(folder, "yt-dlp"), 0o755); };
  await ytDlp(`echo '{"subtitles": {"ja": [{"ext": "json3", "url": "https://yt.test/captions"}]}}'`);
  globalThis.fetch = async () => Response.json({ events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "猫" }] }] });
  const now = Date.now(), left = () => query<{ key: string; tries: number }>("SELECT media_key AS key, tries FROM wanted_transcripts ORDER BY media_key").then((rows) => rows.map((r) => [r.key.split(":").slice(-2)[0], r.tries]));
  // The media server first. It is off, so that one waits for another time.
  await fetchNextWanted(now);
  assert.deepEqual(await left(), [["8", 1], ["eeeeeeeeeee", 0], ["fffffffffff", 0], ["ggggggggggg", 0]]);
  assert.equal(await fetchNextWanted(now), true);
  assert.equal((await query("SELECT 1 FROM transcripts WHERE media_key = 'youtube:eeeeeeeeeee:ja'")).length, 1);
  assert.equal(await fetchNextWanted(now + 60_000), false);
  assert.equal((await whereSaid(ada, await save(ada, "ja", "雨", "あめ", "")))!.waiting, 2);

  await ytDlp("echo 'ERROR: HTTP Error 429: Too Many Requests' >&2; exit 1");
  await fetchNextWanted(now + 5 * 60_000);
  assert.deepEqual(await left(), [["8", 1], ["fffffffffff", 1], ["ggggggggggg", 0]]);
  assert.equal(await fetchNextWanted(now + 0.9 * HOUR), false);
  await ytDlp("echo 'ERROR: Private video' >&2; exit 1");
  await fetchNextWanted(now + 1.2 * HOUR);
  const [gone] = await query<{ days: number }>("SELECT extract(day FROM retry_at - now())::int AS days FROM wanted_transcripts WHERE media_key = 'youtube:ggggggggggg:ja'");
  assert.ok(gone!.days >= 29);

  // What is no video is let go without asking, and nobody has to wait for it.
  await query("INSERT INTO wanted_transcripts (media_key, user_id) VALUES ('youtube:https://yt.test/x:ja', $1)", [ada]);
  await ytDlp("echo 'ERROR: HTTP Error 429: Too Many Requests' >&2; exit 1");
  const next = now + 24 * HOUR;
  assert.equal(await fetchNextWanted(next), true);
  assert.deepEqual((await left()).map(([id]) => id), ["8", "fffffffffff", "ggggggggggg"]);
  await query("INSERT INTO wanted_transcripts (media_key, user_id) VALUES ('youtube:hhhhhhhhhhh:ja', $1)", [ada]);
  assert.equal(await fetchNextWanted(next), true, "YouTube was not asked yet, so the next one is not held back");
  await query("DELETE FROM wanted_transcripts WHERE media_key = 'youtube:hhhhhhhhhhh:ja'");

  await query("DELETE FROM connections");
  await forgetWanted();
  assert.deepEqual(await wanted(), ["youtube:fffffffffff:ja", "youtube:ggggggggggg:ja"]);
  assert.equal(textKey(`media:${plex}:7`, "ja"), `media:${plex}:7:ja`);
});

test("saved words are found where they are, not where their letters are", { skip }, async () => {
  const more: typeof ENTRIES = [[21, ["外す"], ["はずす"], "v5s"], [22, ["為る"], ["する"], "vs-i"], [23, ["何か"], ["なにか", "なんか"], "pn"], [24, ["居る"], ["いる"], "v1"], [25, ["要る"], ["いる"], "v5r"], [26, ["旅行"], ["りょこう"], "n vs"], [27, ["何"], ["なに", "なん"], "pn"]];
  for (const [id, kanji, kana, pos] of more) {
    await query("INSERT INTO dictionary_entries (id, common, data) VALUES ($1, true, $2)", [id, JSON.stringify({ kanji, kana, senses: [{ pos: pos.split(" "), notes: id > 25 ? [] : ["uk"], glosses: ["x"] }] })]);
    for (const term of [...kanji, ...kana]) await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ($1, $2)", [term, id]);
  }
  const key = "youtube:iiiiiiiiiii:ja", text = { youtube: "iiiiiiiiiii" };
  await query("INSERT INTO transcripts (media_key, language, automatic, lines) VALUES ($1, 'ja', false, $2)", [key, lines("旅行も外していいよ", "何をしてるの", "猫がいるよ", "それはいらない", "あの、何かある？")]);
  const listed = Object.fromEntries((await vocabulary(ben, text))!.map((w) => [w.id, w.spots]));
  assert.deepEqual([listed[21], listed[22], listed[24], listed[25], listed[23]], [[0, 3, 3], [1, 2, 3], [2, 2, 2], [3, 3, 4], undefined]);
  await save(ben, "ja", "何か", "なにか、なんか", "");
  await save(ben, "ja", "為る", "する", "");
  assert.deepEqual(await savedBesides(ben, text), [{ id: 23, word: "何か", spots: [4, 3, 2] }], "する is in the list already, and not in 外して");
  assert.equal(await savedBesides(ben, { youtube: "zzzzzzzzzzz" }), null);

  // Lines that are kept nowhere have the same words at the same places.
  const read = ["旅行も外していいよ", "何をしてるの", "猫がいるよ", "それはいらない", "あの、何かある？"].map((text) => ({ text })), byId = (words: { id: number }[] | null) => words!.toSorted((a, b) => a.id - b.id);
  await sayKnown(ben, "26", true);
  assert.deepEqual(byId(await vocabularyIn(ben, read)), byId(await vocabulary(ben, text)));
  assert.deepEqual((await vocabularyIn(ben, read))!.filter((w) => w.known).map((w) => w.word), ["旅行", "猫"]);
  assert.deepEqual([await savedBesidesIn(ben, read), await savedBesidesIn(ben, [])], [await savedBesides(ben, text), []]);
});
