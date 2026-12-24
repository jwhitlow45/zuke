import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { heights, sounds } from "../lib/pitch";
import { loadPitch } from "../lib/pitchFile";

describe("pitch accent", () => {
  it("counts the sounds of a word, not its letters", () => {
    assert.deepEqual(sounds("きょう"), ["きょ", "う"]);
    assert.deepEqual(sounds("コーヒー"), ["コ", "ー", "ヒ", "ー"]);
    assert.deepEqual(sounds("がっこう"), ["が", "っ", "こ", "う"]);
    assert.deepEqual(sounds("ティッシュ"), ["ティ", "ッ", "シュ"]);
  });

  it("says where the voice is high", () => {
    const drawn = (kana: string, fall: number) => { const { low, high, after } = heights(kana, fall); return `${low}[${high}]${after}`; };
    assert.equal(drawn("はし", 1), "[は]し");
    assert.equal(drawn("はし", 2), "は[し]");
    assert.equal(drawn("はし", 0), "は[し]");
    assert.equal(drawn("きょう", 1), "[きょ]う");
    assert.equal(drawn("いそがしい", 4), "い[そがし]い");
    assert.equal(drawn("き", 1), "[き]");
  });

  it("comes with a file whose accents fit their words", async () => {
    const words = await loadPitch();
    assert.ok(words.size > 20_000);
    for (const [id, readings] of words) for (const [kana, fall] of Object.entries(readings)) assert.ok(id > 0 && /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(kana) && fall >= (sounds(kana).length === 1 ? 1 : 0) && fall <= sounds(kana).length, `${id} ${kana} ${fall}`);
  });
});
