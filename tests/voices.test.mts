import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { commonsSearch, fitting, isNative, readCommons, searchFor } from "../lib/commons";
import { evenOut, Unusable } from "../lib/evenOut";
import { chooseOjad, ojadSound, readOjad } from "../lib/ojad";
import { filesFor, type Wanted } from "../lib/recordings";
import { placeFor } from "../lib/sources/ankiTemplates";
import { voicesOf } from "../lib/voiceCounts";
import { ojadPageOf, ojadRow } from "./voiceFixtures.mts";

const wanted = (language: string, word: string, reading = word): Wanted => ({ key: word, language, word, reading, form: "", entry: 1 });
const entry = (kanji: string[], kana: string[], pitch?: Record<string, number>) => ({ id: 1, common: true, data: { kanji, kana, pitch, senses: [] } });

test("a row of OJAD is read with every way to say it, and where the voice falls", () => {
  const [row] = readOjad(ojadPageOf(ojadRow(711, "読む・読みます", [["よむ", 1]], [["よみます", 3]])));
  assert.deepEqual(row, { word: "読む", forms: { "": [{ kana: "よむ", id: "711_1_1", fall: 1 }], masu: [{ kana: "よみます", id: "711_2_1", fall: 3 }] } });
  assert.throws(() => readOjad("<p>Closed for maintenance</p>"), /page of results/);
  assert.equal(ojadSound("711_2_1", "masu"), "https://www.gavo.t.u-tokyo.ac.jp/ojad/sound4/mp3/female/007/711_2_1_female.mp3");
  assert.equal(ojadSound("1711_1_1", ""), "https://www.gavo.t.u-tokyo.ac.jp/ojad/sound4/mp3/male/017/1711_1_1_male.mp3");
});

test("OJAD has to match in kanji and in kana", () => {
  const rows = readOjad(ojadPageOf(ojadRow(1, "入る・入ります", [["いる", 0]], [["いります", 3]]), ojadRow(2, "居る・居ます", [["いる", 0]], [["います", 2]]), ojadRow(3, "起きる・起きます", [["おきる", 0], ["おきる", 2]], [["おきます", 3]]), ojadRow(4, "もらう・もらいます", [["もらう", 0]], [["もらいます", 4]])));
  assert.equal(chooseOjad(rows, wanted("ja", "居る", "いる"), entry(["居る"], ["いる"]), false), "2_1_1");
  assert.equal(chooseOjad(rows, wanted("ja", "要る", "いる"), entry(["要る"], ["いる"]), false), null);
  assert.equal(chooseOjad(rows, wanted("ja", "入る", "はいる"), entry(["入る"], ["はいる"]), false), null);
  // Of two melodies, the one the dictionary shows.
  assert.equal(chooseOjad(rows, wanted("ja", "起きる", "おきる"), entry(["起きる"], ["おきる"], { おきる: 2 }), false), "3_1_2");
  assert.equal(chooseOjad(rows, wanted("ja", "起きる", "おきる"), entry(["起きる"], ["おきる"]), false), "3_1_1");
  assert.equal(chooseOjad(rows, { ...wanted("ja", "起きる", "おきる"), form: "masu" }, entry(["起きる"], ["おきる"]), false), "3_2_1");
  // In kana alone it can be any word that sounds like it.
  assert.equal(chooseOjad(rows, wanted("ja", "貰う", "もらう"), entry(["貰う"], ["もらう"]), false), null);
  assert.equal(chooseOjad(rows, wanted("ja", "貰う", "もらう"), entry(["貰う"], ["もらう"]), true), "4_1_1");
});

const page = (title: string, more: object = {}, content = "", extmetadata: Record<string, { value: string }> = {}) => ({
  title: `File:${title}`, imageinfo: [{ url: "https://upload.wikimedia.org/x/a.wav?utm=1", size: 9000, user: "Someone", extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, ...extmetadata }, ...more }], revisions: [{ slots: { main: { content } } }],
});
const libre = (speaker: string, word: string, gender = "female", more = "") => `{{Lingua Libre record\n | speaker = ${speaker}\n | speakerGender = ${gender}\n | author = [[User:${speaker}|${speaker}]]\n | transcription = ${word}\n${more}}}`;

test("a file on Commons counts only when its page and its name both say the same word", () => {
  const { files, pages } = readCommons({ query: { pages: [
    page("LL-Q188 (deu)-Ada-Haus.wav", {}, libre("Ada", "Haus")),
    page("LL-Q188 (deu)-Ada-Kurt-Schumacher-Haus.wav", {}, libre("Ada", "Kurt-Schumacher-Haus")),
    page("LL-Q188 (deu)-Ada-Maus.wav", {}, libre("Ada", "Haus")),
    page("LL-Q150 (fra)-Ada-Haus.wav", {}, libre("Ada", "Haus")),
    page("De-Haus.ogg", {}, "", { Categories: { value: "German pronunciation" }, Artist: { value: '<a href="//x">Jo &amp; Co</a>' } }),
    page("De-facto.ogg", {}, "", { Categories: { value: "Latin pronunciation" } }),
    page("De-Baum.ogg", { size: 9e7 }, "", { Categories: { value: "German pronunciation" } }),
    page("De-Tag.ogg", {}, "", { Categories: { value: "German pronunciation" }, LicenseShortName: { value: "" } }),
    page("De-Nacht.ogg", { url: "https://elsewhere.example/a.ogg" }, "", { Categories: { value: "German pronunciation" } }),
  ] } }, "de");
  assert.equal(pages, 9);
  assert.deepEqual(files.map((f) => [f.word, f.credit, f.url]), [["Haus", "Ada", "https://upload.wikimedia.org/x/a.wav"], ["Kurt-Schumacher-Haus", "Ada", "https://upload.wikimedia.org/x/a.wav"], ["Haus", "Jo & Co", "https://upload.wikimedia.org/x/a.wav"]]);
  assert.throws(() => readCommons({ warnings: { search: { warnings: "The regex search timed out, only partial results are available." } } }, "de"));
  assert.throws(() => readCommons({ error: { info: "no" } }, "de"));
});

test("a spelling read in more than one way needs a file that says which", () => {
  const { files } = readCommons({ query: { pages: [
    page("LL-Q5287 (jpn)-Ada-今日.wav", {}, libre("Ada", "今日")), page("LL-Q5287 (jpn)-Ben-今日（きょう）.wav", {}, libre("Ben", "今日（きょう）", "male")), page("LL-Q5287 (jpn)-Ben-今日（こんにち）.wav", {}, libre("Ben", "今日（こんにち）", "male")),
    page("LL-Q5287 (jpn)-Ada-水.wav", {}, libre("Ada", "水")), page("LL-Q5287 (jpn)-Ben-水.wav", {}, libre("Ben", "水", "male")),
  ] } }, "ja");
  assert.deepEqual(filesFor(wanted("ja", "今日", "きょう"), new Map([["今日", false]]), files).map((f) => f.note), ["きょう"]);
  assert.deepEqual(filesFor(wanted("ja", "水", "みず"), new Map([["水", true]]), files).map((f) => f.credit), ["Ben", "Ada"]);
  assert.deepEqual(filesFor(wanted("ja", "茶", "ちゃ"), new Map([["茶", true]]), files), []);
});

test("a search names each word to the letter and stays within what Commons takes", () => {
  assert.equal(searchFor(["aujourd'hui", "c.-à-d."], "fr"), "intitle:/^(LL-Q[0-9]+ \\(fra\\)-[^\\-]+|Fr)-(aujourd\\'hui|c\\.\\-à\\-d\\.)\\.(wav|ogg|oga|mp3|flac)$/");
  const lists = Array.from({ length: 60 }, (_, i) => [`wort${i}`]), n = fitting(lists, "de");
  assert.ok(n > 20 && n < 60 && searchFor(lists.slice(0, n).flat(), "de").length <= 300);
  assert.match(new URL(commonsSearch(["Haus"], "de")).hostname, /^commons\.wikimedia\.org$/);
});

test("somebody who is learning the language is no example for it", () => {
  const speaker = (babel: Record<string, string>, home = "commonswiki") => ({ query: { babel, globaluserinfo: { home } } });
  assert.equal(isNative(speaker({ en: "N", ja: "2" }), "ja"), false);
  assert.equal(isNative(speaker({ ja: "N", en: "3" }), "ja"), true);
  assert.equal(isNative(speaker({ en: "N" }), "ja"), false);
  assert.equal(isNative(speaker({}, "jawiki"), "ja"), true);
  assert.equal(isNative(speaker({}, "frwiki"), "ja"), false);
  assert.equal(isNative(speaker({}, "commonswiki"), "ja"), true);
  assert.equal(isNative({ query: { babel: [] } }, "ja"), true);
});

const card = (Front: string, Back: string) => ({ Card: { Front, Back } });
const fields = (values: Record<string, string>) => Object.entries(values).map(([name, value]) => ({ name, value }));

test("a recording goes where the answer is shown, and never where the question is", () => {
  const basic = { Front: "読む", Back: "to read" };
  assert.equal(placeFor(card("{{Front}}", "{{FrontSide}}<hr id=answer>{{Back}}"), fields(basic)), "Back");
  // With a card for each direction, every field is a question once.
  assert.equal(placeFor({ ...card("{{Front}}", "{{Back}}"), Reverse: { Front: "{{Back}}", Back: "{{Front}}" } }, fields(basic)), null);
  assert.equal(placeFor(card("{{Expression}}", "{{furigana:Reading}}<br>{{Meaning}}{{Word Audio}}"), fields({ Expression: "x", Reading: "x", Meaning: "x", "Word Audio": "" })), "Word Audio");
  assert.equal(placeFor(card("{{Expression}}", "{{furigana:Reading}}<br>{{Meaning}}{{VocabAudio}}"), fields({ Expression: "x", Reading: "x", Meaning: "x", VocabAudio: "something" })), "Reading");
  // Not shown at all, only through a filter, only inside of a tag, or part of whether there is a question.
  assert.equal(placeFor(card("{{Word}}", "{{Meaning}}"), fields({ Word: "x", Audio: "", Meaning: "x" })), "Meaning");
  assert.equal(placeFor(card("{{Word}}", "{{hint:Meaning}}<a href='{{Link}}'>x</a><script>var a = '{{Notes}}'</script>"), fields({ Word: "x", Meaning: "x", Link: "x", Notes: "x" })), null);
  assert.equal(placeFor(card("{{#Audio}}{{Word}}{{/Audio}}", "{{Audio}}{{Meaning}}"), fields({ Word: "x", Audio: "", Meaning: "x" })), "Meaning");
  // Conditions are followed as the card is filled in.
  assert.equal(placeFor(card("{{Word}}", "{{#Hint}}{{Audio}}{{/Hint}}{{Meaning}}"), fields({ Word: "x", Audio: "", Hint: "", Meaning: "x" })), "Meaning");
  assert.equal(placeFor(card("{{Word}}", "{{#Audio}}{{Audio}}{{/Audio}}{{Meaning}}"), fields({ Word: "x", Audio: "", Meaning: "x" })), "Audio");
  assert.equal(placeFor(card("{{Word}}", "{{Sentence}}{{Picture}}{{Extra}}"), fields({ Word: "x", Sentence: "x", Picture: "x", Extra: "" })), "Extra");
  assert.equal(placeFor(card("{{Word}}", "{{Sentence}}{{Picture}}"), fields({ Word: "x", Sentence: "x", Picture: "x" })), null);
});

test("a deck follows the one around it until it is changed itself", () => {
  const decks = ["A", "A::B", "A::B::C", "AB"].map((name) => ({ name, key: name.toLowerCase() }));
  const count = { cards: 10, done: 4, ours: 3, busy: false };
  const counts = { a: count, "a::b": { ...count, busy: true }, "a::b::c": count, ab: count };
  const of = (name: string, wanted: Record<string, boolean>, nested = true) => voicesOf(decks.find((d) => d.name === name)!, decks, { wanted, counts, looking: false }, nested);
  assert.deepEqual(of("A", { a: true }), { on: true, looking: false, cards: 30, done: 12, ours: 9, busy: true });
  assert.deepEqual(of("A", { a: true, "a::b": false }), { on: true, looking: false, cards: 10, done: 4, ours: 3, busy: false });
  assert.deepEqual(of("A::B::C", { a: true, "a::b": false }).on, false);
  assert.deepEqual(of("A", { "a::b::c": true }), { on: false, looking: false, cards: 20, done: 8, ours: 6, busy: true });
  assert.equal(of("AB", { a: true }).on, false);
  assert.equal(of("A::B", { a: true }, false).on, false);
});

const ffmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
test("words are made as loud as each other, without the silence around them", { skip: !ffmpeg && "ffmpeg is not installed." }, async () => {
  /** A tone in the middle of silence, as a WAV. */
  const tone = (volume: number, before: number, long: number, after: number) => {
    const rate = 16_000, samples = Int16Array.from({ length: (before + long + after) * rate }, (_, i) => (i >= before * rate && i < (before + long) * rate ? Math.sin(i / 8) * volume * 32_767 : 0));
    const head = Buffer.alloc(44);
    head.write("RIFF", 0); head.writeUInt32LE(36 + samples.byteLength, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
    head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(samples.byteLength, 40);
    return Buffer.concat([head, Buffer.from(samples.buffer)]);
  };
  const lengths: number[] = [];
  for (const [volume, before] of [[0.02, 2], [0.9, 0]] as const) {
    const mp3 = await evenOut(tone(volume, before, 0.6, 1), { title: "読む", artist: "Somebody" });
    assert.match(mp3.toString("latin1").slice(0, 3), /^ID3/);
    assert.ok(mp3.includes(Buffer.from("Somebody")) || mp3.includes(Buffer.from("Somebody", "utf16le")));
    lengths.push(mp3.length);
  }
  // At a fixed rate, as big means as long. Two seconds of silence would double it.
  assert.ok(Math.abs(lengths[0]! - lengths[1]!) < 500, lengths.join());
  await assert.rejects(evenOut(tone(0, 1, 1, 0), {}), Unusable);
  await assert.rejects(evenOut(tone(0.5, 0, 8, 0), {}), Unusable);
  await assert.rejects(evenOut(Buffer.from("#EXTM3U\n/etc/hosts\n"), {}), Unusable);
});
