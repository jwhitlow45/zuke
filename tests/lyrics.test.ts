import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidInput } from "../lib/entries";
import { bareTitle, chooseLyrics, readLrc, readPasted, songsNamed, writtenIn, type Named, type Shared } from "../lib/lyrics";

// Every line in here was made up for these tests. No real lyrics belong in this repository.
const JAPANESE = ["朝の駅で電車を待っている", "冷たい風が頬をなでる", "小さなかばんに本を一冊"];
const LATIN = ["asa no eki de densha wo matteiru", "tsumetai kaze ga hoho wo naderu", "chiisana kaban ni hon wo issatsu"];
const ENGLISH = ["I wait for the train at the station", "The cold wind is on my cheek", "And you have a book in your bag"];
const timed = (lines: string[], every = 5) => lines.map((text, i) => `[00:${String((i + 1) * every).padStart(2, "0")}.00] ${text}`).join("\n");

const song: Named = { title: "朝の駅", artists: ["みずいろバンド"], seconds: 60 };
const shared = (over: Partial<Shared> = {}): Shared => ({ trackName: "朝の駅", artistName: "みずいろバンド", duration: 60, plainLyrics: null, syncedLyrics: timed(JAPANESE), ...over });
const texts = (found: Shared[], of = song, language = "ja") => chooseLyrics(found, of, language)?.map((l) => l.text) ?? null;

describe("reading lyrics", () => {
  it("ends a line where the next begins, at a gap, or after a while", () => {
    assert.deepEqual(readLrc("[ar:みずいろバンド]\n[00:03.50] 朝の駅\n[00:06.00]\n[00:20.25]風が吹く\n[01:10.5]また会おう\n", 75), [
      { start: 3.5, end: 6, text: "朝の駅" }, { start: 20.25, end: 32.25, text: "風が吹く" }, { start: 70.5, end: 75, text: "また会おう" },
    ]);
  });
  it("puts a line with several times at each of them", () => {
    assert.deepEqual(readLrc("[00:10.00][00:30.00]もう一度\n[00:20.00]それから", 40).map((l) => [l.start, l.text]), [[10, "もう一度"], [20, "それから"], [30, "もう一度"]]);
  });
  it("reads the longest text quickly, whatever is in it", () => {
    const began = performance.now();
    for (const text of ["{\\p1", "[", "間奏", "[00:01]", "[00:01]あ\n"].map((part) => `${part.repeat(Math.floor(49_000 / part.length))}x`)) assert.throws(() => readPasted(text, ["ja", "ko", "zh"]), InvalidInput);
    assert.ok(performance.now() - began < 3000);
  });
  it("leaves out notes, credits, and what says that nobody sings", () => {
    const file = "[00:00.00] 作詞：だれか\n[00:01.00] 作曲・編曲: だれか\n[00:02.00] Lyrics by: Somebody\n[00:03.00] ♪\n[00:04.00] (間奏)\n[00:05.00] ♪ <00:05.10>朝の<00:05.60>駅 ♪\n[00:09.00] Instrumental";
    assert.deepEqual(readLrc(file, 20).map((l) => [l.start, l.end, l.text]), [[5, 9, "朝の駅"]]);
  });
});

describe("the language of lyrics", () => {
  it("tells a text from its transcription and its translation", () => {
    const [ja, latin, en] = [JAPANESE, LATIN, ENGLISH].map((l) => l.join("\n")) as [string, string, string];
    assert.ok(writtenIn("ja", ja) > 0.4);
    assert.deepEqual([writtenIn("ja", latin), writtenIn("ja", en), writtenIn("ko", ja), writtenIn("en", en), writtenIn("en", latin)], [0, 0, 0, 1, 0]);
    assert.deepEqual([writtenIn("es", "El tren llega tarde a la estación"), writtenIn("es", en), writtenIn("es", ja)], [1, 0, 0]);
    assert.ok(writtenIn("ko", "아침 역에서 기차를 기다린다") > 0.9);
    assert.ok(writtenIn("zh", "早上在车站等火车") > 0.9 && writtenIn("zh", ja) === 0);
  });
});

describe("choosing lyrics", () => {
  it("takes the ones in the song's own language, wherever they are in the list", () => {
    assert.deepEqual(texts([shared({ syncedLyrics: timed(LATIN) }), shared({ syncedLyrics: timed(ENGLISH) }), shared()]), JAPANESE);
    assert.equal(texts([shared({ syncedLyrics: timed(LATIN) })]), null);
  });
  it("wants the same recording, going by its length", () => {
    assert.equal(texts([shared({ duration: 82 })]), null);
    assert.deepEqual(texts([shared({ duration: 61.8, syncedLyrics: timed(["別の", "録音"]) }), shared({ duration: 60.2 })]), JAPANESE);
    assert.equal(texts([shared({ duration: Number.NaN })]), null);
  });
  it("passes over a record that is too long for a song", () => {
    const brackets = "(".repeat(200_000);
    assert.deepEqual(texts([shared({ trackName: brackets }), shared({ artistName: brackets }), shared({ syncedLyrics: `${timed(["別の", "歌詞"])}${brackets}` }), shared()]), JAPANESE);
  });
  it("takes an artist by either spelling, but a song by somebody else is another one", () => {
    assert.deepEqual(texts([shared({ artistName: "Mizuiro Band" })]), JAPANESE);
    assert.equal(texts([shared({ artistName: "Mizuiro Band", duration: 61.5 })]), null, "a name that proves nothing needs a closer length");
    assert.equal(texts([shared({ artistName: "ほかのひと" })]), null);
    assert.equal(texts([shared({ trackName: "夜の港", artistName: "みずいろバンド" })]), null);
    assert.equal(texts([shared({ trackName: "Night Harbor", artistName: "Mizuiro Band" })]), null, "neither name says anything");
  });
  it("knows a title by what stands in brackets", () => {
    assert.deepEqual(texts([shared({ trackName: "Morning Station (朝の駅)" })], { ...song, title: "朝の駅 (feat. だれか)" }), JAPANESE);
    assert.deepEqual(["朝の駅 - Remastered 2015", "朝の駅 (Live)", "Morning feat. Somebody", "朝の駅［TVサイズ］", "(仮)"].map(bareTitle), ["朝の駅", "朝の駅", "Morning", "朝の駅", "(仮)"]);
  });
  it("prefers lines with times, and takes them without when there are no others", () => {
    const plain = shared({ syncedLyrics: null, plainLyrics: `${JAPANESE.join("\n\n")}\n` });
    assert.deepEqual(chooseLyrics([plain, shared({ duration: 61.5 })], song, "ja")!.map((l) => l.start), [5, 10, 15]);
    assert.deepEqual(chooseLyrics([plain], song, "ja"), JAPANESE.map((text) => ({ start: 0, end: 0, text })));
    assert.equal(texts([shared({ syncedLyrics: null })]), null);
  });
  it("drops the second line where each is there twice, and keeps a line of English that stands alone", () => {
    const both = JAPANESE.map((text, i) => `[00:0${i * 3}.00]${text}\n[00:0${i * 3}.00]${LATIN[i]}`).join("\n");
    assert.deepEqual(texts([shared({ syncedLyrics: `${both}\n[00:20.00]Good morning` })]), [...JAPANESE, "Good morning"]);
  });
});

describe("pasted lyrics", () => {
  const read = (text: string, languages = ["ja"]) => { const { language, lines } = readPasted(text, languages); return [language, ...lines.map((l) => l.text)]; };
  const KOREAN = ["아침 역에서 기차를 기다린다", "차가운 바람이 뺨을 스친다"], SPANISH = ["El tren llega tarde a la estación", "Llevo un libro en la bolsa pequeña"];
  it("have times when they come from an LRC file, and none when they are plain text", () => {
    assert.deepEqual(readPasted(`[ar:みずいろバンド]\r\n${timed(JAPANESE).replaceAll("\n", "\r\n")}\r\n`, ["ja"]).lines, JAPANESE.map((text, i) => ({ start: (i + 1) * 5, end: i === 2 ? 27 : (i + 2) * 5, text })));
    const plain = `朝の駅\n作詞：だれか\n\n[Chorus]\n${JAPANESE.join("\n\n")}\nGood morning\n`;
    assert.deepEqual(readPasted(plain, ["ja"]).lines, ["朝の駅", ...JAPANESE, "Good morning"].map((text) => ({ start: 0, end: 0, text })));
    assert.deepEqual(readPasted(JAPANESE.map((l) => `[00:00.00]${l}`).join("\n"), ["ja"]).lines.map((l) => l.end), [0, 0, 0], "all at zero is no time at all");
  });
  it("end a row in any way there is, and hold no half of a letter", () => {
    assert.deepEqual(read(JAPANESE.join("\r")), ["ja", ...JAPANESE]);
    assert.deepEqual(read(JAPANESE.join("\u2028")), ["ja", ...JAPANESE]);
    assert.ok(readPasted(`朝の駅\ud83c\n冷たい風`, ["ja"]).lines.every((l) => l.text.isWellFormed()));
  });
  it("are in the first of the languages that they are written in", () => {
    assert.equal(read(KOREAN.join("\n"), ["ja", "ko"])[0], "ko");
    assert.equal(read(JAPANESE.join("\n"), ["ko", "ja"])[0], "ja");
    assert.equal(read(SPANISH.join("\n"), ["ja", "es"])[0], "es");
    assert.equal(read(ENGLISH.join("\n"), ["es", "en"])[0], "en");
  });
  it("are refused in any other language, without a word of what they say", () => {
    for (const text of [LATIN.join("\n"), ENGLISH.join("\n"), KOREAN.join("\n"), "https://example.com/a", "", "♪\n\n"]) assert.throws(() => read(text), { message: "That text is not written in Japanese." });
    assert.throws(() => read(LATIN.join("\n"), ["ja", "es"]), { message: "That text is not written in Japanese or Spanish." });
    assert.throws(() => read(JAPANESE.join("\n"), ["de", "es", "ko"]), { message: "That text is not written in German, Spanish, or Korean." });
  });
  it("keep the second line of each pair out when they have times", () => {
    assert.deepEqual(read(`${timed(JAPANESE)}\n${timed(LATIN)}`), ["ja", ...JAPANESE]);
  });
  it("are more than a title, and no whole book", () => {
    assert.throws(() => read("朝の駅"), /only one line/);
    assert.throws(() => read("朝の駅\n".repeat(1001)), /too long/);
    assert.throws(() => read("朝".repeat(50_001)), /too long/);
  });
});

describe("the song in a music video", () => {
  const named = (title: string, channel = "みずいろバンド") => songsNamed(title, channel).map((s) => [s.title, s.artists[0]]);
  it("is read from the usual kinds of titles", () => {
    assert.deepEqual(named("みずいろバンド「朝の駅」Official Music Video"), [["朝の駅", "みずいろバンド"]]);
    assert.deepEqual(named("みずいろバンド - 朝の駅 (Official Video)")[0], ["朝の駅", "みずいろバンド"]);
    assert.deepEqual(named("朝の駅 / みずいろバンド【MV】")[1], ["朝の駅", "みずいろバンド"]);
    assert.deepEqual(named("朝の駅", "みずいろバンド - Topic"), [["朝の駅", "みずいろバンド"]]);
    assert.deepEqual(named("【Official Audio】", "だれか"), []);
  });
  it("has a singer whose name is there twice under both names", () => {
    assert.deepEqual(songsNamed("水色 太郎  Taro Mizuiro - 朝の駅", "Taro Mizuiro 水色 太郎")[0], { title: "朝の駅", artists: ["水色 太郎", "Taro Mizuiro", "Taro Mizuiro", "水色 太郎"] });
  });
});
