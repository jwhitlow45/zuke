import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { conjugation, ways } from "../lib/conjugation";

/** The steps to a form, by name, or why there are none. */
const steps = (text: string, term: string, pos: string) => conjugation(text, term, pos.split(" "))?.steps.map((s) => s.form).join(" ") ?? "unexplained";
/** The pieces of a form: 食べ|させ causative|た past. */
const pieces = (text: string, term: string, pos: string) => conjugation(text, term, pos.split(" "))?.pieces.map((p) => (p.form ? `${p.text} ${p.form}` : p.text)).join("|");

/** One verb of each kind, through the same forms. Written out by hand, not by the rules. */
const VERBS: [term: string, pos: string, forms: Record<string, string>][] = [
  ["書く", "v5k", { negative: "書かない", polite: "書きます", te: "書いて", past: "書いた", if: "書けば", volitional: "書こう", potential: "書ける", passive: "書かれる", causative: "書かせる", command: "書け", "want-to": "書きたい", stem: "書き" }],
  ["泳ぐ", "v5g", { negative: "泳がない", polite: "泳ぎます", te: "泳いで", past: "泳いだ", if: "泳げば", volitional: "泳ごう", potential: "泳げる", passive: "泳がれる", causative: "泳がせる", command: "泳げ", "want-to": "泳ぎたい", stem: "泳ぎ" }],
  ["話す", "v5s", { negative: "話さない", polite: "話します", te: "話して", past: "話した", if: "話せば", volitional: "話そう", potential: "話せる", passive: "話される", causative: "話させる", command: "話せ", "want-to": "話したい", stem: "話し" }],
  ["待つ", "v5t", { negative: "待たない", polite: "待ちます", te: "待って", past: "待った", if: "待てば", volitional: "待とう", potential: "待てる", passive: "待たれる", causative: "待たせる", command: "待て", "want-to": "待ちたい", stem: "待ち" }],
  ["死ぬ", "v5n", { negative: "死なない", polite: "死にます", te: "死んで", past: "死んだ", if: "死ねば", volitional: "死のう", potential: "死ねる", passive: "死なれる", causative: "死なせる", command: "死ね", "want-to": "死にたい", stem: "死に" }],
  ["遊ぶ", "v5b", { negative: "遊ばない", polite: "遊びます", te: "遊んで", past: "遊んだ", if: "遊べば", volitional: "遊ぼう", potential: "遊べる", passive: "遊ばれる", causative: "遊ばせる", command: "遊べ", "want-to": "遊びたい", stem: "遊び" }],
  ["飲む", "v5m", { negative: "飲まない", polite: "飲みます", te: "飲んで", past: "飲んだ", if: "飲めば", volitional: "飲もう", potential: "飲める", passive: "飲まれる", causative: "飲ませる", command: "飲め", "want-to": "飲みたい", stem: "飲み" }],
  ["帰る", "v5r", { negative: "帰らない", polite: "帰ります", te: "帰って", past: "帰った", if: "帰れば", volitional: "帰ろう", potential: "帰れる", passive: "帰られる", causative: "帰らせる", command: "帰れ", "want-to": "帰りたい", stem: "帰り" }],
  ["買う", "v5u", { negative: "買わない", polite: "買います", te: "買って", past: "買った", if: "買えば", volitional: "買おう", potential: "買える", passive: "買われる", causative: "買わせる", command: "買え", "want-to": "買いたい", stem: "買い" }],
  ["食べる", "v1", { negative: "食べない", polite: "食べます", te: "食べて", past: "食べた", if: "食べれば", volitional: "食べよう", potential: "食べれる", "passive-potential": "食べられる", causative: "食べさせる", command: "食べろ", "want-to": "食べたい", stem: "食べ" }],
  // The irregular ones.
  ["行く", "v5k-s", { negative: "行かない", polite: "行きます", te: "行って", past: "行った", tara: "行ったら", if: "行けば", volitional: "行こう", potential: "行ける", passive: "行かれる", causative: "行かせる", command: "行け", stem: "行き" }],
  ["問う", "v5u-s", { negative: "問わない", polite: "問います", te: "問うて", past: "問うた", if: "問えば", potential: "問える", passive: "問われる" }],
  ["する", "vs-i", { negative: "しない", polite: "します", te: "して", past: "した", if: "すれば", volitional: "しよう", passive: "される", causative: "させる", command: "しろ", without: "せずに", "want-to": "したい", stem: "し" }],
  ["くる", "vk", { negative: "こない", polite: "きます", te: "きて", past: "きた", if: "くれば", volitional: "こよう", "passive-potential": "こられる", potential: "これる", causative: "こさせる", command: "こい", "want-to": "きたい", stem: "き" }],
  ["来る", "vk", { negative: "来ない", polite: "来ます", te: "来て", past: "来た", if: "来れば", volitional: "来よう", "passive-potential": "来られる", causative: "来させる", command: "来い" }],
  ["ある", "v5r-i", { negative: "ない", polite: "あります", te: "あって", past: "あった", if: "あれば", volitional: "あろう" }],
  ["くれる", "v1-s", { negative: "くれない", polite: "くれます", te: "くれて", past: "くれた", if: "くれれば", command: "くれ" }],
  ["なさる", "v5aru", { negative: "なさらない", polite: "なさいます", te: "なさって", past: "なさった", command: "なさい" }],
  ["くださる", "v5aru", { polite: "くださいます", past: "くださった", command: "ください" }],
  ["愛する", "vs-s", { negative: "愛さない", polite: "愛します", te: "愛して", past: "愛した", passive: "愛される" }],
  ["信ずる", "vz", { negative: "信じない", past: "信じた", "passive-potential": "信じられる", if: "信ずれば" }],
];

describe("conjugation", () => {
  it("names the plain forms of every kind of verb, regular or not", () => {
    for (const [term, pos, forms] of VERBS) for (const [form, text] of Object.entries(forms)) assert.equal(steps(text, term, pos), form, `${term} > ${text}`);
  });

  it("takes stacked forms apart in the order they were put on", () => {
    const cases: [text: string, term: string, pos: string, steps: string][] = [
      ["食べさせられなかった", "食べる", "v1", "causative passive negative past"],
      ["食べさせられたくなかった", "食べる", "v1", "causative passive want-to negative past"],
      ["行かせてもらえませんでした", "行く", "v5k-s", "causative te have-done potential polite negative past"],
      ["待たされていました", "待つ", "v5t", "causative-short passive te ongoing polite past"],
      ["飲まされちゃった", "飲む", "v5m", "causative-short passive te completely-short past"],
      ["書いておいてください", "書く", "v5k", "te in-advance te please"],
      ["忘れてしまっていた", "忘れる", "v1", "te completely te ongoing past"],
      ["見てみたかった", "見る", "v1", "te try want-to past"],
      ["読めなくなかった", "読む", "v5m", "potential negative negative past"],
      ["来させられる", "来る", "vk", "causative passive"],
      ["話しかけられたくない", "話しかける", "v1", "passive-potential want-to negative"],
      ["降り始めました", "降る", "v5r", "start polite past"],
      ["走り続けられなかった", "走る", "v5r", "continue passive-potential negative past"],
      ["言わないでください", "言う", "v5u", "negative naide please"],
      ["黙っていられない", "黙る", "v5r", "te ongoing potential negative"],
      ["行かなきゃ", "行く", "v5k-s", "negative must"],
      ["見なくちゃならない", "見る", "v1", "negative must-full"],
      ["起こりえない", "起こる", "v5r", "possible negative"],
      ["読みすぎた", "読む", "v5m", "too-much past"],
      ["分かりにくかった", "分かる", "v5r", "hard past"],
      ["勉強させられました", "勉強", "n vs", "suru-verb causative passive polite past"],
    ];
    for (const [text, term, pos, want] of cases) assert.equal(steps(text, term, pos), want, text);
  });

  it("knows the spoken and shortened forms", () => {
    const cases: [text: string, term: string, pos: string, steps: string][] = [
      ["食べてる", "食べる", "v1", "te ongoing-short"], ["読んでる", "読む", "v5m", "te ongoing-short"], ["買っとく", "買う", "v5u", "te in-advance-short"], ["死んじゃう", "死ぬ", "v5n", "te completely-short"],
      ["知らん", "知る", "v5r", "negative-n"], ["分かんない", "分かる", "v5r", "negative"], ["信じらんない", "信じる", "v1", "passive-potential negative"], ["できへん", "できる", "v1", "negative-hen"],
      ["食わねえ", "食う", "v5u", "negative rough"], ["行きゃ", "行く", "v5k-s", "if-short"], ["しちまった", "する", "vs-i", "te completely-short past"], ["やっとる", "やる", "v5r", "te ongoing-humble"],
    ];
    for (const [text, term, pos, want] of cases) assert.equal(steps(text, term, pos), want, text);
  });

  it("knows the words other than verbs that conjugate", () => {
    const cases: [text: string, term: string, pos: string, steps: string][] = [
      ["高くなかった", "高い", "adj-i", "negative past"], ["楽しそう", "楽しい", "adj-i", "looks-adj"], ["高ければ", "高い", "adj-i", "if"], ["寒さ", "寒い", "adj-i", "noun"], ["嬉しがる", "嬉しい", "adj-i", "acts-like"],
      // いい borrows its forms from よい, and ない takes さ before そう.
      ["よくない", "いい", "adj-ix", "negative"], ["よかった", "いい", "adj-ix", "past"], ["よさそう", "いい", "adj-ix", "looks-adj"], ["なさそう", "ない", "adj-i", "looks-adj"],
      ["静かだった", "静か", "adj-na", "copula past"], ["静かじゃない", "静か", "adj-na", "copula negative"], ["静かな", "静か", "adj-na", "before-noun"], ["静かに", "静か", "adj-na", "adverb"],
      ["だった", "だ", "cop", "past"], ["じゃなかった", "だ", "cop", "negative past"], ["でした", "です", "cop", "past"], ["ませんでした", "ます", "aux-v", "negative past"], ["堂々たる", "堂々", "adj-t", "before-noun"],
    ];
    for (const [text, term, pos, want] of cases) assert.equal(steps(text, term, pos), want, text);
  });

  it("gives every letter to the step that brought it", () => {
    assert.equal(pieces("食べさせられなかった", "食べる", "v1"), "食べ|させ causative|られ passive|な negative|かった past");
    assert.equal(pieces("書いていた", "書く", "v5k"), "書い|て te|い ongoing|た past");
    assert.equal(pieces("行っちゃった", "行く", "v5k-s"), "行っ|ちゃっ completely-short|た past");
    assert.equal(pieces("しました", "する", "vs-i"), "し|ました past");
  });

  it("says where a word breaks the rules", () => {
    const note = (text: string, term: string, pos: string) => conjugation(text, term, [pos])?.steps.map((s) => s.note).filter(Boolean).join();
    assert.equal(note("行って", "行く", "v5k-s"), "iku");
    assert.equal(note("書いて", "書く", "v5k"), "");
    assert.equal(note("来ない", "来る", "vk"), "kuru-ko");
    assert.equal(note("来ます", "来る", "vk"), "kuru-ki");
    assert.equal(note("来れば", "来る", "vk"), "");
    assert.equal(note("ない", "ある", "v5r-i"), "aru");
    assert.equal(note("食べれる", "食べる", "v1"), "ra-dropped");
  });

  it("says nothing where it cannot be certain", () => {
    // Not forms of these words, whatever they look like.
    for (const [text, term, pos] of [["食べらない", "食べる", "v1"], ["書きない", "書く", "v5k"], ["行いた", "行く", "v5k-s"], ["帰よう", "帰る", "v5r"], ["来しない", "来る", "vk"], ["もっている", "もつ", "n"], ["高いくない", "高い", "adj-i"], ["食べ", "食べ", "n"], ["いつ", "いる", "v1"], ["大きなる", "大きな", "adj-pn"]] as const) {
      assert.deepEqual(ways(text, term, [pos]), [], `${term} > ${text}`);
    }
    // The dictionary form itself is no form of anything.
    assert.equal(conjugation("食べる", "食べる", ["v1"]), null);
  });
});
