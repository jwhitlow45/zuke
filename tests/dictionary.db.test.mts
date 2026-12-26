import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { gzipSync } from "node:zlib";
import { available, finish } from "./helpers.mts";

const { pool, query } = await import("../lib/db");
const { dictionaryOutdated, dictionaryReady, loadDictionary, lookupAt } = await import("../lib/dictionary");
const { sameWord } = await import("../lib/known");
const { updateNextDictionary } = await import("../lib/dictionaryUpdates");
const { loadNames, namesOutdated } = await import("../lib/names");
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
  entry(20, ["兎"], ["うさぎ", "う"], { gloss: "rabbit", misc: ["uk"] }),
  entry(21, [], ["ううん", "うーん"], { gloss: "hmm", pos: ["int"] }),
  entry(22, ["君"], ["くん"], { gloss: "Mr", pos: ["suf"], misc: ["uk"] }),
  entry(23, ["句"], ["く"], { gloss: "phrase" }),
  entry(24, ["凄い"], ["すごい", "すごーい"], { gloss: "amazing", pos: ["adj-i"], misc: ["uk"] }),
  entry(25, ["知る"], ["しる"], { gloss: "to know", pos: ["v5r"] }),
  entry(26, [], ["あっ", "あ", "あー"], { gloss: "ah", pos: ["int"] }),
  entry(27, [], ["そう"], { gloss: "so", pos: ["adv"] }),
  entry(28, ["麻生"], ["あそう"], { gloss: "field of hemp" }),
  entry(29, [], ["って"], { gloss: "they say", pos: ["prt"] }),
  entry(30, ["脛"], ["すね"], { gloss: "shin" }),
  entry(31, [], ["っす", "す"], { gloss: "is", pos: ["aux-v", "cop"] }),
  entry(32, [], ["すか"], { gloss: "let-down" }),
  entry(33, ["方"], ["ほう"], { gloss: "direction" }),
  entry(34, [], ["ほう"], { gloss: "oh", pos: ["int"] }),
  entry(35, ["あん摩"], ["あんま"], { gloss: "massage" }),
  entry(36, [], ["あんま"], { gloss: "not very", pos: ["adv"] }),
  entry(37, ["一家"], ["いっか"], { gloss: "family" }),
  entry(38, ["良い"], ["よい", "いい"], { gloss: "good", pos: ["adj-i"], misc: ["uk"] }),
  entry(39, ["割る"], ["わる"], { gloss: "to divide", pos: ["v5r"] }),
  entry(40, ["悪"], ["わる", "ワル→"], { gloss: "bad guy" }),
  entry(41, ["爆散"], ["ばくさん"], { gloss: "bursting" }),
  entry(42, ["殊に"], ["ことに"], { gloss: "especially", pos: ["adv"] }),
  entry(43, ["事"], ["こと"], { gloss: "thing", misc: ["uk"] }),
  entry(44, ["難題"], ["なんだい"], { gloss: "difficult problem" }),
  entry(45, ["何"], ["なん"], { gloss: "what", pos: ["pn"] }),
  entry(46, ["去る"], ["さる"], { gloss: "to leave", pos: ["v5r"] }),
  entry(47, [], ["さん"], { gloss: "Mr or Ms", pos: ["suf"] }),
  entry(48, ["半田"], ["はんだ"], { gloss: "solder" }),
  entry(49, ["守衛"], ["しゅえい"], { gloss: "(security) guard" }),
  entry(50, ["森"], ["もり"], { gloss: "forest" }),
  entry(51, ["母"], ["はは"], { gloss: "mother" }),
  entry(52, ["お母さん"], ["おかあさん"], { gloss: "mother" }),
  entry(53, [], ["ラマ"], { gloss: "llama" }),
  entry(54, [], ["フリー"], { gloss: "free", pos: ["adj-na"] }),
  entry(55, ["武し"], ["たけし"], { gloss: "brave", pos: ["adj-ku"], misc: ["arch"] }),
  entry(56, ["野菜"], ["やさい"], { gloss: "vegetable" }),
  entry(57, ["翔る"], ["かける"], { gloss: "to fly", pos: ["v1"] }),
  entry(58, ["陽子"], ["ようし"], { gloss: "proton" }),
  entry(60, ["各駅:x"], ["かくえき:x"], { gloss: "every station" }),
  entry(61, ["各駅停車:x"], ["かくえきていしゃ:x"], { gloss: "local train" }),
  entry(62, ["高い"], ["たかい"], { gloss: "high", pos: ["adj-i"] }),
  entry(63, ["高"], ["たか"], { gloss: "quantity" }),
  entry(64, ["高さ"], ["たかさ"], { gloss: "height" }),
  entry(65, ["飲む"], ["のむ"], { gloss: "to drink", pos: ["v5m"] }),
  entry(66, ["飲み会"], ["のみかい"], { gloss: "drinking party" }),
  entry(67, ["神"], ["かみ"], { gloss: "god" }),
  entry(68, ["神々:x"], ["かみがみ:x"], { gloss: "gods" }),
  entry(69, ["気持ち"], ["きもち"], { gloss: "feeling" }),
  entry(70, ["気持ち悪い"], ["きもちわるい"], { gloss: "unpleasant", pos: ["exp", "adj-i"] }),
  entry(71, ["告る:x"], ["こくる:x"], { gloss: "to confess one's love", pos: ["v5r"] }),
  entry(72, ["お会計:x"], ["おかいけい:x"], { gloss: "bill" }),
  entry(73, ["鍵"], ["かぎ"], { gloss: "key" }),
  entry(74, ["鍵開け:x"], ["かぎあけ:x"], { gloss: "lock-picking" }),
  entry(75, ["上"], ["うえ"], { gloss: "above" }),
  entry(76, ["上から目線:x"], ["うえからめせん:x"], { gloss: "condescension", pos: ["exp", "n"] }),
  entry(77, ["別に"], ["べつに"], { gloss: "not particularly", pos: ["adv"] }),
  entry(78, ["別"], ["べつ"], { gloss: "distinction" }),
  entry(79, ["お風呂"], ["おふろ"], { gloss: "bath" }),
  entry(80, ["お風呂に入る:x"], ["おふろにはいる:x"], { gloss: "to take a bath", pos: ["exp", "v5r"] }),
  entry(81, ["中"], ["なか"], { gloss: "inside" }),
  entry(82, ["中英語:x"], ["ちゅうえいご:x"], { gloss: "Middle English" }),
  entry(83, ["朝"], ["あさ"], { gloss: "morning" }),
  entry(84, ["朝起き:x"], ["あさおき:x"], { gloss: "early rising", pos: ["n", "vs"] }),
  entry(85, ["前"], ["まえ"], { gloss: "before" }),
  entry(86, ["前彼:x"], ["まえかれ:x"], { gloss: "former boyfriend" }),
  entry(87, ["薄い"], ["うすい"], { gloss: "thin", pos: ["adj-i"] }),
  entry(88, ["薄い本:x"], ["うすいほん:x"], { gloss: "fan comic", pos: ["exp", "n"] }),
  entry(89, ["試み"], ["こころみ"], { gloss: "attempt" }),
  entry(90, ["試みに:x"], ["こころみに:x"], { gloss: "as a test", pos: ["adv"] }),
  entry(91, ["酒"], ["さけ"], { gloss: "alcohol" }),
  entry(92, ["酒飲み:x"], ["さけのみ:x"], { gloss: "drunkard" }),
  entry(93, ["為る:rK"], ["する"], { gloss: "to do", pos: ["vs-i"] }),
  entry(94, ["安定"], ["あんてい"], { gloss: "stability", pos: ["n", "vs", "vi"] }),
  // With JMdict's own numbers, which is what accents go by.
  entry(1476410, ["箸"], ["はし"], { gloss: "chopsticks" }),
  entry(1358280, ["食べる"], ["たべる"], { gloss: "to eat", pos: ["v1"] }),
  entry(1628530, ["此れ:rK"], ["これ"], { gloss: "this", pos: ["pn"] }),
];
/** The loader takes a short file for a broken one. */
const filler = Array.from({ length: 100_000 }, (_, i) => entry(1000 + i, [], [`ぬ${i}`], { gloss: "x" }));

const nameEntry = (name: string, reading: string, type: string, i: number) => ({ id: String(i), kanji: [{ text: name }], kana: [{ text: reading, appliesToKanji: ["*"] }], translation: [{ type: [type] }] });
const NAMES = [
  ["種崎", "たねざき", "surname"], ["守衛", "もりえ", "surname"], ["鬼太郎", "おにたろう", "masc"], ["鬼太郎", "きたろう", "masc"],
  ["上田", "ういるそん", "surname"], ["上田", "うえだ", "surname"], ["上田", "かな", "surname"], ["一郎", "いちろう", "masc"], ["上田一郎", "うえだいちろう", "person"],
  ["中島", "なかしま", "surname"], ["中島", "なかじま", "surname"], ["中島", "ながじま", "place"], ["中島一郎", "なかしまいちろう", "person"], ["中島一郎", "なかじまいちろう", "person"],
  ["新宿", "あらじゅく", "place"], ["新宿", "しんじゅく", "place"], ["新宿", "にいじゅく", "place"], ["新宿区", "しんじゅくく", "place"], ["新宿駅", "しんじゅくえき", "station"], ["新宿町", "しんじゅくちょう", "place"],
  ["斑目", "はんもく", "surname"], ["斑目", "まだらめ", "surname"], ["斑目", "まだめ", "surname"], ["斑目一郎", "まだらめいちろう", "person"], ["斑目", "いかるがめ", "surname"],
  ["一王子", "いちおうじ", "surname"], ["日後", "ひご", "surname"],
].map(([name, reading, type], i) => nameEntry(name!, reading!, type!, i));

/** Answers as GitHub does, with a dictionary of these words and the names above. A broken one no longer says which words are common. */
function release(tag: string, words: ReturnType<typeof entry>[], broken = false) {
  const file = (key: string, all: object[]) => gzipSync(`{"${key}":[\n${all.map((w) => JSON.stringify(w)).join(",\n")}\n]}`);
  const files: Record<string, () => Buffer> = {
    "words:": () => file("words", [...words, ...(broken ? filler.map((w) => ({ ...w, kana: w.kana.map((k) => ({ ...k, common: false })) })) : filler)]),
    "names:": () => file("words", [...NAMES, ...filler.map((_, i) => nameEntry(`塗${i}`, "ぬ", "place", 1000 + i))]),
  };
  const assets = [{ name: "jmdict-eng-1.json.tgz", browser_download_url: "words:" }, { name: "jmnedict-all-1.json.tgz", browser_download_url: "names:" }];
  return (async (to: string) => (files[to] ? new Response(new Uint8Array(files[to]())) : Response.json({ tag_name: tag, assets }))) as typeof fetch;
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

  it("knows the accent of a word in the dictionary form, and only where it is certain", async () => {
    assert.deepEqual((await tap("箸で")).pitch, { はし: 1 });
    assert.deepEqual((await tap("食べたい")).pitch, { たべる: 2 });
    const { word, reading, pitch } = await tap("これは");
    assert.deepEqual([word, reading, pitch], ["これ", null, { これ: 0 }]);
    assert.equal((await tap("東京は")).pitch, undefined);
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

  it("reads through a wave that draws a word out, and says where it is as written", async () => {
    const where = async (line: string, at: number) => { const r = await tap(line, at); return [r.word, r.matched, r.back ?? 0]; };
    assert.deepEqual(await where("う~ん、そう", 0), ["ううん", "う~ん", 0]);
    assert.deepEqual(await where("う〜ん、そう", 2), ["ううん", "う〜ん", 2]);
    assert.deepEqual(await where("パンダく～～ん！", 3), ["君", "く~~ん", 0]);
    assert.deepEqual(await where("これすご~い！", 4), ["凄い", "すご~い", 2]);
    assert.deepEqual(await where("知らな~い", 0), ["知る", "知らな~い", 0]);
    // A pause between two words is not one, and what is quoted starts after it.
    assert.deepEqual(await where("あ~そうなんだ", 0), ["あっ", "あ", 0]);
    assert.deepEqual(await where("あ~そうなんだ", 2), ["そう", "そう", 0]);
    assert.deepEqual(await where("すごい~って言う", 4), ["って", "って", 0]);
  });

  it("does not take what is said quickly for another word", async () => {
    assert.equal(await said("魚は難しいすね。", 5), "っす/: is");
    assert.equal(await said("行くすか？", 2), "っす/: is");
    assert.equal(await said("痛いすねを", 2), "脛/すね: shin");
    assert.equal(await said("ほう。それは"), "ほう/: oh");
    assert.equal(await said("このほうが", 2), "方/ほう: direction");
    assert.equal(await said("あんま食べない"), "あんま/: not very");
    assert.equal(await said("これでいっか。", 3), "良い/いい: good");
    assert.equal(await said("山田の一家は", 3), "一家/いっか: family");
    assert.equal(await said("ワルに憧れる"), "悪/わる: bad guy");
    assert.equal(await said("不思議なことに気づいた", 4), "事/こと: thing");
    assert.equal(await said("なんだい？"), "何/なん: what");
    assert.equal(await said("鳥山さんなら", 2), "さん/: Mr or Ms");
    assert.deepEqual((await lookupAt("バクさん", "", "ja")).results.map((r) => r.word), []);
  });

  it("finds a word that kuromoji takes apart, and not two words that only meet", async () => {
    assert.equal(await said("これは各駅停車です", 3), "各駅停車/かくえきていしゃ: local train");
    assert.equal(await said("各駅に止まる"), "各駅/かくえき: every station");
    assert.equal(await said("高さは"), "高さ/たかさ: height");
    assert.equal(await said("飲み会が"), "飲み会/のみかい: drinking party");
    assert.equal(await said("神々の"), "神々/かみがみ: gods");
    assert.equal(await said("気持ち悪かった"), "気持ち悪い/きもちわるい: unpleasant");
    assert.equal(await said("告るわ"), "告る/こくる: to confess one's love");
    assert.equal(await said("お会計してください"), "お会計/おかいけい: bill");
    assert.equal(await said("鍵開けの専門家"), "鍵開け/かぎあけ: lock-picking");
    assert.equal(await said("上から目線だ"), "上から目線/うえからめせん: condescension");
    assert.equal(await said("別に平気"), "別に/べつに: not particularly");
    assert.deepEqual((await lookupAt("風呂に入る", "お", "ja")).results.slice(0, 2).map((r) => r.word), ["お風呂に入る", "お風呂"]);

    assert.equal(await said("シェアハウスの中英語に", 7), "中/なか: inside");
    assert.equal(await said("朝起きて"), "朝/あさ: morning");
    assert.equal(await said("この前彼に会った", 2), "前/まえ: before");
    assert.equal(await said("この薄い本は", 2), "薄い/うすい: thin");
    assert.equal(await said("その試みに成功した", 2), "試み/こころみ: attempt");
    assert.equal(await said("種類別に分ける", 2), "別/べつ: distinction");
    assert.equal(await said("酒飲みたい"), "酒/さけ: alcohol");
    assert.equal(await said("安定した"), "安定/あんてい: stability");
  });

  it("says that a word is likely a name, without what it is not", async () => {
    const about = async (line: string, at = 0) => {
      const { name, results } = await lookupAt(line.slice(at), line.slice(0, at), "ja");
      return [name ? [name.matched, name.back ?? 0].join("/") : null, results[0]?.word ?? null];
    };
    assert.deepEqual(await about("鳥山が言う"), ["鳥山/0", null]);
    assert.deepEqual(await about("半田さんの"), ["半田/0", null]);
    assert.deepEqual(await about("ねえ半田さんの", 3), ["半田/1", null]);
    assert.deepEqual(await about("岡本信彦さん"), ["岡本/0", null]);
    assert.deepEqual(await about("たけしっていう"), ["たけし/0", null]);
    assert.deepEqual(await about("フリーレン様", 3), ["フリーレン/3", null]);
    // Both, where the word can be what was meant.
    assert.deepEqual(await about("守衛さんが"), ["守衛/0", "守衛"]);
    assert.deepEqual(await about("森さんは"), ["森/0", "森"]);
    assert.deepEqual(await about("翔くんと"), ["翔/0", null]);
    // And only the word where it is no name, or not for certain where it ends.
    assert.deepEqual(await about("半田で付ける"), [null, "半田"]);
    assert.deepEqual(await about("お母さんは", 1), [null, "お母さん"]);
    assert.deepEqual(await about("ラマさんが"), [null, "ラマ"]);
    assert.deepEqual(await about("春野菜も"), [null, null]);
  });

  it("says how a name is read as far as that is known", async () => {
    const read = async (line: string, at = 0) => { const { name } = await lookupAt(line.slice(at), line.slice(0, at), "ja"); return name && `${name.matched}: ${name.sure ? "" : "maybe "}${name.readings?.join(", ")}`; };
    assert.equal(await read("種崎さん"), "種崎: maybe たねざき", "without the lists there is only what kuromoji says");
    assert.equal(await namesOutdated(), true);
    await loadNames(() => {});
    assert.equal(await namesOutdated(), false);
    assert.equal(await read("種崎さん"), "種崎: たねざき");
    assert.equal(await read("守衛さんが"), "守衛: もりえ");
    // As kuromoji reads it, and the only other way.
    assert.equal(await read("鬼太郎が"), "鬼太郎: maybe おにたろう, きたろう");
    // As known people are called, not whatever else is listed.
    assert.equal(await read("上田さん"), "上田: うえだ");
    assert.equal(await read("中島さん"), "中島: maybe なかじま, なかしま");
    assert.equal(await read("新宿から"), "新宿: しんじゅく");
    assert.equal(await read("種さん"), "種: maybe たね");
    // Both are listed, but one is a word and the other mostly somebody.
    const { name, results } = await lookupAt("陽子が", "", "ja");
    assert.deepEqual([name?.readings?.[0], name?.sure, results[0]?.word], ["ようこ", false, "陽子"]);
  });

  it("puts together a name that was taken apart, before a title or where captions say who speaks", async () => {
    const about = async (line: string, at: number) => { const { name, results } = await lookupAt(line.slice(at), line.slice(0, at), "ja"); return name ? [name.matched, name.back ?? 0, name.readings?.join(), results.length] : null; };
    assert.deepEqual(await about("(斑目 穣)どうも", 1), ["斑目", 0, "まだらめ", 0]);
    assert.deepEqual(await about("(斑目 穣)どうも", 2), ["斑目", 1, "まだらめ", 0]);
    assert.equal(await about("7日後には", 1), null);
    assert.equal(await about("第一王子様の", 1), null);
  });

  it("is loaded again when an older version of Zuke stored it, and answers until then", async () => {
    assert.equal(await dictionaryOutdated("ja"), false);
    await query("UPDATE dictionary_versions SET loader = 1");
    assert.deepEqual([await dictionaryOutdated("ja"), await dictionaryReady("ja")], [true, true]);
    await query("UPDATE dictionary_entries SET data = data - 'odd' - 'readingOf' WHERE id = 1");
    assert.equal((await tap("東京は")).word, "東京");
  });

  it("is replaced once a week, at night, by a newer version that has about as much in it", async () => {
    await query("UPDATE dictionary_versions SET loader = 2 WHERE language = 'ja'");
    const [user] = await query<{ id: string }>("INSERT INTO users (username, password_hash, is_admin, timezone) VALUES ('reader', 'x', true, 'Asia/Tokyo') RETURNING id");
    await query("INSERT INTO user_languages (user_id, language) VALUES ($1, 'ja')", [user!.id]);
    await query("UPDATE dictionary_versions SET checked_at = '2027-01-01T18:00Z'");
    const asked: string[] = [];
    const online = (answers: typeof fetch) => { globalThis.fetch = (async (to: string) => { asked.push(to.split("/").at(-1)!); return answers(to); }) as typeof fetch; };
    const look = async (at: string) => { asked.length = 0; await updateNextDictionary(() => {}, new Date(at)); return asked.join(); };
    const version = async () => (await query<{ version: string }>("SELECT version FROM dictionary_versions WHERE language = 'ja'"))[0]!.version;

    const changed = WORDS.map((w) => (w.id === "1" ? entry(1, ["東京"], ["とうきょう"], { gloss: "Tokyo, the capital" }) : w));
    online(release("2", changed));
    assert.equal(await look("2027-01-08T10:00Z"), "", "in the evening it can wait");
    assert.equal(await look("2027-01-05T18:00Z"), "", "too soon");
    assert.equal(await look("2027-01-08T18:00Z"), "latest,latest,words:");
    assert.equal(await said("東京は"), "東京/とうきょう: Tokyo, the capital");
    assert.equal(await look("2027-01-08T18:01Z"), "latest,latest,names:");
    assert.equal(await look("2027-01-08T18:02Z"), "", "both are done for the week");

    await query("UPDATE dictionary_versions SET checked_at = '2027-01-08T18:00Z'");
    assert.equal(await look("2027-01-15T18:00Z"), "latest", "there is nothing newer");
    await query("UPDATE dictionary_versions SET checked_at = '2027-01-08T18:00Z' WHERE language = 'ja'");
    online(release("3", WORDS.slice(0, 5), true));
    await assert.rejects(look("2027-01-15T18:00Z"), /far less in it/);
    assert.equal(await version(), "2");
    assert.equal(await said("東京は"), "東京/とうきょう: Tokyo, the capital", "the old one stays");
    assert.equal(await look("2027-01-15T18:01Z"), "latest,latest,names:", "it is not tried again the same night");
  });
});
