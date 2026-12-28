import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { accentKind, eachLetter, lettersOf, UNDER } from "../lib/accents";
import { stressedLetters } from "../lib/ipa";
import { readsAs } from "../lib/ruby";
import { syllables } from "../lib/tones";

describe("how a word is said", () => {
  it("is a matter of pitch, stress, or tones, or of nothing the spelling leaves out", () => {
    assert.deepEqual(["ja", "ru", "de", "zh", "vi", "hr", "es", "fi", "ko", "", null].map(accentKind), ["pitch", "stress", "stress", "tones", "tones", "pitch", null, null, null, null, null]);
  });

  it("is drawn letter by letter, or in as few pieces as can be", () => {
    assert.deepEqual(lettersOf("сло́во", "ru"), [{ text: "сл" }, { text: "о́", mark: true }, { text: "во" }]);
    // й has a mark that is a part of the letter.
    assert.deepEqual(eachLetter("мой", "ru"), [{ text: "м" }, { text: "о" }, { text: "й" }]);
    assert.deepEqual(lettersOf(`tele${"fo".replace("o", `o${UNDER}`)}no`, "it"), [{ text: "telef" }, { text: "o", under: true }, { text: "no" }]);
    assert.deepEqual(lettersOf(`schre${UNDER}i${UNDER}ben`, "de"), [{ text: "schr" }, { text: "ei", under: true }, { text: "ben" }]);
  });
});

describe("the stressed letters of a word", () => {
  const stressed = (language: string, word: string, ...ipa: string[]) => { const [from, to] = stressedLetters(word, ipa, language) ?? []; return from === undefined ? null : `${word.slice(0, from)}[${word.slice(from, to)}]${word.slice(to)}`; };

  it("are found from where its transcription has the mark", () => {
    assert.equal(stressed("it", "telefono", "/teˈlɛ.fo.no/"), "tel[e]fono");
    assert.equal(stressed("it", "ciao", "/ˈt͡ʃa.o/"), "ci[a]o");
    assert.equal(stressed("de", "schreiben", "/ˈʃʁaɪ̯bən/"), "schr[ei]ben");
    assert.equal(stressed("de", "Student", "[ʃtuˈdɛnt]"), "Stud[e]nt");
    assert.equal(stressed("nl", "vandaag", "/vɑnˈdaːx/"), "vand[aa]g");
  });

  it("are left open where transcriptions differ or do not fit, and for one vowel", () => {
    assert.equal(stressed("de", "umfahren", "/ˈʊmfaːʁən/", "/ʊmˈfaːʁən/"), null);
    assert.equal(stressed("de", "Haus", "/haʊ̯s/", "/ˈhaʊ̯s/"), null);
    assert.equal(stressed("it", "computer", "/komˈpju.ter/", "/xyz/"), null);
    assert.equal(stressed("it", "casa", "/-ˈka.za/"), null);
    assert.equal(stressed("fr", "maison", "/mɛˈzɔ̃/"), null);
  });
});

describe("the tones of a word", () => {
  const drawn = (word: string, reading: string | null, language: string) => syllables(word, reading, language)?.flatMap((s) => (s.tone ? [`${s.text} ${s.tone.line} ${s.tone.name}${s.tone.as ? ` as ${s.tone.as}` : ""}`] : [])) ?? null;

  it("are read off pinyin, as they are said beside each other", () => {
    assert.deepEqual(drawn("學生", "xuésheng", "zh"), ["xué rising 2nd", "sheng light neutral"]);
    assert.deepEqual(drawn("你好", "nǐhǎo", "zh"), ["nǐ rising 3rd as 2nd", "hǎo dipping 3rd"]);
    assert.deepEqual(drawn("老師", "lǎoshī", "zh"), ["lǎo low 3rd", "shī high 1st"]);
    assert.deepEqual(drawn("不是", "bùshì", "zh"), ["bù rising 4th as 2nd", "shì falling 4th"]);
    assert.deepEqual(drawn("一起", "yīqǐ", "zh"), ["yī falling 1st as 4th", "qǐ dipping 3rd"]);
    assert.deepEqual(drawn("十一月", "shíyīyuè", "zh"), ["shí rising 2nd", "yī high 1st", "yuè falling 4th"]);
    assert.deepEqual(drawn("西安", "Xī'ān", "zh"), ["Xī high 1st", "ān high 1st"]);
  });

  it("are not guessed at", () => {
    // Three in a row are said in ways that depend on what belongs together, and a reading that does not fit is of another word.
    assert.equal(drawn("展覽館", "zhǎnlǎnguǎn", "zh"), null);
    assert.equal(drawn("學生", "xué", "zh"), null);
    assert.equal(drawn("學生", null, "zh"), null);
    assert.equal(drawn("internet", null, "vi"), null);
    assert.equal(drawn("casa", "casa", "it"), null);
  });

  it("are in the letters of Thai and Vietnamese", () => {
    assert.deepEqual(drawn("สวัสดี", "sà-wàt-dii", "th"), ["sà low low", "wàt low low", "dii middle mid"]);
    assert.deepEqual(drawn("tiếng Việt", null, "vi"), ["tiếng rising sắc", "Việt cut nặng"]);
    assert.deepEqual(drawn("cảm ơn", null, "vi"), ["cảm dipping hỏi", "ơn high ngang"]);
  });
});

describe("whether kana can be a reading", () => {
  it("goes by the kana that both have", () => {
    for (const [text, kana] of [["料理します", "りょうりします"], ["閉める", "しめる"], ["承る", "うけたまわる"], ["お茶", "おちゃ"], ["食べ物", "たべもの"], ["コーヒー豆", "こーひーまめ"]] as const) assert.ok(readsAs(text, kana), text);
    for (const [text, kana] of [["閉める", "しまる"], ["食べる", "たべもの"], ["学校", "へ"], ["カメラ", "かめら"], ["話", "これはとてもながい"]] as const) assert.ok(!readsAs(text, kana), text);
  });

  it("takes no longer for a long line", () => {
    const start = performance.now();
    readsAs("漢の字".repeat(80), `${"かんのじ".repeat(79)}かんのか`);
    assert.ok(performance.now() - start < 500);
  });
});
