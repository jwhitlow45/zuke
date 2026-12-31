import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cut, firstOf, lastOf, matchedRange } from "../lib/matched";

/** The text of the line the range covers, or null. */
const covered = (text: string, word: string, matched: string) => {
  const range = matchedRange(text, text.indexOf(word), matched);
  return range && text.slice(...range);
};

describe("matched text", () => {
  it("runs past the word the browser split off", () => {
    assert.equal(covered("あら ちょっと スマホはどうしたの？ スマホは", "どうし", "どうしたの"), "どうしたの");
    assert.equal(covered("ちっとも便利じゃないわね", "便利", "便利"), "便利");
  });

  it("finds text the dictionary tidied", () => {
    // NFKC folds wide letters, and the dictionary saw them folded.
    assert.equal(covered("これはＡＢＣです", "ＡＢＣ", "ABC"), "ＡＢＣ");
    assert.equal(covered("Casa grande", "Casa", "casa"), "Casa");
    assert.equal(covered("de  la\ncasa.", "de", "de la casa"), "de  la\ncasa");
    assert.equal(covered("Regarde l'homme là-bas", "l'homme", "homme"), "homme");
    assert.equal(covered("«Hola», dijo", "Hola", "Hola"), "Hola");
  });

  it("takes a mark together with the letter it is on", () => {
    assert.equal(covered("ﾊﾞｶだな", "ﾊﾞｶ", "バカ"), "ﾊﾞｶ");
    assert.equal(covered("ｶﾒﾗのﾊﾟﾝ", "ﾊﾟﾝ", "パン"), "ﾊﾟﾝ");
    // Files named or written on a Mac can keep an accent apart from its letter.
    assert.equal(covered("か\u3099くせいです", "か\u3099くせい", "がくせい"), "か\u3099くせい");
    assert.equal(covered("un cafe\u0301 noir", "cafe\u0301", "café"), "cafe\u0301");
    assert.equal(covered("un café noir", "café", "cafe\u0301"), "café");
  });

  it("counts characters outside the basic plane right", () => {
    assert.equal(covered("𠮟られた", "𠮟", "𠮟られた"), "𠮟られた");
  });

  it("gives up rather than mark the wrong text", () => {
    assert.equal(covered("今日は晴れ", "今日", "明日"), null);
    assert.equal(covered("今日は晴れ", "今日", ""), null);
    // Too far from where it was tapped to be what was meant.
    assert.equal(covered("a b c d e f g h casa", "a", "casa"), null);
  });

  it("splits parts where a match starts or ends inside them", () => {
    const parts = [{ text: "どうし", index: 0 }, { text: "たの", index: 3 }, { text: "？", index: 5 }];
    assert.deepEqual(cut(parts, 0, 4).map((p) => [p.text, p.index]), [["どうし", 0], ["た", 3], ["の", 4], ["？", 5]]);
    assert.deepEqual(cut(parts, 0, 5), parts);
  });
});

describe("what is asked about a tap", () => {
  it("never has half of a character that takes two units, which no address can hold", () => {
    const line = `${"𠮟".repeat(5)}る${"𠮟".repeat(5)}`;
    assert.deepEqual([firstOf(line, 4), firstOf(line, 5), firstOf(line, 60)], ["𠮟𠮟", "𠮟𠮟", line]);
    assert.deepEqual([lastOf(line, 4), lastOf(line, 5), lastOf(line, 60)], ["𠮟𠮟", "𠮟𠮟", line]);
    for (let units = 1; units < line.length; units++) assert.doesNotThrow(() => encodeURIComponent(firstOf(line, units) + lastOf(line, units)));
  });
});
