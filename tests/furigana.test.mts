import assert from "node:assert/strict";
import { test } from "node:test";
import { furigana, furiganaOf, spread } from "../lib/furigana";

const read = async (line: string) => (await furigana(line)).map(([at, length, kana]) => `${line.slice(at, at + length)} ${kana}`).join(", ");

test("kana goes over the kanji of a word only", () => {
  assert.deepEqual(spread("食べ物", "タベモノ"), [[0, 1, "た"], [2, 1, "もの"]]);
  assert.deepEqual(spread("お客様", "オキャクサマ", 3), [[4, 2, "きゃくさま"]]);
  assert.deepEqual(spread("ひらがな", "ヒラガナ"), []);
});

test("numbers are read by what they count", async () => {
  assert.equal(await read("木を一本と三本"), "木 き, 一 いっ, 本 ぽん, 三 さん, 本 ぼん");
  assert.equal(await read("3本と20日と4人"), "本 ぼん, 20日 はつか, 人 にん");
  assert.equal(await read("七時三十分"), "七 しち, 時 じ, 三十 さんじゅっ, 分 ぷん");
  assert.equal(await read("三百六十人"), "三百六十 さんびゃくろくじゅう, 人 にん");
  assert.equal(await read("一人で二日間"), "一人 ひとり, 二日間 ふつかかん");
  assert.equal(await read("何百回"), "何百 なんびゃっ, 回 かい");
});

test("one kanji is read by what stands next to it", async () => {
  assert.equal(await read("十分です"), "十分 じゅうぶん");
  assert.equal(await read("昨日車を買った"), "昨日 きのう, 車 くるま, 買 か");
  assert.equal(await read("何でも何か"), "何 なん, 何 なに");
  assert.equal(await read("世界中で仕事中"), "世界中 せかいじゅう, 仕事 しごと, 中 ちゅう");
  assert.equal(await read("田中君と君"), "田中 たなか, 君 くん, 君 きみ");
});

test("what nobody can tell gets no kana", async () => {
  assert.equal(await read("辛い"), "");
  assert.equal(await read("ひらがなだけ and English"), "");
});

test("a whole video keeps one answer for each line", async () => {
  const rubies = await furiganaOf([...Array<string>(60).fill("水"), "", "はい"]);
  assert.equal(rubies.length, 62);
  assert.deepEqual([rubies[59], rubies[60], rubies[61]], [[[0, 1, "みず"]], [], []]);
});

test("long lines let others in between as often as many short ones", async () => {
  const pauses = async (lines: string[]) => {
    let turns = 0, over = false;
    const count = () => { turns++; if (!over) setImmediate(count); };
    setImmediate(count);
    await furiganaOf(lines);
    over = true;
    return turns;
  };
  const long = Array<string>(20).fill("猫と水を見る。".repeat(75));
  assert.ok((await pauses(long)) >= 19);
  assert.ok((await pauses(Array<string>(500).fill("猫と水を見る。").concat(long))) >= 24);
});
