import assert from "node:assert/strict";
import { test } from "node:test";
import { spread } from "../lib/furigana";

test("kana goes over the kanji of a word only", () => {
  assert.deepEqual(spread("食べ物", "タベモノ"), [[0, 1, "た"], [2, 1, "もの"]]);
  assert.deepEqual(spread("お客様", "オキャクサマ", 3), [[4, 2, "きゃくさま"]]);
  assert.deepEqual(spread("ひらがな", "ヒラガナ"), []);
});
