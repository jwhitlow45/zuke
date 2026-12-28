import path from "node:path";
import kuromoji from "kuromoji";

/**
 * Where words begin and end in Japanese, from kuromoji and the IPAdic
 * dictionary it ships with.
 *
 * Japanese has no spaces, and automatic captions have no punctuation either, so
 * the longest dictionary match alone reads the ね and これ of 〜ですねこれは as 猫,
 * and うん, そう as 運送. kuromoji weighs the whole line at once, the way a
 * reader does, so its word ends are a check on what the dictionary matched.
 */

/**
 * `detail` divides `pos`, and `kind` divides `detail`: a 名詞 that is a 固有名詞
 * that is a 地域. `known` is false for a guess at a word IPAdic does not have. `form` and
 * `type` are how a word that conjugates is conjugated here, such as 連用形 and
 * 一段, and "*" for one that does not.
 */
export type Token = { start: number; end: number; surface: string; pos: string; detail: string; kind: string; base: string; reading: string; known: boolean; form: string; type: string };
/** One word as a reader would tap it: 食べさせられなかった, not its six pieces. */
export type Unit = { start: number; end: number; tokens: Token[] };

let building: Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures>> | null = null;

function tokenizer() {
  // The dictionary files are read at run time, so they are found from where the app runs, as db/schema.sql is.
  building ??= new Promise((resolve, reject) =>
    kuromoji.builder({ dicPath: path.join(process.cwd(), "node_modules", "kuromoji", "dict") }).build((err, built) => (err ? reject(err) : resolve(built))),
  );
  // A failed load is tried again on the next lookup rather than remembered.
  building.catch(() => { building = null; });
  return building;
}

export async function tokenize(text: string): Promise<Token[]> {
  const found = (await tokenizer()).tokenize(text);
  let at = 0;
  const tokens = found.map((t) => {
    const start = text.indexOf(t.surface_form, at);
    at = start + t.surface_form.length;
    return {
      start, end: at, surface: t.surface_form, pos: t.pos, detail: t.pos_detail_1, kind: t.pos_detail_2, base: t.basic_form, reading: t.reading ?? "", known: t.word_type === "KNOWN",
      form: t.conjugated_form, type: t.conjugated_type,
    };
  });
  // IPAdic knows ！ and ？ in full width only. The half width ones, which text is brought to before a lookup, it takes for nouns.
  const marked = tokens.map((t) => (t.pos !== "記号" && !/[\p{L}\p{N}]/u.test(t.surface) ? { ...t, pos: "記号", detail: "一般" } : t));
  return repaired(marked).flatMap((t, i, all) => corrected(t, all[i - 1], all[i + 1], all[i - 2]));
}

/**
 * Splits IPAdic gets wrong across two tokens. The ちゃうんだ of 聞いちゃうんだ
 * comes out as ちゃ and うん, a form of うむ, to give birth, and is ちゃう and ん.
 */
function repaired(tokens: Token[]): Token[] {
  return tokens.flatMap((t, i) => {
    const next = tokens[i + 1];
    const prev = tokens[i - 1];
    if (teForm(t) && (t.surface === "ちゃ" || t.surface === "じゃ") && next?.surface === "うん" && next.base === "うむ") {
      return [{ ...t, end: t.end + 1, surface: `${t.surface}う`, pos: "動詞", detail: "非自立", base: `${t.surface}う`, reading: `${t.reading}ウ`, form: "基本形", type: "五段・ワ行促音便" }];
    }
    if (t.surface === "うん" && t.base === "うむ" && prev && teForm(prev) && (prev.surface === "ちゃ" || prev.surface === "じゃ")) {
      return [{ ...t, start: t.start + 1, surface: "ん", pos: "名詞", detail: "非自立", base: "ん", reading: "ン", form: "*", type: "*" }];
    }
    // The んですね of やったんですね, which IPAdic reads as んで and すね, to sulk.
    const sulks = (t: Token) => t.surface === "すね" && t.base === "すねる";
    if (t.surface === "んで" && t.detail === "接続助詞" && next && sulks(next)) {
      const ending = { known: true, type: "*" };
      return [
        { ...t, ...ending, end: t.start + 1, surface: "ん", pos: "名詞", detail: "非自立", base: "ん", reading: "ン", form: "*" },
        { ...t, ...ending, start: t.start + 1, end: t.end + 1, surface: "です", pos: "助動詞", detail: "*", base: "です", reading: "デス", form: "基本形", type: "特殊・デス" },
      ];
    }
    if (sulks(t) && prev?.surface === "んで" && prev.detail === "接続助詞") {
      return [{ ...t, start: t.start + 1, surface: "ね", pos: "助詞", detail: "終助詞", base: "ね", reading: "ネ", form: "*", type: "*" }];
    }
    // すんごい and すんごく are すごい said with force, which IPAdic reads as the すん of するの.
    const forceful = (t: Token | undefined, next: Token | undefined) => t?.surface === "すん" && t.base === "する" && (next?.surface === "ごい" || next?.surface === "ごく");
    if (forceful(t, next)) return [{ ...t, end: next!.end, surface: `すん${next!.surface}`, pos: "形容詞", detail: "自立", base: "すんごい", reading: next!.surface === "ごい" ? "スンゴイ" : "スンゴク", form: next!.surface === "ごい" ? "基本形" : "連用テ接続", type: "形容詞・アウオ段" }];
    if (forceful(prev, t)) return [];
    // 夢みたい is "like a dream", not wanting to dream.
    const dreams = (t: Token) => t.surface === "夢み" && t.base === "夢みる";
    if (dreams(t) && next?.base === "たい") return [{ ...t, end: t.end - 1, surface: "夢", pos: "名詞", detail: "一般", base: "夢", reading: "ユメ", form: "*", type: "*" }];
    if (t.base === "たい" && prev && dreams(prev)) return [{ ...t, start: t.start - 1, surface: `み${t.surface}`, pos: "名詞", detail: "非自立", base: "みたい", reading: `ミ${t.reading}`, form: "*", type: "*" }];
    return [t];
  });
}

const shifted = (tokens: Token[], by: number) => tokens.map((t) => ({ ...t, start: t.start + by, end: t.end + by }));

/**
 * Tokens for caption lines run together, with `breaks` where one line ended
 * and the next began. Read as one, kuromoji has more to go on, and a line that
 * starts with the です of 思ってるん|です is not read as で and すね, shins. But it
 * also makes words across the break that nobody said, such as the 捏ね of
 * とこ|ね. So where a word crosses a break, the lines are read on their own,
 * unless the word plainly runs on into the next: a caption cut in the middle
 * of 使|わないで, ポッド|キャスト or だ|から, or a line that starts with an ending.
 * The same goes for a line whose last word read together starts inside a word
 * it has read alone, like the こね of とこね|だから. Only the end of a line is
 * held to this, since the start of the next is what reading together fixes.
 */
export async function tokenizeLines(text: string, breaks: number[]): Promise<Token[]> {
  const whole = await tokenize(text);
  if (breaks.length === 0) return whole;
  const edges = [0, ...breaks, text.length];
  const lines = edges.slice(0, -1).map((start, i) => [start, edges[i + 1]!] as const);
  const alone = await Promise.all(lines.map(async ([start, end]) => shifted(await tokenize(text.slice(start, end)), start)));
  const runOn = breaks.map((at, i) => {
    const across = whole.find((t) => t.start < at && at < t.end) ?? whole.find((t) => t.end === at && alone[i]!.some((a) => a.start < t.start && t.start < a.end));
    return !across || runsOn(across, alone[i + 1]![0]);
  });
  if (runOn.every(Boolean)) return whole;
  // Lines a word runs on between are read together.
  const groups: number[][] = [];
  lines.forEach((_, i) => (i > 0 && runOn[i - 1] ? groups.at(-1)!.push(i) : groups.push([i])));
  const read = await Promise.all(groups.map(async (g) => (g.length === 1 ? alone[g[0]!]! : shifted(await tokenize(text.slice(lines[g[0]!]![0], lines[g.at(-1)!]![1])), lines[g[0]!]![0]))));
  return read.flat();
}

/** Where a word can only be the end of another: た, て, the いる of ている, ん, a suffix. だ and です start sentences too. */
const ending = (t: Token) =>
  (t.pos === "助動詞" && !copula(t)) || (t.pos === "助詞" && t.detail === "接続助詞") || ((t.pos === "動詞" || t.pos === "形容詞" || t.pos === "名詞") && (t.detail === "非自立" || t.detail === "接尾") && t.surface !== "こと" && t.surface !== "もの") ||
  /^[ぁぃぅぇぉっゃゅょゎんー]/.test(t.surface);

/**
 * Whether `across`, a word kuromoji read across a line break, is one that was
 * said. `first` is the first word of the next line read on its own.
 */
function runsOn(across: Token, first: Token | undefined): boolean {
  if (first && (ending(first) || (!first.known && /^[\p{Script=Hiragana}]/u.test(first.surface)))) return true;
  // Kanji or katakana split by the break are one word. Kana run together across it is usually two, as in とこ|ね,
  // unless it is a word that only joins or describes, like だ|から and そう|いう, or a long one, like くださ|い.
  return /[\p{Script=Han}\p{Script=Katakana}]/u.test(across.surface) || (across.known && (JOINING.has(across.pos) || (across.surface.length >= 4 && across.pos !== "名詞")));
}

/** Kinds of words that are rarely made up from kana that only happen to meet. */
const JOINING = new Set(["接続詞", "連体詞", "副詞", "助詞"]);

/** Words said with や or the like before 風 that make it a way of doing something: こんな風に, っていう風に. */
const MANNER = new Set(["いう", "言う", "っていう", "ていう", "という", "同じ"]);

/** IPAdic's guesses that are wrong more often than right in everyday speech. */
function corrected(t: Token, prev: Token | undefined, next: Token | undefined, before: Token | undefined): Token | Token[] {
  // The かね of どうですかね and とかね, and the かな of いいかな, not money or kana, which something is done to.
  if ((t.surface === "かね" || t.surface === "かな") && (t.detail === "一般" || t.detail === "自立") && prev?.pos !== "名詞" && !["を", "が", "も"].includes(next?.surface ?? "")) {
    // The rest of CMとかね, below.
    if (t.surface === "かね" && prev?.surface === "と") return { ...t, known: true, form: "*", type: "*", start: t.start + 1, surface: "ね", pos: "助詞", detail: "終助詞", base: "ね", reading: "ネ" };
    return { ...t, known: true, form: "*", type: "*", pos: "助詞", detail: "終助詞", base: t.surface };
  }
  // CMとかね is とか and ね.
  if (t.surface === "と" && t.pos === "助詞" && next?.surface === "かね" && (next.detail === "一般" || next.detail === "自立")) return { ...t, end: t.end + 1, surface: "とか", detail: "並立助詞", base: "とか", reading: "トカ" };
  // The は and ね of 日本はね and ではね, not 跳ねる, which follows が: 車がはねる.
  if (t.surface === "はね" && t.pos === "動詞" && (prev?.pos === "名詞" || (prev?.pos === "助詞" && ["で", "に", "と", "から"].includes(prev.surface)))) {
    const particle = { known: true, form: "*", type: "*" };
    return [
      { ...t, ...particle, end: t.start + 1, surface: "は", pos: "助詞", detail: "係助詞", base: "は", reading: "ハ" },
      { ...t, ...particle, start: t.start + 1, surface: "ね", pos: "助詞", detail: "終助詞", base: "ね", reading: "ネ" },
    ];
  }
  // The す of 難しいすね, マジすか, and いいすけど is a short っす. A shin and a let-down are nouns, with something said about them.
  const short = { ...t, known: true, end: t.start + 1, surface: "す", pos: "助動詞", detail: "*", kind: "*", base: "っす", reading: "ス", form: "基本形", type: "特殊・デス" };
  const spokenOf = next?.pos === "助詞" && ["格助詞", "係助詞", "連体化"].includes(next.detail);
  if (((t.surface === "すか" && t.pos === "名詞") || t.surface === "すね") && !spokenOf && next?.detail !== "接尾" && prev && (prev.form === "基本形" || prev.base === "そう" || (prev.pos === "名詞" && (!next || next.pos === "記号")))) {
    const last = t.surface.slice(1);
    return [short, { ...t, known: true, start: t.start + 1, surface: last, pos: "助詞", detail: "終助詞", kind: "*", base: last, reading: t.reading.slice(1), form: "*", type: "*" }];
  }
  if (t.surface === "す" && t.detail === "接尾" && prev?.surface === "いい") return short;
  // The いい of 何でもいいです is good. Nothing but an ending or a verb can follow the いい of 言います.
  if (t.surface === "いい" && t.base === "いう" && t.form === "連用形" && (!next || copula(next) || next.surface === "す" || (next.pos !== "助動詞" && next.pos !== "動詞"))) {
    return { ...t, pos: "形容詞", detail: "自立", base: "いい", reading: "イイ", form: "基本形", type: "形容詞・イイ" };
  }
  // これでいっか is いい and か. A family, 一家, does something or has something done to it.
  if (t.surface === "いっか" && t.pos === "名詞" && prev?.surface !== "の" && (!next || next.pos === "記号" || standsAlone(next) || ["と", "って"].includes(next.surface))) {
    return [{ ...t, end: t.end - 1, surface: "いっ", pos: "形容詞", detail: "自立", base: "いい", reading: "イッ" }, { ...t, start: t.end - 1, surface: "か", pos: "助詞", detail: "終助詞", base: "か", reading: "カ" }];
  }
  // Not very, as in あんま言わない. A massage is something people get.
  if (t.surface === "あんま" && t.pos === "名詞" && !(next?.pos === "助詞" || next?.base === "する" || next?.detail === "接尾")) return { ...t, pos: "副詞", detail: "一般" };
  // JMdict has わあ and おお, but not わぁ and おぉ.
  if (t.pos === "感動詞" && (t.surface === "わぁ" || t.surface === "おぉ")) return { ...t, base: t.surface === "わぁ" ? "わあ" : "おお" };
  // Sounds people make, which IPAdic takes for chasing, or for an old word for sad.
  const alone = (!prev || prev.pos === "記号") && (!next || next.pos === "記号");
  if (t.surface === "おう" && t.pos === "動詞" && alone) return { ...t, pos: "感動詞", detail: "*", base: "おう", form: "*", type: "*" };
  // Not known, since the うう that JMdict has is 植う, to plant.
  if (t.surface === "うう" && t.base === "うい") return { ...t, known: false, pos: "感動詞", detail: "*", base: "うう", form: "*", type: "*" };
  // The うんで that starts a sentence is うん, and so, and not 生んで.
  if (t.surface === "うん" && t.base === "うむ" && next?.surface === "で" && (!prev || standsAlone(prev))) return { ...t, pos: "感動詞", detail: "*", base: "うん", form: "*", type: "*" };
  if (t.surface === "で" && prev?.surface === "うん" && prev.base === "うむ" && (!before || standsAlone(before))) return { ...t, pos: "接続詞", detail: "*", base: "で", form: "*", type: "*" };
  // The だれ of だれですか is who, not だれる, to be listless, nor a sauce.
  if (t.surface === "だれ" && t.base === "だれる" && next && copula(next)) return { ...t, pos: "名詞", detail: "代名詞", base: "だれ", form: "*", type: "*" };
  // それでいい is それ and で, fine with that, not "so".
  if (t.surface === "それで" && t.pos === "接続詞" && next && ["いい", "よい", "良い", "十分", "大丈夫"].includes(next.base)) {
    return [{ ...t, end: t.end - 1, surface: "それ", pos: "名詞", detail: "代名詞", base: "それ", reading: "ソレ" }, { ...t, start: t.end - 1, surface: "で", pos: "助詞", detail: "格助詞", base: "で", reading: "デ" }];
  }
  // Three days, 三日 and 間. Read as one, 日間 has no 三日 before it.
  if (t.surface === "日間" && t.detail === "接尾") return [{ ...t, end: t.start + 1, surface: "日", base: "日", reading: "ニチ" }, { ...t, start: t.start + 1, surface: "間", base: "間", reading: "カン" }];
  // Three words, unless something after them makes them a name: 水の上 is a place somewhere, and nearly always "on the water".
  const place = t.detail === "固有名詞" && next?.detail !== "接尾" ? /^(\p{Script=Han}+)の(\p{Script=Han}+)$/u.exec(t.surface) : null;
  if (place) {
    const [, first, last] = place;
    const thing = { ...t, detail: "一般", reading: "" };
    const of = t.start + first!.length;
    return [
      { ...thing, end: of, surface: first!, base: first! },
      { ...t, start: of, end: of + 1, surface: "の", pos: "助詞", detail: "連体化", base: "の", reading: "ノ" },
      { ...thing, start: of + 1, surface: last!, base: last! },
    ];
  }
  // すべて君のせい is about you. くん follows a name.
  if (t.surface === "君" && t.detail === "接尾" && ["副詞可能", "代名詞", "非自立"].includes(prev?.detail ?? "")) return { ...t, detail: "代名詞", reading: "キミ" };
  // 行った and 行って are nearly always 行く. Only something carried out, as in 調査を行った, is 行う.
  if (t.base === "行う" && t.surface.startsWith("行っ") && prev?.surface !== "を") return { ...t, base: "行く", reading: "イッ" };
  if (t.surface === "風" && prev && (prev.pos === "連体詞" || MANNER.has(prev.base))) return { ...t, reading: "フウ" };
  // The 今 of 今お茶を is now, いま. IPAdic takes it for the こん of 今世紀, which speech hardly uses.
  if (t.surface === "今" && t.pos === "接頭詞") return { ...t, pos: "名詞", detail: "副詞可能", reading: "イマ" };
  // The ん of 思ってるんです and 思うんよ is の, which explains. After a plain verb it cannot be the ん of 知らん, not.
  // A ん with nothing before it is a grunt: ん？ or う～ん.
  if (t.surface === "ん" && prev && prev.pos !== "記号" && (t.detail === "非自立" || (t.pos === "助動詞" && prev.form === "基本形" && (prev.pos === "動詞" || prev.pos === "形容詞")))) {
    return { ...t, pos: "名詞", detail: "非自立", base: "の", form: "*", type: "*" };
  }
  if (t.surface === "ん" && (!prev || prev.pos === "記号")) return { ...t, pos: "感動詞", detail: "*", base: "ん", form: "*", type: "*" };
  // The そう of seeming follows a verb or describing word, as in 降りそう, 楽しそう and 元気そう. After
  // anything else, as in the 音楽そう and ですねそうで of unpunctuated captions, it is the そう of "yes, that".
  const seeming = prev && (["動詞", "形容詞", "助動詞"].includes(prev.pos) || ["形容動詞語幹", "ナイ形容詞語幹", "接尾"].includes(prev.detail));
  if (t.surface === "そう" && t.detail === "接尾" && !seeming) return { ...t, pos: "副詞", detail: "助詞類接続" };
  // The ちゃう of 散っちゃう, which IPAdic sometimes takes for a verb of its own.
  if (["ちゃう", "じゃう", "ちまう"].includes(t.base) && prev?.form === "連用タ接続") return { ...t, detail: "非自立" };
  return t;
}

const inflects = (t: Token) => t.pos === "動詞" || t.pos === "形容詞" || t.pos === "助動詞";
/** だ and です, but not the past ending of 学んだ, which IPAdic also spells だ. */
const copula = (t: Token) => t.pos === "助動詞" && (t.type === "特殊・ダ" || t.type === "特殊・デス");
/** The て of 食べて and the ちゃ of 食べちゃう, which only a helper verb can follow. */
const teForm = (t: Token) => t.pos === "助詞" && t.detail === "接続助詞" && ["て", "で", "ちゃ", "じゃ"].includes(t.surface);
const stem = (t: Token) => t.form.startsWith("連用");

/**
 * Endings that belong to the word before them: the た of 食べた, the て and いる
 * of 食べている, the し of 準備して. Each goes on one form of that word only, so
 * the で that starts a sentence stays a word of its own after 素晴らしい.
 */
function joinsPrevious(prev: Token, t: Token): boolean {
  if (prev.pos === "名詞" && prev.detail === "サ変接続") return t.pos === "動詞" && t.base === "する";
  // The さ of 読まされた, which IPAdic reads as される after 読ま, and the さ of おいしくなさそう.
  if (t.surface === "さ" && t.base === "する" && prev.type.startsWith("五段") && prev.form === "未然形") return true;
  if (t.surface === "さ" && t.detail === "接尾" && prev.base === "ない") return true;
  // Helper verbs and adjectives: the いる of 食べている, the ちゃう of 食べちゃう, the にくい of 分かりにくい.
  // Not after だ, or the いい of これでいい would be part of で. Nor the いい and ほしい
  // of 食べていい and 食べてほしい, which mean what they say on their own.
  if (t.pos === "動詞" && (t.detail === "非自立" || t.detail === "接尾")) return teForm(prev) || (inflects(prev) && !copula(prev));
  if (t.pos === "形容詞" && (t.detail === "非自立" || t.detail === "接尾")) return inflects(prev) && !copula(prev) && !teForm(prev);
  // Nothing but a helper verb follows a て: the です of 食べてです is its own word.
  if (!inflects(prev) || teForm(prev)) return false;
  // The そう of 降りそう and 楽しそう, seeming, but not the one of 降るそう, hearing that.
  if (t.surface === "そう" && t.detail === "接尾") return !copula(prev) && prev.form !== "基本形";
  // The じゃん of 行かないじゃん asks for agreement, as じゃない does after a word that is whole.
  if (t.base === "じゃん") return false;
  // After a word that is whole without them, these say something of their own: 行くべき, 行くらしい.
  if (t.base === "べし" || t.base === "らしい") return false;
  // です and だ are words of their own after anything, or tapping the です of 楽しかったです would find 楽しい.
  if (t.pos === "助動詞") return !copula(t);
  if (t.pos !== "助詞") return false;
  switch (t.surface) {
    case "て": case "ちゃ": case "たり": return stem(prev);
    // 読んで, and the で of 使わないで.
    case "で": case "じゃ": case "だり": return prev.form === "連用タ接続" || prev.form === "連用デ接続";
    case "ば": return prev.form.startsWith("仮定");
    default: return false;
  }
}

export function units(tokens: Token[]): Unit[] {
  const found: Unit[] = [];
  tokens.forEach((t, i) => {
    const last = found.at(-1);
    // The one です that is an ending: the past of 行きません is 行きませんでした. But すみません is a word of its own.
    const politePast = t.surface === "でし" && tokens[i - 1]?.surface === "ん" && tokens[i - 2]?.base === "ます" && !/^(す[みい]|済み)$/.test(tokens[i - 3]?.surface ?? "");
    if (last && i > 0 && (politePast || joinsPrevious(tokens[i - 1]!, t))) {
      last.tokens.push(t);
      last.end = t.end;
    } else found.push({ start: t.start, end: t.end, tokens: [t] });
  });
  return found;
}

/**
 * A guess no reader would make. Now and then kuromoji takes a wrong turn and
 * calls the rest of the line one unknown word starting with a small kana: the
 * ゃないですかせっかくねこう of 交流したいじゃないですか.
 */
export const lost = (t: Token) => !t.known && /^[\p{Script=Hiragana}ー]+$/u.test(t.surface) && (/^[ぁぃぅぇぉっゃゅょゎ]/.test(t.surface) || t.surface.length > 4);

/** Words that never start a longer one: うん, ええと, ね, and punctuation. */
export const standsAlone = (t: Token) => t.pos === "感動詞" || t.pos === "フィラー" || t.pos === "記号" || (t.pos === "助詞" && t.detail === "終助詞");
