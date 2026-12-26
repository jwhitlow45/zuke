/**
 * Finds the dictionary form of an inflected Japanese word.
 *
 * Written Japanese has no spaces and verbs pile up endings, so 食べさせられなかった
 * has to be unwound one ending at a time until 食べる is left. Each rule swaps one
 * ending and says what class of word results. The dictionary then rejects any
 * candidate whose class does not match, so rules may guess freely.
 */

type WordClass = "v1" | "v5" | "vk" | "vs" | "vs-noun" | "adj-i" | "te";
type InflectionRule = { from: string; to: string; needs: WordClass[]; gives: WordClass; name: string };

const rules: InflectionRule[] = [];
/** `needs` is the class the inflected form itself behaves as. Empty means nothing can follow it. */
const add = (name: string, needs: WordClass[], gives: WordClass, pairs: string) => {
  for (const pair of pairs.split(" ")) {
    const [from, to] = pair.split(">") as [string, string];
    rules.push({ from, to, needs, gives, name });
  }
};

// Godan verbs change their last kana by row: 書く, 書か-, 書き-, 書け-, 書こ-.
const rows = { う: "わいえお", く: "かきけこ", ぐ: "がぎげご", す: "さしせそ", つ: "たちてと", ぬ: "なにねの", ぶ: "ばびべぼ", む: "まみめも", る: "らりれろ" };
const godan = (index: number, ending: string) => Object.entries(rows).map(([u, kana]) => `${kana[index]}${ending}>${u}`).join(" ");
const teForms = (te: string, de: string) =>
  `行っ${te}>行く いっ${te}>いく っ${te}>う っ${te}>つ っ${te}>る い${te}>く い${de}>ぐ し${te}>す ん${de}>ぬ ん${de}>ぶ ん${de}>む`;

// Where two ways unwind to the same word, the first rule wins, so the rarer reading
// goes last: the きます of 出てきます is てくる, coming to, before it is the てく of going on.
const verb = (name: string, needs: WordClass[], ichidan: string, stem: number, ending: string, kuru: string, suru: string) => {
  add(name, needs, "v1", `${ichidan}>る`);
  add(name, needs, "vk", `${kuru}>くる ${kuru.replace(/^./, "来")}>来る`);
  add(name, needs, "v5", godan(stem, ending));
  add(name, needs, "vs", `${suru}>する`);
};

verb("negative", ["adj-i"], "ない", 0, "ない", "こない", "しない");
verb("negative", [], "ないで", 0, "ないで", "こないで", "しないで");
verb("negative (ぬ)", [], "ぬ", 0, "ぬ", "こぬ", "せぬ");
verb("without doing", [], "ず", 0, "ず", "こず", "せず");
verb("passive", ["v1"], "られる", 0, "れる", "こられる", "される");
verb("causative", ["v1"], "させる", 0, "せる", "こさせる", "させる");
verb("short causative", ["v5"], "さす", 0, "す", "こさす", "さす");
verb("polite", [], "ます", 1, "ます", "きます", "します");
verb("polite past", [], "ました", 1, "ました", "きました", "しました");
verb("polite negative", [], "ません", 1, "ません", "きません", "しません");
verb("polite negative past", [], "ませんでした", 1, "ませんでした", "きませんでした", "しませんでした");
verb("polite volitional", [], "ましょう", 1, "ましょう", "きましょう", "しましょう");
verb("want to", ["adj-i"], "たい", 1, "たい", "きたい", "したい");
verb("wants to", ["v5"], "たがる", 1, "たがる", "きたがる", "したがる");
// 分かんない, 信じらんない.
add("negative", ["adj-i"], "v5", "んない>る");
add("negative", ["adj-i"], "v1", "んない>れる");
add("do not", [], "v5", "んな>る");
add("do not", [], "v1", "んな>る");
add("do not", [], "vs", "すんな>する");
verb("looks like", [], "そう", 1, "そう", "きそう", "しそう");
verb("shall we", [], "よっか", 3, "っか", "こよっか", "しよっか");
verb("while", [], "ながら", 1, "ながら", "きながら", "しながら");
verb("too much", ["v1"], "すぎる", 1, "すぎる", "きすぎる", "しすぎる");
verb("easy to", ["adj-i"], "やすい", 1, "やすい", "きやすい", "しやすい");
verb("hard to", ["adj-i"], "にくい", 1, "にくい", "きにくい", "しにくい");
verb("do!", [], "なさい", 1, "なさい", "きなさい", "しなさい");
verb("way of", [], "方", 1, "方", "き方", "し方");
verb("if", [], "れば", 2, "ば", "くれば", "すれば");
verb("volitional", [], "よう", 3, "う", "こよう", "しよう");
add("potential", ["v1"], "v5", godan(2, "る"));
add("potential", ["v1"], "v1", "れる>る");
add("potential", ["v1"], "vk", "これる>くる 来れる>来る");
add("command", [], "v5", godan(2, ""));
add("command", [], "v1", "ろ>る よ>る");
add("command", [], "vk", "こい>くる 来い>来る");
add("command", [], "vs", "しろ>する せよ>する");
add("stem", [], "v5", godan(1, ""));
// What is left of 食べる in 食べに行く. Nothing is taken off, so this is tried on any text, and the dictionary decides.
add("stem", [], "v1", ">る");

for (const [name, te, de, needs] of [
  ["te form", "て", "で", ["te"]], ["past", "た", "だ", []], ["if/when", "たら", "だら", []], ["doing things like", "たり", "だり", []],
] as [string, string, string, WordClass[]][]) {
  // The ていて of 食べていて is ている before it is the てく of going on.
  add(name, needs, "v1", `${te}>る`);
  add(name, needs, "v5", teForms(te, de));
  add(name, needs, "vk", `き${te}>くる 来${te}>来る`);
  add(name, needs, "vs", `し${te}>する`);
}

// Helpers that attach to the te form, so 食べている unwinds to 食べて and then to 食べる.
const helper = (name: string, needs: WordClass, pairs: string) => add(name, [needs], "te", pairs);
helper("ongoing", "v1", "ている>て でいる>で てる>て でる>で");
add("ongoing", [], "te", "てん>て でん>で");
helper("humble ongoing", "v5", "ておる>て でおる>で とる>て どる>で");
helper("finish / regret", "v5", "てしまう>て でしまう>で ちゃう>て じゃう>で ちまう>て じまう>で");
helper("in advance", "v5", "ておく>て でおく>で とく>て どく>で");
helper("try", "v1", "てみる>て でみる>で");
helper("result", "v5", "てある>て である>で");
helper("going on", "v5", "ていく>て でいく>で てく>て");
helper("coming to", "vk", "てくる>て でくる>で");
helper("for someone", "v1", "てくれる>て でくれる>で てあげる>て であげる>で");
helper("have someone do", "v5", "てもらう>て でもらう>で");
add("please", [], "te", "てください>て でください>で てくれ>て でくれ>で");
add("must not", [], "te", "ては>て では>で ちゃ>て じゃ>で");

add("negative", ["adj-i"], "adj-i", "くない>い");
add("past", [], "adj-i", "かった>い");
add("te form", ["te"], "adj-i", "くて>い");
add("adverb", [], "adj-i", "く>い");
add("if", [], "adj-i", "ければ>い かったら>い");
add("-ness", [], "adj-i", "さ>い");
add("looks", [], "adj-i", "そう>い");
add("looks", [], "adj-i", "なさそう>ない よさそう>いい よさそう>よい");
// Said roughly: すげえ, 食いてえ, わりい.
for (const [said, endings] of Object.entries({ け: "かい こい こいい", げ: "がい ごい", せ: "さい そい", て: "たい とい", ね: "ない", べ: "ばい", ぺ: "ぽい", め: "まい", れ: "らい ろい", え: "よい", り: "るい", み: "むい", ち: "つい" })) {
  for (const long of "りみち".includes(said) ? ["い", "ぃ", "ー"] : ["え", "ぇ", "ー", "ぇー", "えー"]) add("rough speech", [], "adj-i", endings.split(" ").map((e) => `${said}${long}>${e}`).join(" "));
}
add("rough speech", [], "adj-i", "え>い ぇ>い");
add("must", [], "adj-i", "なきゃ>ない なくちゃ>ない");
// Most する verbs are listed in the dictionary as plain nouns.
add("する verb", ["vs"], "vs-noun", "する>");

/** The rules by the last letter of what they take off, in the order above, since most words fail most of them on that alone. The ones that take nothing off are among all of them. */
const always = rules.filter((r) => !r.from);
const byEnding = new Map([...new Set(rules.map((r) => r.from.at(-1)))].map((last) => [last, rules.filter((r) => !r.from || r.from.at(-1) === last)]));

export type Candidate = { term: string; class: WordClass | null; steps: string[] };

export function deinflect(word: string): Candidate[] {
  const found: Candidate[] = [{ term: word, class: null, steps: [] }];
  const seen = new Set([`${word}/`]);
  for (let i = 0; i < found.length && found.length < 200; i++) {
    const current = found[i]!;
    if (current.steps.length >= 8) continue;
    for (const rule of byEnding.get(current.term.at(-1)) ?? always) {
      if (!current.term.endsWith(rule.from)) continue;
      if (current.class !== null && !rule.needs.includes(current.class)) continue;
      const term = current.term.slice(0, -rule.from.length || undefined) + rule.to;
      const key = `${term}/${rule.gives}`;
      if (!term || seen.has(key)) continue;
      seen.add(key);
      found.push({ term, class: rule.gives, steps: [rule.name, ...current.steps] });
    }
  }
  return found.filter((c) => c.class !== "te");
}

/** Does a dictionary entry's part of speech allow the class a rule arrived at? */
export function classMatches(wanted: WordClass | null, partsOfSpeech: string[]): boolean {
  if (wanted === null) return true;
  return partsOfSpeech.some((p) => {
    if (wanted === "v1") return p.startsWith("v1");
    if (wanted === "v5") return p.startsWith("v5");
    if (wanted === "vk") return p === "vk";
    if (wanted === "vs") return p.startsWith("vs-");
    if (wanted === "vs-noun") return p === "vs";
    return p.startsWith("adj-i");
  });
}

export const toHiragana = (text: string) => text.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

export const isJapanese = (text: string) => /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}々ー]/u.test(text);
