import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { available, finish } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { saveWord } = await import("../lib/words");
const { fromPage, languageToStudy, linesSaying, settleSound, wordCard } = await import("../lib/wordCard");

describe("words looked up on other pages", () => {
  it("only looks up what is in a language somebody learns", () => {
    assert.equal(languageToStudy("食べたい", null, ["ja"]), "ja");
    assert.equal(languageToStudy("Hello", null, ["ja"]), null);
    assert.equal(languageToStudy("、それは", null, ["ja"]), null);
    assert.equal(languageToStudy("ーメン", null, ["ja"]), "ja");
    assert.equal(languageToStudy("Haus und Hof", "de", ["ja", "fr", "de"]), "de");
    assert.equal(languageToStudy("Haus und Hof", "en", ["ja", "fr", "de"]), "fr");
    // Kana further on settles what kanji alone leaves open, whatever the page says.
    assert.equal(languageToStudy("日本語の本", "zh", ["zh", "ja"]), "ja");
    assert.equal(languageToStudy("中国人民", "zh", ["ja", "zh"]), "zh");
    assert.equal(languageToStudy("Привет", null, ["de", "ru"]), "ru");
    assert.equal(languageToStudy("한국어", null, ["ko"]), "ko");
  });

  it("says which letters are worth asking about", async () => {
    const letters = async (...learned: string[]) => { const { letters: these } = await wordCard("", learned, { text: "", before: "", hint: null }); return (text: string) => new RegExp(`^(?:${these})`, "u").test(text); };
    const japanese = await letters("ja");
    assert.deepEqual(["食べる", "ーメン", "カフェ", "eat", "3", "。", "привет"].map(japanese), [true, true, true, false, false, false, false]);
    const both = await letters("de", "ru");
    assert.deepEqual(["Haus", "привет", "食べる"].map(both), [true, true, false]);
    assert.equal((await letters())("anything"), false);
  });

  it("takes the name of the site off the name of the page", () => {
    assert.equal(fromPage({ url: "https://tver.jp/episodes/1", page: "しろくまカフェ | TVer" }).title, "しろくまカフェ");
    assert.equal(fromPage({ url: "https://www.youtube.com/watch?v=1", page: "x", title: "動画" }).title, "動画");
  });

  it("finds the lines of a transcript that a caption shows", () => {
    const lines = [["そうですね。", 10, 12], ["日本では", 12, 14], ["恋人が大事。", 14, 16], ["そうですね。", 30, 32]].map(([text, start, end]) => ({ text, start, end }) as { text: string; start: number; end: number });
    assert.deepEqual(linesSaying(lines, "そうですね", 11), [0, 0]);
    assert.deepEqual(linesSaying(lines, "そうですね", 31), [3, 3]);
    assert.deepEqual(linesSaying(lines, "日本では 恋人が大事。", 15), [1, 2]);
    assert.deepEqual(linesSaying(lines, "恋人が", 15), [2, 2]);
    // Automatic captions roll: the line before stays, and the next one comes word by word.
    assert.deepEqual(linesSaying(lines, "日本では恋人", 14.5), [1, 2]);
    assert.equal(linesSaying(lines, "日本では", 200), null);
    assert.equal(linesSaying(lines, "全然違う", 12), null);
    assert.equal(linesSaying(lines, "...", 12), null);
  });
});

const ffmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
/** What a browser records, as the extension sends it. */
const recording = (source: string) => execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", source, "-t", "2", "-c:a", "libopus", "-f", "webm", "pipe:1"]).toString("base64");

describe("words saved from other pages", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let userId = "";
  before(async () => {
    await ready();
    userId = await auth.createAccount({ username: "Elsewhere", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
  });
  after(() => finish(() => pool().end()));
  const sound = async (id: string) => (await query<{ size: number | null; waits: boolean }>("SELECT (SELECT length(audio) FROM word_audio WHERE word_id = w.id) AS size, card_after IS NOT NULL AS waits FROM saved_words w WHERE id = $1", [id]))[0]!;

  it("says when there is no dictionary yet, and nothing about other languages", async () => {
    assert.deepEqual(await wordCard(userId, ["ja"], { text: "食べる", before: "", hint: null }).then(({ language, ready, results }) => ({ language, ready, results })), { language: "ja", ready: false, results: [] });
    assert.equal((await wordCard(userId, ["ja"], { text: "eat", before: "", hint: "en" })).language, null);
  });

  it("keeps a recording as the sound of the word, and holds the card back until then", { skip: !ffmpeg && "no ffmpeg here" }, async () => {
    const input = { language: "ja", word: "音", sentence: "音がする。", recording: recording("sine=frequency=440") };
    const id = await saveWord(userId, input);
    assert.deepEqual(await sound(id), { size: null, waits: true });
    await settleSound(id, input);
    const { size, waits } = await sound(id);
    assert.ok(size! > 1000);
    assert.equal(waits, false);
  });

  it("takes silence and broken recordings for none, so that the sentence is read aloud", { skip: !ffmpeg && "no ffmpeg here" }, async () => {
    for (const [word, bytes] of [["無音", recording("anullsrc=r=48000:cl=mono")], ["雑音", Buffer.from("not a recording").toString("base64")]] as const) {
      const input = { language: "ja", word, sentence: "", recording: bytes };
      const id = await saveWord(userId, input);
      await settleSound(id, input);
      assert.deepEqual(await sound(id), { size: null, waits: false });
    }
  });
});
