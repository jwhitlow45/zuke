import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { gzipSync } from "node:zlib";
import { available, finish } from "./helpers.mts";

const { pool, query } = await import("../lib/db");
const { dictionaryOutdated, dictionaryReady, loadDictionary, lookupAt } = await import("../lib/dictionary");
const { sameWord } = await import("../lib/known");
const { cardMeaning, senseLabels } = await import("../lib/senses");

/** A spelling or reading as JMdict lists it: its tags after a colon, and what a reading goes with after an arrow. */
const form = (written: string) => {
  const [, text, tags, of] = /^([^:→]+)(?::([^→]+))?(?:→(.*))?$/.exec(written)!;
  return { text: text!, common: !tags, tags: tags?.split(",") ?? [], appliesToKanji: of === undefined ? ["*"] : of.split(",").filter(Boolean) };
};
type Meaning = { gloss: string; pos?: string[]; misc?: string[]; dialect?: string[]; kanji?: string[]; kana?: string[] };
/** An entry as jmdict-simplified has it. A gloss is divided by semicolons, and one that starts with "lit:" explains the image. */
const entry = (id: number, kanji: string[], kana: string[], ...senses: Meaning[]) => ({
  id: String(id), kanji: kanji.map(form), kana: kana.map(form),
  sense: senses.map((s) => ({
    partOfSpeech: s.pos ?? ["n"], misc: s.misc ?? [], info: [], dialect: s.dialect ?? [], appliesToKanji: s.kanji ?? ["*"], appliesToKana: s.kana ?? ["*"],
    gloss: s.gloss.split("; ").map((g) => ({ type: g.startsWith("lit:") ? "literal" : null, text: g.replace(/^lit:/, "") })),
  })),
});

const WORDS = [
  entry(1, ["東京"], ["とうきょう", "とうけい:ok"], { gloss: "Tokyo" }),
  entry(2, ["其れ:rK"], ["それ"], { gloss: "that", pos: ["pn"], misc: ["uk"] }),
  entry(3, ["猫舌"], ["ねこじた"], { gloss: "dislike of very hot food; lit:cat tongue" }),
  entry(4, ["自分"], ["じぶん"], { gloss: "oneself", pos: ["pn"] }, { gloss: "you", pos: ["pn"], dialect: ["ksb"] }),
  entry(5, ["町", "街"], ["まち"], { gloss: "town" }, { gloss: "downtown", kanji: ["街"] }),
  entry(6, ["今日"], ["きょう", "こんにち"], { gloss: "today" }, { gloss: "these days", kana: ["こんにち"] }),
  entry(7, ["鮪"], ["まぐろ", "マグロ→"], { gloss: "tuna", misc: ["uk"] }),
  entry(8, ["汁", "液"], ["しる→汁", "つゆ"], { gloss: "juice" }),
];
/** The loader takes a short file for a broken one. */
const filler = Array.from({ length: 100_000 }, (_, i) => entry(1000 + i, [], [`ぬ${i}`], { gloss: "x" }));

/** Answers as GitHub does, with a dictionary of these words. */
function release(tag: string, words: ReturnType<typeof entry>[]) {
  const file = gzipSync(`{"words":[\n${[...words, ...filler].map((w) => JSON.stringify(w)).join(",\n")}\n]}`);
  return (async (to: string) => (to === "file:" ? new Response(file) : Response.json({ tag_name: tag, assets: [{ name: "jmdict-eng-1.json.tgz", browser_download_url: "file:" }] }))) as typeof fetch;
}

describe("the Japanese dictionary", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const real = globalThis.fetch;
  before(async () => {
    globalThis.fetch = release("1", WORDS);
    await loadDictionary("ja", () => {});
  });
  after(async () => {
    globalThis.fetch = real;
    await finish(() => pool().end());
  });
  const tap = async (line: string, at = 0) => (await lookupAt(line.slice(at), line.slice(0, at), "ja")).results[0]!;
  const said = async (line: string, at = 0) => { const r = await tap(line, at); return `${r.word}/${r.reading ?? ""}: ${cardMeaning(r.senses).replaceAll("\n", " | ")}`; };

  it("shows spellings and readings hardly anybody uses only where the text has them", async () => {
    assert.equal(await said("東京は"), "東京/とうきょう: Tokyo");
    assert.equal(await said("とうけい"), "東京/とうけい: Tokyo");
    assert.equal(await said("それは"), "それ/: that");
    assert.equal(await said("其れは"), "其れ/それ: that");
    // Katakana is a way to write it, and not another reading.
    assert.equal(await said("マグロを食べる"), "鮪/まぐろ: tuna");
    // A reading that goes with another spelling only.
    assert.equal((await tap("液だ")).reading, "つゆ");
  });

  it("knows a word that was saved as a spelling no longer shown", async () => {
    const found = await tap("それは");
    assert.equal(sameWord({ word: "其れ", reading: "それ" }, found), true);
    assert.equal(sameWord({ word: "其れ", reading: "ほか" }, found), false);
    assert.equal(sameWord({ word: "東京", reading: "とうきょう、とうけい" }, await tap("東京は")), true);
  });

  it("says where a meaning is dialect, an image, or that of one spelling or reading", async () => {
    assert.equal(await said("自分で"), "自分/じぶん: oneself | you (Kansai dialect)");
    assert.deepEqual(senseLabels((await tap("自分で")).senses[1]!), ["pronoun", "Kansai dialect"]);
    assert.equal(await said("猫舌だ"), "猫舌/ねこじた: dislike of very hot food; literally: cat tongue");
    assert.equal(await said("町へ"), "町/まち: town");
    assert.equal(await said("街へ"), "街/まち: town | downtown");
    assert.equal(await said("まちへ"), "町/まち: town | downtown (only as 街)");
    assert.equal(await said("今日は"), "今日/きょう、こんにち: today | these days (only as こんにち)");
    assert.equal(await said("きょうは"), "今日/きょう: today");
  });

  it("is loaded again when an older version of Zuke stored it, and answers until then", async () => {
    assert.equal(await dictionaryOutdated("ja"), false);
    await query("UPDATE dictionary_versions SET loader = 1");
    assert.deepEqual([await dictionaryOutdated("ja"), await dictionaryReady("ja")], [true, true]);
    await query("UPDATE dictionary_entries SET data = data - 'odd' - 'readingOf' WHERE id = 1");
    assert.equal((await tap("東京は")).word, "東京");
  });
});
