import assert from "node:assert/strict";
import { test } from "node:test";
import { lineAt, plainText } from "../lib/subtitles";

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

test("only real tags are taken out of a line", () => {
  assert.deepEqual(["5 < 6 and 7 > 2", "I <3 you >.<", "<<ナレーター>>こんにちは", "<もしもし>", "a <- b -> c"].map(plainText), ["5 < 6 and 7 > 2", "I <3 you >.<", "<<ナレーター>>こんにちは", "<もしもし>", "a <- b -> c"]);
  assert.deepEqual(
    ['<font color="#fff">白</font>い', "<c.yellow>hey</c> <00:00:01.500>you", "<v Aki>やあ</v>", "<01:02:03.004>x", "one<br>two<BR/>three", "<i>x</i>"].map(plainText),
    ["白い", "hey you", "やあ", "x", "one two three", "x"],
  );
});

test("the reading beside a word is not part of the line", () => {
  assert.equal(plainText("<ruby>漢字<rt>かんじ</rt></ruby>を<ruby>読<rp>(</rp><rt>よ</rt><rp>)</rp></ruby>む"), "漢字を読む");
  // The end of the reading may be left out at the end of the word.
  assert.equal(plainText("<ruby>漢字<rt>かんじ</ruby>を"), "漢字を");
  assert.equal(plainText("start <rt>left open"), "start left open");
});
