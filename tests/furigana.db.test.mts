import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { available, finish } from "./helpers.mts";

const { pool, query } = await import("../lib/db");
const { furigana, furiganaOf } = await import("../lib/furigana");

describe("furigana", { skip: !available && "no Postgres on localhost:5433" }, () => {
  before(async () => {
    // By last name, and by first name.
    const names: [name: string, reading: string, last: number, first: number][] = [
      ["田中", "たなか", 900, 0], ["岡本", "おかもと", 100, 0], ["優", "ゆう", 0, 40], ["優", "まさる", 0, 30], ["岡本優", "おかもとまさる", 0, 0],
      ["翔", "しょう", 0, 165], ["翔", "かける", 0, 40], ["翔", "つばさ", 0, 4], ["陽菜", "ひな", 0, 60], ["陽菜", "はるな", 0, 3],
      ["泉", "いずみ", 90, 2], ["泉", "せん", 0, 9], ["小山", "こやま", 60, 0], ["小山", "おやま", 20, 0], ["小山市", "おやまし", 0, 0], ["宇宙", "そら", 0, 3], ["教授", "のりさず", 0, 2], ["今", "こん", 40, 0], ["君", "きみ", 0, 40], ["夏", "なつ", 14, 9], ["夏", "か", 5, 0], ["陽子", "ようこ", 0, 280], ["一人", "かずと", 0, 9],
    ];
    await query("INSERT INTO dictionary_names (name, reading, person, people, given, longer) SELECT name, reading, true, last + first, first, 0 FROM unnest($1::text[], $2::text[], $3::int[], $4::int[]) AS t(name, reading, last, first)", [0, 1, 2, 3].map((i) => names.map((n) => n[i])));
    for (const [i, [term, kana]] of [["宇宙", "うちゅう"], ["一人", "ひとり"], ["泉", "いずみ"], ["教授", "きょうじゅ"], ["夏", "なつ"], ["今", "いま"], ["君", "きみ"], ["陽子", "ようし"]].entries()) {
      await query("INSERT INTO dictionary_entries (id, common, data) VALUES ($1, true, $2)", [i, { kana: [kana] }]);
      await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ($1, $2)", [term, i]);
    }
  });
  after(() => finish(() => pool().end()));

  const read = async (line: string) => (await furigana(line)).map(([at, length, kana]) => `${line.slice(at, at + length)} ${kana}`).join(", ");

  it("numbers are read by what they count", async () => {
    assert.equal(await read("木を一本と三本"), "木 き, 一 いっ, 本 ぽん, 三 さん, 本 ぼん");
    assert.equal(await read("3本と20日と4人"), "本 ぼん, 20日 はつか, 人 にん");
    assert.equal(await read("七時三十分"), "七 しち, 時 じ, 三十 さんじゅっ, 分 ぷん");
    assert.equal(await read("三百六十人"), "三百六十 さんびゃくろくじゅう, 人 にん");
    assert.equal(await read("一人で二日間"), "一人 ひとり, 二日間 ふつかかん");
    assert.equal(await read("何百回"), "何百 なんびゃっ, 回 かい");
  });

  it("one kanji is read by what stands next to it", async () => {
    assert.equal(await read("十分です"), "十分 じゅうぶん");
    assert.equal(await read("昨日車を買った"), "昨日 きのう, 車 くるま, 買 か");
    assert.equal(await read("何でも何か"), "何 なん, 何 なに");
    assert.equal(await read("世界中で仕事中"), "世界中 せかいじゅう, 仕事 しごと, 中 ちゅう");
    assert.equal(await read("田中君と君"), "田中 たなか, 君 くん, 君 きみ");
  });

  it("what nobody can tell gets no kana", async () => {
    assert.equal(await read("辛い"), "");
    assert.equal(await read("ひらがなだけ and English"), "");
  });

  it("a whole video keeps one answer for each line", async () => {
    const rubies = await furiganaOf([...Array<string>(60).fill("水"), "", "はい"]);
    assert.equal(rubies.length, 62);
    assert.deepEqual([rubies[59], rubies[60], rubies[61]], [[[0, 1, "みず"]], [], []]);
  });

  it("long lines let others in between as often as many short ones", async () => {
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

  const text = async (lines: string[], printed?: Parameters<typeof furiganaOf>[1]) => (await furiganaOf(lines, printed)).map((rubies, i) => rubies.map(([at, length, kana]) => `${lines[i]!.slice(at, at + length)} ${kana}`).join(", "));

  it("a name has kana only where nearly everybody called so is read that way", async () => {
    assert.equal(await read("田中さん"), "田中 たなか");
    assert.equal(await read("翔さん"), "", "しょう and かける");
    assert.equal(await read("斑目さん"), "", "only kuromoji knows it");
    // kuromoji takes it for ひ and さい.
    assert.equal(await read("陽菜さん"), "陽菜 ひな");
    // The last name of nearly all, but as a first name either.
    assert.equal(await read("泉さん"), "泉 いずみ");
    assert.equal(await read("田中泉です"), "田中 たなか");
    assert.equal(await read("翔三です"), "", "the end of a name is no number");
  });

  it("a name is read the same through a whole text, as the text says itself", async () => {
    assert.deepEqual(await text(["翔（かける）です", "翔さん"]), ["翔 かける", "翔 かける"]);
    assert.deepEqual(await text(["田中 翔（たなか かける）", "翔さん"]), ["田中 たなか, 翔 かける", "翔 かける"]);
    assert.deepEqual(await text(["翔（かける）", "翔（しょう）", "翔さん"]), ["", "", ""], "two people");
    // Somebody known by the full name.
    assert.deepEqual(await text(["岡本優です", "優さん", "岡本さん"]), ["岡本 おかもと, 優 まさる", "優 まさる", "岡本 おかもと"]);
    assert.equal(await read("優さん"), "");
  });

  it("a name is read as the book has printed it before", async () => {
    const line = "竈門炭治郎という", said = ["炭治郎さん"];
    assert.deepEqual(await text(said), [""]);
    assert.deepEqual(await text(said, [{ line, rubies: [[0, 2, "かまど"], [2, 3, "たんじろう"]] }]), ["炭治郎 たんじろう"]);
    assert.deepEqual(await text(said, [{ line: line.slice(2), rubies: [[0, 1, "たん"], [1, 1, "じ"], [2, 1, "ろう"]] }]), ["炭治郎 たんじろう"]);
    // Written for effect, and only there.
    assert.deepEqual(await text(["宇宙へ"], [{ line: "宇宙", rubies: [[0, 2, "そら"]] }]), ["宇宙 うちゅう"]);
  });

  it("a town is read by its whole name, and words stay words", async () => {
    assert.equal(await read("小山市から"), "小山 おやま, 市 し");
    assert.equal(await read("小山さん"), "");
    assert.equal(await read("一人で宇宙の泉へ"), "一人 ひとり, 宇宙 うちゅう, 泉 いずみ");
    assert.equal(await read("今君は"), "今 いま, 君 きみ");
    assert.equal(await read("田中教授は"), "田中 たなか, 教授 きょうじゅ");
    assert.equal(await read("いつも夏という"), "夏 なつ");
    assert.equal(await read("陽子が"), "", "a proton, and the name of very many");
  });
});
