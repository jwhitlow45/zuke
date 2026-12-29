import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeSubtitles, lineAt, plainText, readSubtitles, writeSrt } from "../lib/subtitles";

test("the line to show, when some run over others", () => {
  const line = (start: number, end: number) => ({ start, end, text: "x" });
  const at = (lines: ReturnType<typeof line>[], ...moments: number[]) => moments.map((t) => lineAt(lines, t));
  // A sign in the middle of a long line.
  assert.deepEqual(at([line(1, 30), line(4, 5)], 0.5, 1, 4.5, 5.5, 20, 30.5, 32), [-1, 0, 1, 0, 0, 0, -1]);
  // One after another, with a pause. The last one stays up a moment longer.
  assert.deepEqual(at([line(1, 2), line(6, 8)], 1.5, 2.5, 3.5, 5.9, 8.9, 9.1), [0, 0, -1, 1, 1, -1]);
  // A watermark for the whole film does not fill every silence.
  assert.deepEqual(at([line(0, 7200), ...Array.from({ length: 20 }, (_, i) => line(10 + i * 5, 12 + i * 5))], 5, 104, 106, 109), [0, -1, 20, -1]);
  assert.deepEqual(at([], 1), [-1]);
});

test("lines written as a file read the same, moved by hand and without what then is before the start", () => {
  const lines = [{ start: 1, end: 2, text: "ひとつ" }, { start: 3.5, end: 3661.25, text: "ふたつ\n\nみっつ" }, { start: 3700, end: 3701, text: " " }];
  assert.equal(writeSrt(lines), "1\n00:00:01,000 --> 00:00:02,000\nひとつ\n\n2\n00:00:03,500 --> 01:01:01,250\nふたつ\nみっつ\n");
  assert.deepEqual(readSubtitles(writeSrt(lines, -3)).map((l) => [l.start, l.end]), [[0.5, 3658.25]]);
});

test("only real tags are taken out of a line", () => {
  assert.deepEqual(["5 < 6 and 7 > 2", "I <3 you >.<", "<<ナレーター>>こんにちは", "<もしもし>", "a <- b -> c"].map(plainText), ["5 < 6 and 7 > 2", "I <3 you >.<", "<<ナレーター>>こんにちは", "<もしもし>", "a <- b -> c"]);
  assert.deepEqual(
    ['<font color="#fff">白</font>い', "<c.yellow>hey</c> <00:00:01.500>you", "<v Aki>やあ</v>", "<01:02:03.004>x", "one<br>two<BR/>three", "<i>x</i>"].map(plainText),
    ["白い", "hey you", "やあ", "x", "one two three", "x"],
  );
});

test("styles and the shapes drawn with them are not part of the line", () => {
  assert.deepEqual(
    ["{\\an8}上の\\N字幕", "{\\p1}m 0 0 l 10 0{\\p0}看板", "前{\\pos(1,2)\\p2}m 0 0{\\bord2}l 1 1{\\p0\\i1}後{\\i0}", "{\\p1}m 0 0 l 10 0", "看板{\\p1}m 0{\\p0\\p1}m 1", "a } b { c"].map(plainText),
    ["上の 字幕", "看板", "前後", "", "看板", "a } b { c"],
  );
});

test("a long line of nothing but the beginnings of styles is read quickly", () => {
  const began = performance.now();
  for (const text of ["{\\p1".repeat(100_000), "{".repeat(500_000), "{\\p1}{".repeat(100_000)]) readSubtitles(`1\n00:00:01,000 --> 00:00:02,000\n${text}\n`);
  readSubtitles(`${"1".repeat(500_000)} --> 00:00:02,000\nx\n`);
  assert.ok(performance.now() - began < 2000);
});

test("the reading beside a word is not part of the line", () => {
  assert.equal(plainText("<ruby>漢字<rt>かんじ</rt></ruby>を<ruby>読<rp>(</rp><rt>よ</rt><rp>)</rp></ruby>む"), "漢字を読む");
  // The end of the reading may be left out at the end of the word.
  assert.equal(plainText("<ruby>漢字<rt>かんじ</ruby>を"), "漢字を");
  assert.equal(plainText("start <rt>left open"), "start left open");
});

test("files in older encodings, by the language they are known to be in", () => {
  const files: [language: string, text: string, saved: string][] = [
    ["zh", "我喜欢猫，你呢？", "ced2cfb2bbb6c3a8a3acc4e3c4d8a3bf"],
    ["zh", "我不喜歡貓，你呢？這是我的", "a7daa4a3b3dfc577bfdfa141a741a94fa148b36fac4fa7daaaba"],
    ["yue", "佢係我朋友，你識佢", "ca5cab59a7daaa42a4cda141a741c3d1ca5c"],
    ["ko", "나는 고양이가 좋아", "b3aab4c220b0edbee7c0ccb0a120c1c1bec6"],
    ["ru", "Привет, как дела?", "cff0e8e2e5f22c20eae0ea20e4e5ebe03f"],
    ["uk", "Привіт, як справи?", "cff0e8e2b3f22c20ffea20f1eff0e0e2e83f"],
    ["ja", "昨日の夜は寿司を食べた", "8df093fa82cc96e982cd8ef58e6982f0904882d782bd"],
    ["ja", "昨日の夜は寿司を食べた", "baf2c6fca4cecceba4cfbcf7bbcaa4f2bfa9a4d9a4bf"],
    ["es", "¿Qué tal? Mañana, señor.", "bf5175e92074616c3f204d61f1616e612c207365f16f722e"],
  ];
  for (const [language, text, saved] of files) assert.equal(decodeSubtitles(Buffer.from(saved, "hex"), language), text);
  // Somebody may well read along in Japanese to a video in another language, and nothing else is ever taken for one of these.
  const japanese = files.filter(([language]) => language === "ja");
  for (const language of ["zh", "yue", "ko", "ru", "es", undefined]) for (const [, text, saved] of japanese) assert.equal(decodeSubtitles(Buffer.from(saved, "hex"), language), text, `${language}`);
  for (const language of ["zh", "ko", "ru"]) {
    assert.equal(decodeSubtitles(Buffer.from("猫が好き"), language), "猫が好き");
    assert.equal(decodeSubtitles(Buffer.from("\xbfQu\xe9 tal?", "latin1"), language), "¿Qué tal?");
  }
});
