import { meantFirst } from "./japaneseChoice";
import { conjugates, conjugation, ways } from "./conjugation";
import { FORMS, type Conjugation } from "./conjugationForms";
import { conjugationTables, type Table } from "./conjugationTable";
import { one, query } from "./db";
import { replaceDictionary } from "./dictionaryStore";
import { classMatches, deinflect, isJapanese, toHiragana } from "./japanese";
import { fittingFirst, meantHere } from "./particles";
import { downloadLatest, entriesIn } from "./jmdictRelease";
import { lost, standsAlone, tokenize, tokenizeLines, units, type Token, type Unit } from "./japaneseWords";
import { loadPitch } from "./pitchFile";
import { TITLES } from "./names";
import { maybeSomebody, nameAround, type Read } from "./namesInText";
import { loadWiktionary, lookupWiktionary, wiktionaryLoader } from "./wiktionary";

/**
 * Japanese to English lookup using JMdict, the dictionary behind Jisho and
 * Yomitan. It is published by the Electronic Dictionary Research and
 * Development Group under CC BY-SA 4.0, which requires crediting it wherever it
 * is shown.
 */

/** Goes up when `compact` changes what it keeps or db/pitch.tsv changes, so that a dictionary stored before that is loaded again. */
const JAPANESE_LOADER = 3;

type Form = { text: string; common: boolean; tags: string[] };
/** The lists of what it applies to hold "*" where that is everything. */
type Word = {
  id: string;
  kanji: Form[];
  kana: (Form & { appliesToKanji: string[] })[];
  sense: { partOfSpeech: string[]; misc: string[]; info: string[]; dialect: string[]; appliesToKanji: string[]; appliesToKana: string[]; gloss: { type: string | null; text: string }[] }[];
};

/** `limits` say where the meaning holds, such as "Kansai dialect". They belong with it wherever it is written, unlike the notes. */
export type Sense = { pos: string[]; notes: string[]; glosses: string[]; limits?: string[] };

/**
 * Only what a lookup shows. The full records are three times the size. `odd`
 * are the spellings and readings that are out of date, irregular, or rare, and
 * `readingOf` has the readings that go with some of the spellings only. The
 * same for a meaning with `kanji` or `kana`. `pitch` is the accent of the
 * readings that have a certain one.
 */
export type DictionaryData = { kanji: string[]; kana: string[]; odd?: string[]; readingOf?: Record<string, string[]>; pitch?: Record<string, number>; senses: (Sense & { kanji?: string[]; kana?: string[] })[] };

/** A word of a phrase as it is written there, its dictionary form, how it was made from that, and what it means there. */
export type Part = { text: string; word: string; steps: string[]; gloss: string; tapped: boolean };

/** What a lookup in any language answers with. */
export type LookupResult = {
  id: number;
  /** The dictionary form. */
  word: string;
  reading: string | null;
  /** After which sound of the reading the voice falls, or of the word when it is in kana, and 0 when it does not. Missing where that is not certain. See lib/pitch.ts. */
  pitch?: Record<string, number>;
  /** The word with its stress or its accent, in the languages whose dictionaries say so. See lib/accents.ts. */
  said?: string;
  /** Its spellings that are not shown because hardly anybody uses them. It may have been saved as one before. */
  unshown?: string[];
  /** The part of the text that matched. */
  matched: string;
  /** How many characters before the tapped point it begins, as the line is written. None when missing. */
  back?: number;
  /** How the matched form was made, such as ["causative", "past"]. */
  steps: string[];
  /** The same, explained piece by piece. Japanese only, and missing where it is not certain. */
  conjugation?: Conjugation | null;
  /** Its everyday forms, for a word that has any. Japanese only. */
  forms?: Table[];
  common: boolean;
  senses: Sense[];
  /** How many of the first senses are what the word means where it was tapped. Japanese particles only, and missing where the sentence does not settle it. */
  fitting?: number;
  /** What a phrase is made of. Japanese only, and missing where one of its words is not certain. */
  parts?: Part[];
};

export async function loadDictionary(language: string, log: (message: string) => void): Promise<void> {
  await (language === "ja" ? loadJapaneseDictionary(log) : loadWiktionary(language, log));
}

/** A name, as far as kuromoji can tell, and how it is read where that is known. */
export type Name = Pick<LookupResult, "matched" | "back"> & Partial<Read>;
/** `name` comes alone when the dictionary has nothing on it, and with results when they may be what was meant after all. */
export type Lookup = { results: LookupResult[]; name?: Name };

/**
 * Looks up the word at the start of `text`, whatever follows it. `before` is
 * the line up to there: in Japanese a tap can land in the middle of a word, on
 * the わ of 使わない, and the word is looked up from where it begins. In a
 * phrase, such as どうしたの, any tap finds the phrase first and then the word.
 */
export async function lookupAt(text: string, before: string, language: string): Promise<Lookup> {
  if (language !== "ja") return { results: await lookupWiktionary(text, language, before) };
  const { results, name } = await lookupJapanese(text, before);
  return { ...(name && { name }), results: results.map((r) => ({ ...r, forms: conjugationTables(r.word, r.reading, [...new Set(r.senses.flatMap((s) => s.pos))], r.senses[0]?.glosses[0] ?? "") })) };
}

/** The same answers for one word after another of a long Japanese text, without what only somebody reading them needs. `terms` is kept from one to the next. */
export const wordsAt = async (text: string, before: string, terms: Terms): Promise<LookupResult[]> => (await lookupJapanese(text, before, terms, true)).results;

export const lookup = async (text: string, language: string): Promise<LookupResult[]> => (await lookupAt(text, "", language)).results;

export async function dictionaryReady(language: string): Promise<boolean> {
  return (await one("SELECT 1 FROM dictionary_versions WHERE language = $1", [language])) !== null;
}

/** The dictionary was loaded by an older version of Zuke, which kept less of it. */
export async function dictionaryOutdated(language: string): Promise<boolean> {
  return (await one("SELECT 1 FROM dictionary_versions WHERE language = $1 AND loader < $2", [language, language === "ja" ? JAPANESE_LOADER : wiktionaryLoader(language)])) !== null;
}

const ODD = new Set(["oK", "iK", "rK", "io", "ok", "ik", "rk"]);
const DIALECTS: Record<string, string> = {
  bra: "Brazil", hob: "Hokkaido dialect", ksb: "Kansai dialect", ktb: "Kanto dialect", kyb: "Kyoto dialect", kyu: "Kyushu dialect", nab: "Nagano dialect", osb: "Osaka dialect",
  rkb: "Okinawa dialect", thb: "Tohoku dialect", tsb: "Kochi dialect", tsug: "Tsugaru dialect",
};
const GLOSS: Record<string, string> = { literal: "literally: ", figurative: "figuratively: " };

function compact(word: Word, pitch: Record<string, number> | undefined): { id: number; common: boolean; data: DictionaryData; terms: string[] } {
  // Search-only spellings are misspellings and rarities. They are found, but not shown.
  const shown = (forms: Form[]) => forms.filter((f) => !f.tags.includes("sK") && !f.tags.includes("sk")).map((f) => f.text);
  const all = [...word.kanji, ...word.kana].map((f) => f.text);
  const odd = [...word.kanji, ...word.kana].filter((f) => f.tags.some((t) => ODD.has(t))).map((f) => f.text);
  const readingOf = Object.fromEntries(word.kana.filter((k) => !k.appliesToKanji.includes("*")).map((k) => [k.text, k.appliesToKanji]));
  const some = (list: string[]) => (list.includes("*") ? undefined : list);
  return {
    id: Number(word.id),
    common: [...word.kanji, ...word.kana].some((f) => f.common),
    data: {
      kanji: shown(word.kanji),
      kana: shown(word.kana),
      ...(odd.length && { odd }), ...(word.kanji.length && Object.keys(readingOf).length && { readingOf }), ...(pitch && { pitch }),
      senses: word.sense.map((s) => ({
        pos: s.partOfSpeech, notes: [...s.misc, ...s.info], glosses: s.gloss.map((g) => (GLOSS[g.type ?? ""] ?? "") + g.text),
        limits: s.dialect.length ? s.dialect.map((d) => DIALECTS[d] ?? "dialect") : undefined, kanji: some(s.appliesToKanji), kana: some(s.appliesToKana),
      })),
    },
    terms: [...new Set([...all, ...all.map(toHiragana)])],
  };
}

/** Downloads and loads the dictionary. */
async function loadJapaneseDictionary(log: (message: string) => void): Promise<void> {
  const { version, file } = await downloadLatest("jmdict-eng", log);
  const pitches = await loadPitch();

  const count = await replaceDictionary({
    language: "ja", loader: JAPANESE_LOADER, least: 100_000,
    count: "SELECT count(*), count(*) FILTER (WHERE common) AS common, (SELECT count(*) FROM dictionary_terms) AS terms FROM dictionary_entries",
  }, async (db) => {
    await db.query("DELETE FROM dictionary_entries");
    let batch: ReturnType<typeof compact>[] = [];
    const flush = async () => {
      if (batch.length === 0) return;
      await db.query(
        "INSERT INTO dictionary_entries (id, common, data) SELECT * FROM unnest($1::int[], $2::boolean[], $3::jsonb[]) ON CONFLICT DO NOTHING",
        [batch.map((w) => w.id), batch.map((w) => w.common), batch.map((w) => JSON.stringify(w.data))],
      );
      const pairs = batch.flatMap((w) => w.terms.map((t) => [t, w.id] as const));
      await db.query("INSERT INTO dictionary_terms (term, entry_id) SELECT * FROM unnest($1::text[], $2::int[]) ON CONFLICT DO NOTHING", [pairs.map((p) => p[0]), pairs.map((p) => p[1])]);
      batch = [];
    };
    for await (const word of entriesIn<Word>(file)) {
      batch.push(compact(word, pitches.get(Number(word.id))));
      if (batch.length >= 2000) await flush();
    }
    await flush();
    return version;
  });
  await query("ANALYZE dictionary_terms");
  log(`dictionary ready: ${count} words`);
}

/** The most used come first. 今日 has five, and the rest would only be noise on a flashcard. */
const READINGS_SHOWN = 2;

/**
 * An entry as it is shown for `term`, the spelling or reading that the text has
 * in its dictionary form. What JMdict marks as out of date, irregular, or rare
 * is only shown where the text itself writes it so: それ is not 其れ, nor 東京
 * とうけい. `first` are the readings to put in front.
 */
function asWritten({ kanji, kana, odd = [], readingOf = {}, pitch = {}, senses }: DictionaryData, term: string, first: string[]): Pick<LookupResult, "word" | "reading" | "pitch" | "unshown" | "senses"> {
  const inKana = kana.includes(term);
  const usual = (form: string) => form === term || !odd.includes(form);
  const reads = (reading: string, spelling: string) => readingOf[reading]?.includes(spelling) ?? true;
  // バネ is a way to write ばね, not a reading of its own. The spellings are those of ばね.
  const said = !inKana || kanji.some((k) => reads(term, k)) ? term : kana.find((k) => toHiragana(k) === toHiragana(term) && kanji.some((s) => reads(k, s))) ?? term;
  const spelling = kanji.includes(term) ? term : kanji.find((k) => usual(k) && (!inKana || reads(said, k)));
  const word = spelling ?? (kanji.length && inKana ? term : kana.find(usual) ?? kana[0]!);
  // Kanji can be read in more than one way, and which it was is only guessed. Kana leave nothing to guess.
  const readings = !spelling ? [] : inKana ? [said] : [...new Set([...first, ...kana])].filter((r) => usual(r) && reads(r, spelling)).slice(0, READINGS_SHOWN);
  if (spelling && !readings.length) readings.push(kana[0]!);
  const unshown = kanji.filter((k) => !usual(k) || !spelling);

  const heard = inKana ? [term, said] : readings;
  const falls = Object.fromEntries((spelling ? readings : [word]).flatMap((r) => (pitch[r] === undefined ? [] : [[r, pitch[r]]])));
  return {
    word, reading: readings.join("、") || null, ...(Object.keys(falls).length && { pitch: falls }), ...(unshown.length && { unshown }),
    senses: senses.flatMap(({ kanji: ofWords, kana: ofReadings, limits = [], ...sense }) => {
      // A word written in kana may be any of its spellings, so a meaning that only another one has is shown with that one.
      const otherWord = ofWords && !ofWords.includes(word);
      if ((otherWord && !inKana) || (ofReadings && !heard.some((r) => ofReadings.includes(r)))) return [];
      const otherReading = ofReadings && !ofReadings.includes(readings[0] ?? term) && ofReadings.filter((r) => readings.includes(r));
      const all = [...limits, ...[otherWord && ofWords.slice(0, 2), otherReading].flatMap((forms) => (forms && forms.length ? `only as ${forms.join("、")}` : []))];
      return [{ ...sense, ...(all.length && { limits: all }) }];
    }),
  };
}

const LONGEST_WORD = 16;

/**
 * Particles the longest match joins to the start of the next word: は and です
 * read as 派手, の and コミュニティ as 鋸. Only these, because the browser's idea
 * of a word is no better a guide in general: it takes the いるか of 住んでいるか
 * for one word, a dolphin. も, ね, and よ are left out, since the browser splits
 * もらう, ねこ, and よかった after them about as often as they join anything.
 */
const PARTICLES = new Set("はがのにかとでをへやなてば");
const japaneseWords = new Intl.Segmenter("ja", { granularity: "word" });

/** Puts the particle first when the best match runs from it into the middle of the next word. */
function particleFirst<T extends LookupResult>(text: string, results: T[]): T[] {
  const words = [...japaneseWords.segment(text)].slice(0, 8);
  const tapped = words[0]?.segment;
  const best = results[0];
  if (!best || !tapped || !PARTICLES.has(tapped) || best.matched.length <= tapped.length) return results;
  if (words.some((w) => w.index + w.segment.length === best.matched.length)) return results;
  const alone = results.filter((r) => r.matched === tapped);
  // で the particle, rather than 出 read で.
  const particle = alone.find((r) => r.senses.some((s) => s.pos.includes("prt"))) ?? alone[0];
  return particle ? [particle, ...results.filter((r) => r !== particle)] : results;
}
/** Parts of speech that hold a sentence together rather than name anything. */
const GRAMMAR = new Set(["prt", "aux", "aux-v", "aux-adj", "cop"]);
type Analysis = { tokens: Token[]; units: Unit[]; ends: Set<number> };

/**
 * `from` is where the tap landed, and `breaks` where caption lines meet. Only
 * text from the tap on is read again when kuromoji loses its way.
 */
async function analyze(line: string, from: number, breaks: number[]): Promise<Analysis | null> {
  const near = (t: Token) => t.end > from && t.start < from + LONGEST_WORD;
  try {
    let tokens = await tokenizeLines(line, breaks);
    // Read without what came before, which is often what led it astray.
    if (tokens.some((t) => near(t) && lost(t))) {
      const rest = await tokenizeLines(line.slice(from), breaks.filter((b) => b > from).map((b) => b - from));
      tokens = rest.map((t) => ({ ...t, start: t.start + from, end: t.end + from }));
    }
    if (tokens.some((t) => near(t) && lost(t))) return null;
    return { tokens, units: units(tokens), ends: new Set(tokens.map((t) => t.end)) };
  } catch (err) {
    // Lookups still work without it, only less sure of where words end.
    console.error("Japanese word analysis unavailable:", err);
    return null;
  }
}

/** Taken in by a longer match only alongside one another: お茶, あの方, 日本語. */
const NOMINAL = new Set(["名詞", "接頭詞", "連体詞"]);
/** Entries that are allowed to run across words: という, なので, 一緒に, そういう. */
const PHRASES = new Set(["exp", "conj", "adv", "pn", "adj-pn"]);
/** Words that only hold a sentence together: the な, の, and で of なので. */
const linking = (t: Token) => t.pos === "助詞" || t.pos === "助動詞" || (t.detail === "非自立" && (t.surface === "の" || t.surface === "ん"));

/**
 * Particles and endings that mean something together that the first of them does
 * not say: 9時までに is by nine, and まで until. JMdict files them as sayings,
 * along with many that say no more than their parts, like ものを and では.
 */
const GROUPS = new Set([
  "までに", "よりも", "さえも", "としても", "としては", "にかけては", "からって", "からといって", "からと言って", "ばかりでなく", "だけでいい", "くらいなら", "どころではない",
  "ような", "ようだ", "ようです", "だよね", "かもね", "っていうか", "って言うか", "というか", "と言うか", "ってのは", "あのね", "あのさ",
]);

/**
 * What people say as one, which kuromoji takes apart or finds something else in:
 * いってきます is not 言ってきます, and しょうがない not about ginger.
 */
const SAYINGS = new Set([
  "しょうがない", "仕方ない", "しかたない", "とんでもない", "なんともない", "何ともない", "大したことない", "どうりで", "ていうか", "つーか", "とりま", "なんなら", "何なら",
  "またね", "じゃあね", "いってきます", "いってらっしゃい", "いらっしゃいませ", "おつかれ", "ごちそうさまでした", "ご馳走様でした",
  "何それ", "何これ", "おはようございます", "おめでとうございます", "ありがとうございます", "ありがとうございました", "腹減った", "うっせー", "うっせえ", "かっけー", "かっけえ", "やべー", "やべえ", "きもい", "うざい",
]);

/**
 * How words are read in speech, where kuromoji and JMdict put a formal reading
 * first: 日本 as にほん rather than にっぽん, 二十日 as はつか.
 */
const SAID_AS: Record<string, string> = {
  日本: "にほん", 日本人: "にほんじん", 明日: "あした", 昨日: "きのう", 一昨日: "おととい", 明後日: "あさって", この間: "このあいだ", 一人: "ひとり", 二人: "ふたり", 私: "わたし", 眼鏡: "めがね",
  二日: "ふつか", 三日: "みっか", 四日: "よっか", 五日: "いつか", 六日: "むいか", 七日: "なのか", 八日: "ようか", 九日: "ここのか", 十日: "とおか", 二十日: "はつか",
};

/** Kanji and katakana say which word it is. In kana, words that only meet spell others too easily. */
const WRITTEN = /[\p{Script=Han}\p{Script=Katakana}]/u;
/** What can follow a noun without making another word of its end, as 者 does with the 技術 of 運転技術者. */
const AFTER_NOUNS = new Set([..."的中用等風達様内外後前側間時目化"]);
/** How long a saying has to be before its words hardly ever meet by chance: 上から目線, 何でもいい. */
const SAYING = 5;
const CONTENT = new Set(["名詞", "動詞", "形容詞", "副詞", "接頭詞", "連体詞"]);

/**
 * Whether these pieces are one word that IPAdic does not have, spelled as JMdict has it: 各駅停車, 飲み会, 高さ, 神々,
 * 使い回す. Its first piece alone would mislead, as "high" for 高さ does. But not where they only meet: the 中, 英語 of
 * シェアハウスの中英語に is not Middle English, nor the 朝, 起き of 朝起きて an early riser.
 */
function joined(analysis: Analysis, pieces: Token[], senses: Sense[], common: boolean): boolean {
  const [first, last] = [pieces[0], pieces.at(-1)], at = analysis.tokens.indexOf(first!);
  if (!first || !last || pieces.length < 2) return false;
  const [prev, next] = [analysis.tokens[at - 1], analysis.tokens[at + pieces.length]];
  const is = (kind: RegExp) => senses.some((s) => s.pos.some((p) => kind.test(p)));
  const ends = analysis.units.some((u) => u.end === last.end);
  if (last.surface === "々") return pieces.length === 2;
  if (ends && senses.some((s) => s.pos.includes("exp")) && last.end - first.start >= SAYING && !pieces.some(standsAlone)) {
    // The 所ではない of 住むのによい所ではない is about a place, not a time.
    const [, second, third] = pieces, content = pieces.filter((t) => CONTENT.has(t.pos) && !["接尾", "数", "非自立"].includes(t.detail) && t.base !== "ない");
    // Each word of こうやって見る and ちょっと難しい says what it always does.
    if ((first.pos === "動詞" && ["て", "で"].includes(second!.surface) && third?.pos === "動詞") || (first.pos === "副詞" && last.pos === "形容詞")) return false;
    return content.includes(first) || (first.detail === "非自立" && content.length > 0);
  }
  // 基本的に, 久しぶりに, 逆に. Not 外に, which is outside far more often than "in addition", nor where the noun has its own
  // part in the sentence: その試みに成功した, 種類別に.
  if (first.pos === "名詞" && last.surface === "に") {
    const said = !prev || !(prev.pos === "連体詞" || prev.detail === "連体化" || (prev.pos === "名詞" && !["副詞可能", "代名詞"].includes(prev.detail)));
    return said && (last.start - first.start > 1 || ["逆", "別"].includes(first.surface)) && is(/^adv/);
  }
  // 薄い本 is a thin book far more often than what JMdict has it as, and 高さ and 楽しげ do not have the い.
  const begins = { 名詞: !["接尾", "数", "非自立"].includes(first.detail), 接頭詞: true, 形容詞: first.detail === "自立" && (common || first.surface !== first.base), 動詞: first.detail === "自立" && first.form.startsWith("連用") }[first.pos];
  if (!begins) return false;
  // モテる, モテたい, 告る: verbs whose stem IPAdic takes for a noun.
  if (first.pos === "名詞" && pieces.slice(1).every((t) => t.pos === "助動詞")) return ends && (first.detail === "ナイ形容詞語幹" || is(/^v(?!s$|i$|t$)/));
  if (!pieces.every((t) => NOMINAL.has(t.pos) || t.pos === "動詞" || t.pos === "形容詞")) return false;
  // Somebody looking for words says 今, 今. And the end of the word before is not the start of this one: the 捨離 of 断捨離,
  // the 前, 彼 of この前彼に会った.
  if (first.surface.length === 1 && (prev?.pos === "名詞" || (prev?.pos === "連体詞" && first.detail === "副詞可能") || (pieces.length === 2 && first.surface === last.surface))) return false;
  if (last.pos === "名詞") return (first.detail !== "代名詞" || last.detail !== "代名詞") && last.detail !== "数" && is(/^(n|adj-n|vs|adv|exp)/) && !(next?.detail === "接尾" && /^\p{Script=Han}$/u.test(next.surface) && !AFTER_NOUNS.has(next.surface));
  if (first.pos === "名詞" && last.pos === "形容詞") return ends;
  if (first.pos === "動詞" && ends && is(/^v(?!s$|i$|t$)/)) return true;
  // A verb that is a noun by now, as in 鍵開けの専門家, not one still said of somebody, as in お酒飲みたい.
  if (last.pos !== "動詞" || !last.form.startsWith("連用") || !is(/^n/)) return false;
  if (!next || next.pos === "名詞" || next.pos === "記号" || next.detail === "自立") return next?.base !== "する" || is(/^vs/);
  if (next.surface === "に") return last.surface.length > 1;
  return (next.pos === "助詞" && next.detail !== "接続助詞") || ["だ", "です"].includes(next.base);
}

/**
 * Whether a match reads the line the way kuromoji does. It has to end where a
 * word ends, which rules out the 猫 in ね|これ. A match longer than the word
 * tapped has to be a set phrase, particles, or nouns that run together, and
 * never run past an うん or a ね, which rules out 運送 for うん|そう and 海豚
 * for いる|か.
 */
function fits(analysis: Analysis, from: number, matched: string, senses: Sense[], common: boolean, spelled: boolean): boolean {
  const end = from + matched.length;
  if (!analysis.ends.has(end)) return false;
  const unit = analysis.units.find((u) => u.start <= from && from < u.end);
  if (unit && end <= unit.end) return true;
  const spanned = analysis.tokens.filter((t) => t.start >= from && t.end <= end);
  if (spelled && WRITTEN.test(matched) && joined(analysis, spanned, senses, common)) return true;
  // Not into the middle of a word: the もし of 病気もして is も and して.
  if (!analysis.units.some((u) => u.end === end)) return false;
  if (SAYINGS.has(matched)) return true;
  // なんだ that opens what is said is 何だ: "oh, that" or "what the". After something else, as in これはなんだ, it asks what that is.
  const before = analysis.tokens[analysis.tokens.indexOf(spanned[0]!) - 1];
  if (matched === "なんだ" && spanned[0]?.surface === "なん" && (!before || before.pos === "記号")) return senses.some((s) => s.pos.includes("int"));
  // Nor past the か of かな, which ends the sentence: the どう, か, な of どうかな is not どうか, please.
  if (spanned.length > 1 && spanned.at(-1)!.surface === "か" && analysis.tokens.find((t) => t.start === end)?.detail === "終助詞") return false;
  // Particles that make one together: the よね and かな that end a sentence, the には of 日本には.
  if (GROUPS.has(matched) && spanned.every((t) => linking(t) || t.detail === "非自立" || t.pos === "フィラー" || t.pos === "感動詞")) return true;
  if (spanned.every((t) => t.pos === "助詞")) return senses.some((s) => s.pos.includes("prt") && !s.notes.includes("arch"));
  // A sound can be taken apart too: うわっ into う and わっ. But はい, はい is hardly the はいはい that says "whatever".
  if (spelled && spanned[0]?.surface.length === 1 && spanned.every((t) => t.pos === "感動詞") && senses.some((s) => s.pos.includes("int"))) return true;
  if (spanned.some(standsAlone)) return false;
  // Nouns run together into one, like 日本人 and お茶, but two nouns side by side are
  // not always a word: the 中, 英語 of シェアハウスの中英語に is not Middle English.
  // なんだい asks what something is, and is not 難題, a difficult problem.
  if (matched === "なんだい") return false;
  if (spanned.every((t) => NOMINAL.has(t.pos))) return common || spanned.some((t) => t.pos !== "名詞" || t.detail === "接尾") || /^[\p{Script=Katakana}ー]+$/u.test(matched);
  // Not from the end of another word: the 時に of 3時に is not "by the way".
  const first = spanned[0];
  if (!first || first.detail === "接尾") return false;
  // A rare phrase is more likely words that happen to meet: それを is "that" and を, not "even so".
  // Only grammar is taken on its own say-so, like the なので of な|の|で.
  // The こと of 不思議なことに and the とき of 食べるときに are what is said of them, so with に they are not "especially" and "by the way".
  const phrase = (p: string) => PHRASES.has(p) && (p !== "pn" || first.detail === "代名詞") && (p !== "adv" || first.detail !== "非自立" || !["こと", "とき"].includes(first.surface));
  if (common && senses.some((s) => s.pos.some(phrase))) return true;
  // Sayings that end in the verb said, spelled as they usually are: 喉が乾く, 気になる, but not the よくする of 僕もよくする.
  const last = analysis.units.find((u) => u.start < end && end <= u.end)?.tokens[0];
  if (spelled && first.detail !== "非自立" && (first.pos === "名詞" || first.pos === "形容詞") && (last?.pos === "動詞" || last?.pos === "形容詞") && senses.some((s) => s.pos.some((p) => /^(v(?!s$|i$|t$)|adj-i)/.test(p)))) return true;
  // Adverbs made from a describing word, such as 確かに and 気軽に.
  if (first.detail === "形容動詞語幹" || first.pos === "副詞" || first.pos === "形容詞") return senses.some((s) => s.pos.some((p) => p === "adv" || p === "conj"));
  return spanned.every(linking) && senses.some((s) => s.pos.some((p) => p === "conj" || p === "prt" || p.startsWith("aux")));
}

/** JMdict's parts of speech that each of IPAdic's can be, by its part of speech and then by that and its kind. */
const SAME_KIND: Record<string, (pos: string) => boolean> = {
  名詞: (p) => /^(n|pn|adj-na|adj-no|vs|ctr|suf|num|exp)/.test(p),
  // What follows a number or a word: the 代 of 20代, the 長 of 編集長. JMdict files some
  // as plain nouns, so the reading decides: 代 is だい, not よ, the world. And the そう of
  // 楽しそう, seeming, which JMdict files with the endings.
  "名詞/接尾": (p) => /^(suf|ctr|n|aux)/.test(p),
  // Not a suffix: the えい of 私もえい！, hyah!, which kuromoji takes for a name, is not the えい of 良い.
  "名詞/固有名詞": (p) => /^(n|pn|adj-no|exp)/.test(p),
  "名詞/非自立": (p) => /^(n|pn|adj-na|adj-no|suf|exp|prt|aux)/.test(p),
  動詞: (p) => /^v(?!s$)/.test(p) || p === "aux-v",
  形容詞: (p) => p.startsWith("adj-i") || p === "aux-adj",
  助動詞: (p) => p.startsWith("aux") || p === "cop" || p === "exp",
  助詞: (p) => p === "prt" || p === "conj",
  副詞: (p) => p.startsWith("adv") || p === "n-adv",
  連体詞: (p) => p === "adj-pn" || p === "adj-f",
  // The で or でも that starts a sentence, which JMdict files under its particle.
  接続詞: (p) => p === "conj" || p === "prt" || p === "int",
  感動詞: (p) => p === "int",
  フィラー: (p) => p === "int",
  接頭詞: (p) => p === "pref",
};

const kindOf = (t: Token): ((pos: string) => boolean) | undefined => SAME_KIND[`${t.pos}/${t.detail}`] ?? SAME_KIND[t.pos];

/**
 * The senses to show first for words that hold a sentence together, by what
 * kuromoji took them for: "so" for the で that starts a sentence, "no" for いや.
 * Only these, since a noun's senses are all nouns anyway. Not fillers: JMdict's
 * interjection senses for まあ and なんか are "oh dear!" and "so what?".
 */
const SENSE_FIRST: Record<string, (pos: string) => boolean> = {
  接続詞: (p) => p === "conj" || p === "int",
  "助詞/接続助詞": (p) => p === "conj",
  助詞: (p) => p === "prt",
  感動詞: (p) => p === "int",
  副詞: (p) => p.startsWith("adv"),
  連体詞: (p) => p === "adj-pn",
  助動詞: (p) => p.startsWith("aux") || p === "cop",
};

/** The senses that pass `test` first, the rest after, each in JMdict's order. */
const front = <S extends Sense>(senses: S[], test: (s: Sense) => boolean) => [...senses.filter(test), ...senses.filter((s) => !test(s))];

/**
 * Senses in the order to show them. `kind` puts the kind kuromoji took the word
 * for first, as SENSE_FIRST has it. A particle that ends a sentence shows what it
 * does there: the な of 違うな wonders, and only after a verb can it be "don't".
 * An interjection asked shows its question: the ん of ん？ is "huh?", not "yes".
 */
function orderSenses<S extends Sense>(senses: S[], kanji: string[], token: Token | undefined, prev: Token | undefined, next: Token | undefined, kind?: (pos: string) => boolean): S[] {
  const lead = kanji.map((k) => SENSE_LEAD[k]).find((i) => i !== undefined);
  let ordered = lead !== undefined && senses[lead] ? front(senses, (s) => s === senses[lead]) : senses;
  if (kind) ordered = front(ordered, (s) => s.pos.some(kind));
  if (token?.pos === "感動詞" && next && /^[？?]/.test(next.surface)) ordered = front(ordered, (s) => s.pos.includes("int") && s.glosses.some((g) => g.endsWith("?")));
  if (token?.detail === "終助詞") {
    const forbids = token.surface === "な" && prev?.pos === "動詞" && prev.detail === "自立" && prev.form === "基本形" && !UNBIDDEN.has(prev.base);
    ordered = front(ordered, (s) => s.notes.some((n) => (forbids ? /prohibitive/ : /sentence[- ]end/).test(n)));
  }
  // The の of 行くのが and the ん of 思ってるんです make what comes before a thing, or explain.
  // Neither is the の of 僕の, mine.
  if (token?.pos === "名詞" && token.detail === "非自立" && token.base === "の") ordered = front(ordered, (s) => s.glosses.some((g) => g.startsWith("nominaliz")) || s.notes.some((n) => /sentence[- ]end/.test(n)));
  return ordered;
}

/** Verbs nobody is told not to do, so the な after them wonders: 違うな, あるな. */
const UNBIDDEN = new Set(["ある", "いる", "違う", "思う", "分かる", "できる", "見える", "聞こえる", "要る"]);

/** JMdict's verb classes for IPAdic's: 居る, not 要る, for the いる of 人がいる. */
const VERB_CLASS: [string, string][] = [["一段", "v1"], ["五段", "v5"], ["サ変", "vs"], ["カ変", "vk"]];

/**
 * Whether an entry is the word kuromoji took it for, in spelling or sound and
 * in kind: the particle で rather than 出, the filler あの rather than あの the
 * pronoun, 人 read にん after a number, 辛かった read つらかった. It only decides
 * between entries that are otherwise as likely, since kuromoji is not always
 * right: it reads the 方 of 有名な方 as ほう.
 */
function agrees(analysis: Analysis, from: number, matched: string, kanji: string[], kana: string[], senses: Sense[]): boolean {
  const first = analysis.tokens.find((t) => t.start === from);
  if (!first) return false;
  const kind = kindOf(first);
  const pos = senses.flatMap((s) => s.pos);
  if (!kind || !pos.some(kind)) return false;
  const conjugates = VERB_CLASS.find(([type]) => first.pos === "動詞" && first.type.startsWith(type));
  if (conjugates && !pos.some((p) => p.startsWith(conjugates[1]))) return false;
  const base = first.base === "*" ? first.surface : first.base;
  // A match of several words, read as kuromoji heard them together: 何時 as なんじ in 今何時ですか, not いつ.
  const across = analysis.tokens.filter((t) => t.start >= from && t.end <= from + matched.length);
  if (across.length > 1 && across.every((t) => NOMINAL.has(t.pos)) && /\p{Script=Han}/u.test(matched)) return kana.map(toHiragana).includes(toHiragana(across.map((t) => t.reading).join("")));
  const heard = soundsLike(first, kanji, kana);
  if (heard !== null) return heard;
  if (kanji.includes(base)) return true;
  // A word written in kana is only a kanji entry's if that is how the entry is usually written: こと is 事, but the の of 行くの is not 野.
  return kana.includes(base) && (kanji.length === 0 || inKana(kanji, senses));
}

/** Whether an entry with kanji is usually written in kana anyway: こと for 事, or とき for 時. */
const inKana = (kanji: string[], senses: Sense[]) => senses.some((s) => s.notes.includes("uk")) || kanji.some((k) => OFTEN_IN_KANA.has(k));

/**
 * Whether an entry spelled with the kanji kuromoji read is read the way it
 * heard them, which for a word with an ending is only as far as the ending:
 * the つら of 辛かっ. Null when there is nothing to go by.
 */
function soundsLike(token: Token | undefined, kanji: string[], kana: string[]): boolean | null {
  if (!token?.reading || !/\p{Script=Han}/u.test(token.surface)) return null;
  const base = token.base === "*" ? token.surface : token.base;
  if (!kanji.includes(base)) return null;
  const reading = toHiragana(token.reading);
  const ending = /\p{Script=Hiragana}*$/u.exec(base)![0];
  return kana.map(toHiragana).some((k) => (token.surface === base ? k === reading : k.endsWith(ending) && reading.startsWith(k.slice(0, k.length - ending.length))));
}

/**
 * Words usually written in kanji that JMdict does not mark as often written in
 * kana, but that speech and captions write in kana all the time: the いう of
 * という, the しれ of かもしれない.
 */
const OFTEN_IN_KANA = new Set(["言う", "知れる", "誰", "時", "後", "方", "中", "今", "本当", "多分", "何", "何で", "何か", "良い", "思う", "全部", "普通", "訳", "内", "所", "頃", "皆", "来る", "取る"]);

/**
 * What to show when nothing fits kuromoji's reading. Mostly it misread the
 * speech, calling the うんそう of うん, そう one noun, and the dictionary's own
 * answer is the better one. But a piece of a name is no answer at all: the マイ
 * of マイケル is not "my", nor the オケ of オケジャパニーズ an orchestra. In an
 * unknown katakana word, a long enough part is kept, like the イマーシブ of
 * イマーシブリスニング and the パフェ of パンダパフェ.
 */
function unfitting(analysis: Analysis, from: number, all: Ranked[]): Ranked[] {
  const token = analysis.tokens.find((t) => t.start <= from && from < t.end);
  if (!token) return all;
  if (aName(analysis, token)) return [];
  // A sound somebody makes is not a word that happens to be written like it, or like a part of it: うう is not 植う, to plant, or 兎.
  if (token.pos === "感動詞") return all.filter((r) => !r.doubtful && from + r.matched.length >= token.end);
  if (!token.known && /^[\p{Script=Katakana}ー]+$/u.test(token.surface)) return all.filter((r) => r.matched.length >= 3);
  return all;
}

/**
 * Whether kuromoji is right to read a word as a name. Not a word it does not
 * know, which it calls a name too, like イマーシブラーニング. In hiragana, kuromoji
 * often mistakes speech for names: the ますよ of ありますよ, or the うま and いね
 * of おうまいね. So a name in hiragana has to be long enough, alone, and not
 * follow a word with an ending or a prefix, as with the けいすけ of けいすけです.
 */
function aName(analysis: Analysis, token: Token): boolean {
  if (token.pos !== "名詞" || token.detail !== "固有名詞" || !token.known) return false;
  if (!/^[\p{Script=Hiragana}ー]+$/u.test(token.surface)) return true;
  const at = analysis.tokens.indexOf(token);
  const [previous, next] = [analysis.tokens[at - 1], analysis.tokens[at + 1]];
  const named = (t: Token | undefined) => t?.detail === "固有名詞";
  return token.surface.length >= 3 && !named(previous) && !named(next) && !["動詞", "助動詞", "形容詞", "接頭詞"].includes(previous?.pos ?? "");
}

/** What an entry says when it is about somebody or an animal, who can be called さん themselves, as with 守衛さん, the guard. Or about the place that has the name. */
const SOMEBODY = /^[A-Z]|\b(person|people|man|woman|boy|girl|child|baby|son|daughter|father|mother|parent|wife|husband|brother|sister|guard|hero|warrior|soldier|saint|priest|monk|god|goddess|devil|demon|king|queen|prince|princess|nobility|nobleman|lord|servant|retainer|teacher|student|expert|master|player|fielder|doctor|dealer|merchant|animal|bird|fish|spp?\.)|\([A-Z][a-z]+ [a-z]+\)/;

/** kuromoji takes names in katakana that it does not know apart: フリーレン into フリー, free, and レン, which it knows as a name. */
function inOnePiece(tokens: Token[], tap: number): Token[] {
  const katakana = (t: Token | undefined) => t !== undefined && /^[\p{Script=Katakana}ー]+$/u.test(t.surface);
  let first = tokens.findIndex((t) => t.start <= tap && tap < t.end);
  if (!katakana(tokens[first])) return tokens;
  let last = first;
  while (katakana(tokens[first - 1])) first--;
  while (katakana(tokens[last + 1])) last++;
  const pieces = tokens.slice(first, last + 1);
  if (pieces.length < 2 || pieces[0]!.surface.startsWith("ー") || pieces.every((t) => t.known && t.kind !== "人名")) return tokens;
  const whole = { ...pieces[0]!, end: pieces.at(-1)!.end, surface: pieces.map((t) => t.surface).join(""), base: "*", reading: "", known: false, pos: "名詞", detail: "固有名詞", kind: "人名" };
  return [...tokens.slice(0, first), whole, ...tokens.slice(last + 1)];
}

/**
 * Whether the word tapped is a name, and which of the words found it can still be. kuromoji knows names as such, but it
 * takes everyday words for them too. So a word goes only when it is plainly something else, as solder is for 半田さん,
 * and otherwise stays beside the name.
 */
function named(analysis: Analysis, tap: number, found: Ranked[], start: number): { token: Token; found: Ranked[] } | null {
  const tokens = inOnePiece(analysis.tokens, tap);
  const at = tokens.findIndex((t) => t.start <= tap && tap < t.end);
  const token = tokens[at];
  if (token?.pos !== "名詞" || token.detail === "接尾" || start < token.start) return null;
  const next = tokens[at + 1];
  const person = (t: Token | undefined) => t?.detail === "固有名詞" && t.kind === "人名";
  const titled = TITLES.has(next?.surface ?? "");
  // 花子さん is a ghost to JMdict, but mostly just Hanako. お母さん is no name, and neither is 日本語.
  if (found.some((r) => start + r.matched.length > token.end)) return titled && person(token) && token.surface.length > 1 && found[0]!.matched === token.surface + next!.surface ? { token, found } : null;

  const spelled = /\p{Script=Han}/u.test(token.surface);
  const whole = found.filter((r) => start + r.matched.length === token.end);
  // The title comes after the last of the names: 岡本信彦さん.
  if (!titled && !(person(next) && TITLES.has(tokens[at + 2]?.surface ?? ""))) {
    // One character alone is mostly a word that was cut short: the 渡 of 渡たんだ.
    if (spelled && [...token.surface].length === 1) return null;
    // Kanji right after it that is no name shows that kuromoji ended the word too soon: the 春野 of 春野菜.
    if (spelled && next && /^\p{Script=Han}$/u.test(next.surface) && next.kind !== "地域" && !person(next)) return null;
    // A word of old is less likely than the name kuromoji read: たけし is not 武し, brave.
    return aName(analysis, token) && whole.every((r) => r.senses.every((s) => s.notes.includes("arch"))) ? { token, found: [] } : null;
  }
  if (spelled) {
    // A word kuromoji does not know is as good a name as any, unless JMdict has it.
    if (token.known ? !["人名", "地域"].includes(token.kind) || token.surface.endsWith("屋") : whole.length > 0) return null;
    // One character is many things: 竜殿 is a dragon. But 翔くん has nothing to do with 翔る, to fly.
    const itself = whole.filter((r) => r.steps.length === 0);
    return { token, found: [...token.surface].length === 1 || itself.some((r) => r.senses.some((s) => s.glosses.some((g) => SOMEBODY.test(g)))) ? itself : [] };
  }
  const likely = whole.filter((r) => r.exact);
  if (/^\p{Script=Hiragana}/u.test(token.surface)) return person(token) ? { token, found: likely.filter((r) => r.common) } : null;
  // In katakana, a word that is written so is what was meant: ラマさん is a llama.
  return likely.length === 0 && /^[\p{Script=Katakana}ー・]{2,}$/u.test(token.surface) && (person(token) || !token.known) ? { token, found: [] } : null;
}

/** How many characters at the end of `before` are, once tidied, `lead`. */
function writtenLength(before: string, lead: string): number {
  for (let k = 1; k <= before.length; k++) if (before.slice(-k).normalize("NFKC") === lead) return k;
  return 0;
}

/**
 * The forms of ます, です, and だ, which the endings for verbs do not cover:
 * ません would otherwise be ませ, a command, and だったら plain だ.
 */
const POLITE_AND_PLAIN: Record<string, string[]> = {
  ません: ["negative"], ませんでした: ["negative", "past"], ました: ["past"], ましょう: ["volitional"],
  でした: ["past"], でしょう: ["probably"], でしょ: ["probably"],
  だった: ["past"], だろう: ["probably"], だろ: ["probably"], なら: ["if"], ならば: ["if"], だったら: ["if/when"], であれば: ["if"],
  でない: ["negative"], でなく: ["negative"], ではない: ["negative"], ではなく: ["negative"], でなければ: ["negative", "if"],
};

/** Words whose first sense in JMdict is the rarest one in speech: すごい is amazing far more than terrible. */
const SENSE_LEAD: Record<string, number> = { 凄い: 1 };

const WIDE_DIGITS = "０１２３４５６７８９";
/** Words kuromoji knows in a spoken form that JMdict files under another: the ていう of 何ていうか. */
const SPOKEN: Record<string, string> = { ていう: "っていう" };

/**
 * A line with the words that a wave draws out put back together: う~ん is うーん, a word JMdict has, and not 兎, and
 * く~ん is くん. A wave between two words, as in あ~そうなんだ, stays the pause it is. `from` and `to` say where each
 * character was written, and `long` which words have a ー in them now. Null for the usual line, without any of this.
 */
type Smoothed = { line: string; from: number[]; to: number[]; long: { start: number; end: number }[] };
const WAVE = /(?<=[\p{Script=Hiragana}\p{Script=Katakana}ー])[~〜]+(?=[\p{Script=Hiragana}\p{Script=Katakana}])/gu;
/** How far from a wave the word it is in can start and end. */
const DRAWN_OUT = 6;

async function smoothed(line: string): Promise<Smoothed | null> {
  const waves = [...line.matchAll(WAVE)].map((w) => {
    const [start, end] = [w.index, w.index + w[0].length];
    const ahead = /[\p{Script=Hiragana}\p{Script=Katakana}ー]*$/u.exec(line.slice(Math.max(0, start - DRAWN_OUT), start))![0];
    const behind = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]*/u.exec(line.slice(end, end + DRAWN_OUT))![0];
    return { start, end, quoted: behind.startsWith("って"), words: [...ahead].flatMap((_, i) => [...behind].map((_, j) => ({ before: ahead.length - i, after: j + 1, term: `${ahead.slice(i)}ー${behind.slice(0, j + 1)}` }))).sort((a, b) => b.term.length - a.term.length) };
  });
  if (waves.length === 0) return null;
  // Written so, with or without the ー, not only filed under it: the まーす of マース, Mars, is not what いただきま~す says.
  const rows = await query<{ term: string }>(
    `SELECT DISTINCT t.term FROM dictionary_terms t JOIN dictionary_entries e ON e.id = t.entry_id WHERE t.term = ANY($1::text[]) AND (e.data->'kana' ? t.term OR e.data->'kana' ? replace(t.term, 'ー', ''))`,
    [[...new Set(waves.flatMap((w) => w.words.map((x) => x.term)))]],
  );

  // Where words start, wave or not: the わ~っ of うわ~っ is not わーっ.
  const apart = new Set((await tokenize(line)).map((t) => t.start));
  const out: Smoothed = { line: "", from: [], to: [], long: [] };
  const add = (text: string, start: number, end: number) => { out.line += text; out.from.push(start); out.to.push(end); };
  const keep = (start: number, end: number) => { for (let i = start; i < end; i++) add(line[i]!, i, i + 1); };
  let at = 0;
  for (const w of waves) {
    keep(at, w.start);
    at = w.end;
    const without = (await tokenize(line.slice(0, w.start) + line.slice(w.end))).find((t) => t.start < w.start && w.start < t.end);
    // Short words are easily made up from the ends of two others. Grammar is not: the ます of いただきま~す, the ない of 知らな~い.
    const short = without?.known && apart.has(without.start) && !w.quoted && without.detail !== "固有名詞" && !(without.pos === "動詞" && without.surface.endsWith("っ")) && (without.surface.length >= 3 || !["名詞", "動詞"].includes(without.pos) || without.detail === "接尾") ? without.surface : "";
    const long = w.words.find((x) => apart.has(w.start - x.before) && rows.some((r) => r.term === x.term));
    // The longer word is the likelier one: お~いしい is おいしい, not おーい. And うーん is not うん.
    if (long && long.term.length > short.length) {
      out.long.push({ start: out.line.length - long.before, end: out.line.length + 1 + long.after });
      add("ー", w.start, w.end);
    } else if (!short) keep(w.start, w.end);
  }
  keep(at, line.length);
  return out.line === line ? null : out;
}

/** For many more, Postgres reads the whole table instead of its index, which takes ten times as long. */
const TERMS_AT_ONCE = 1000;
type Row = { term: string; id: number; common: boolean; data: DictionaryData };
/**
 * What the dictionary has for each term asked for so far, which for most is
 * nothing. One lookup asks for the same term a few times over, and a whole text
 * for the same ones all the time. What several lookups want at once is asked for
 * together, since most of the time a question takes is its way there and back.
 */
export class Terms {
  #rows = new Map<string, Row[]>();
  #wanted = new Set<string>();
  #asked: Promise<void> | null = null;

  get size() { return this.#rows.size; }
  /** Only what was read before. */
  of(term: string): Row[] { return this.#rows.get(term) ?? []; }

  async read(terms: string[]): Promise<void> {
    const missing = terms.filter((t) => !this.#rows.has(t));
    if (missing.length === 0) return;
    for (const term of missing) this.#wanted.add(term);
    await (this.#asked ??= new Promise(setImmediate).then(() => this.#ask()));
  }

  async #ask() {
    const wanted = [...this.#wanted];
    this.#wanted.clear();
    this.#asked = null;
    for (let at = 0; at < wanted.length; at += TERMS_AT_ONCE) {
      const some = wanted.slice(at, at + TERMS_AT_ONCE);
      const found = Map.groupBy(await query<Row>("SELECT t.term, e.id, e.common, e.data FROM dictionary_terms t JOIN dictionary_entries e ON e.id = t.entry_id WHERE t.term = ANY($1::text[]) ORDER BY e.id", [some]), (r) => r.term);
      for (const term of some) this.#rows.set(term, found.get(term) ?? []);
    }
  }
}

/** `brief` leaves out what phrases are made of, which takes more lookups than the word itself. */
async function lookupJapanese(text: string, before = "", terms = new Terms(), brief = false): Promise<Lookup> {
  const ahead = text.normalize("NFKC");
  // Space in front means the tap was not on a word, so what came before says nothing about it.
  const behind = /^\s/u.test(ahead) ? "" : before.normalize("NFKC");
  // Caption lines come with a line break between them. It is taken out, and where it was is kept.
  let line = "";
  let tap = 0;
  const breaks: number[] = [];
  for (const c of behind + "\0" + ahead.trimStart()) {
    if (c === "\n") breaks.push(line.length);
    else if (c === "\0") tap = line.length;
    else line += c;
  }
  const written = before.replaceAll("\n", "");
  const asSaid = await smoothed(line);
  const original = { line, tap };
  if (asSaid) {
    line = asSaid.line;
    const moved = (at: number) => { const i = asSaid.to.findIndex((end) => end > at); return i < 0 ? line.length : i; };
    tap = moved(tap);
    breaks.splice(0, breaks.length, ...breaks.map(moved));
  }
  const analysis = isJapanese(line) ? await analyze(line, tap, breaks) : null;
  // kuromoji does not know most words with a ー put in, and would take them apart.
  const long = asSaid?.long.find((w) => w.start <= tap && tap < w.end);
  const whole = long && (await searchJapanese(line, long.start, null, terms)).filter((r) => r.matched.length === long.end - long.start && r.steps.length === 0);
  const tapped = whole?.length ? { found: whole, start: long!.start } : await lookupTapped(line, tap, behind, analysis, terms);
  /** Where a stretch of the line was written, from the tap back. */
  const place = (start: number, length: number) => {
    const begins = asSaid?.from[start] ?? start;
    const back = begins < original.tap ? writtenLength(written, original.line.slice(begins, original.tap)) : 0;
    return { matched: original.line.slice(begins, asSaid?.to[start + length - 1] ?? start + length), ...(back && { back }) };
  };
  const phrase = analysis && await phraseAround(line, tap, tapped.start, tapped.start + (tapped.found[0]?.matched.length ?? 0), analysis, terms);
  // A word that hardly anybody uses may be somebody too, and so may one like 陽子, a proton.
  const rare = tapped.found[0] && tapped.start === tap && (!tapped.found[0].common || /^\p{Script=Han}+子$/u.test(tapped.found[0].matched));
  const around = analysis && !phrase && (rare || maybeSomebody(line, analysis.tokens, tap)) ? await nameAround(line, analysis.tokens, tap) : null;
  const spot = around && { start: around.start, surface: line.slice(around.start, around.end) };
  const somebody = around?.pieces ? { token: spot!, found: [] } : (analysis && !phrase && named(analysis, tap, tapped.found, tapped.start)) || (around?.word ? { token: spot!, found: tapped.found } : null);
  const name = somebody && { ...place(somebody.token.start, somebody.token.surface.length), ...(spot?.start === somebody.token.start && spot.surface === somebody.token.surface && around!.read) };
  const { found, start } = somebody ? { ...tapped, found: somebody.found } : tapped;
  const parts = !brief && analysis && found[0] && await partsOf(line, tap, phrase ?? { found: found[0], start }, analysis, terms);
  const phrases = phrase ? [phrase.found, ...phrase.shorter] : [];
  const all = [...phrases.map((r) => ({ found: r, start: phrase!.start })), ...found.filter((r) => !phrases.some((p) => p.id === r.id)).map((r) => ({ found: r, start }))];
  const results = all.slice(0, 12).map(({ found: { id, word, reading, pitch, unshown, matched, steps, common, senses, conjugation, fitting }, start }, i) => {
    const inText = place(start, matched.length);
    return { id, word, reading, ...(pitch && { pitch }), ...(unshown && { unshown }), ...inText, steps, common, senses, conjugation, ...(fitting && { fitting }), ...(i === 0 && parts && { parts }) };
  });
  return { results, ...(name && { name }) };
}

/** Whether what is said between the two is small words that only meet, such as には, where each has a meaning of its own. */
const onlyGrammar = (analysis: Analysis, start: number, end: number) => analysis.tokens.filter((t) => t.start >= start && t.end <= end).every((t) => linking(t) || t.detail === "非自立");

/**
 * The phrase that the word tapped is part of, from `from` to `to`, as a tap on the phrase's first word would
 * find it. By itself a word in it can mislead: the した of どうしたの is "did", and the しれない of かもしれない
 * "not become known".
 */
async function phraseAround(line: string, tap: number, from: number, to: number, analysis: Analysis, terms: Terms): Promise<{ found: Ranked; start: number; shorter: Ranked[] } | null> {
  // Hardly any word before the tap goes on past it, and whether one does takes far less than a search.
  const reaching = analysis.units.filter((u) => u.start < from && tap - u.start < LONGEST_WORD).map(({ start }) => ({ start, possible: candidatesAt(line, start, analysis, Math.max(tap + 1, to) - start).map((c) => c.term) }));
  await terms.read(reaching.flatMap((u) => u.possible));
  for (const { start, possible } of reaching) {
    if (!possible.some((term) => terms.of(term).length)) continue;
    const around = (r: Ranked) => { const end = start + r.matched.length; return r.fits && end > tap && end >= to && !onlyGrammar(analysis, start, end); };
    const [found, ...others] = await searchJapanese(line, start, analysis, terms);
    // The お風呂 of お風呂に入る is worth showing too.
    if (found && around(found)) return { found, start, shorter: others.filter((r) => r.matched.length < found.matched.length && around(r)) };
  }
  return null;
}

/** Particles that mean one thing wherever they are. What the rest do in a phrase is only told when it is certain. */
const PLAIN_PARTICLES = new Set(["は", "が", "を", "まで", "より", "だけ", "くらい", "ぐらい", "ほど"]);

/**
 * The words a phrase is made of. Better none than a wrong one, so all of them have to be sure: a word written in
 * kana is the one whose kanji the dictionary has in the phrase, or one that is usually written so, and the last one
 * ends the phrase there too. Together they have to account for one of its spellings: いかが is 如何, which has no
 * が and so no いか, squid. Not for what kuromoji mishears, nor for numbers, which are often read in a way of their
 * own, nor for nouns that run together: the 品 of 作品 is not "elegance". And not for grammar, where the words have
 * lost their meanings, as in について and ものの.
 */
async function partsOf(line: string, tap: number, { found: phrase, start }: { found: Ranked; start: number }, analysis: Analysis, terms: Terms): Promise<Part[] | null> {
  const end = start + phrase.matched.length;
  const within = analysis.units.filter((u) => u.start >= start && u.start < end);
  if (within.length < 2 || within.at(-1)!.end !== end || SAYINGS.has(phrase.matched) || onlyGrammar(analysis, start, end)) return null;
  const tokens = within.flatMap((u) => u.tokens);
  if (tokens[0]!.pos === "助詞" || tokens.some((t) => t.detail === "数") || tokens.every((t) => NOMINAL.has(t.pos)) || phrase.senses[0]!.pos.some((p) => GRAMMAR.has(p))) return null;
  const kanjiIn = (word: string) => word.match(/\p{Script=Han}/gu) ?? [];
  const inPhrase = new Set(phrase.spellings.flatMap(kanjiIn));
  const parts: Part[] = [];
  const accounted = new Set<string>();
  for (const u of within) {
    const text = line.slice(u.start, u.end);
    const fitting = (await searchMeaning(line, u.start, analysis, terms)).filter((r) => r.fits && r.id !== phrase.id && r.matched === text);
    const spelled = kanjiIn(text).length > 0;
    const same = fitting.find((r) => kanjiIn(r.headword).length > 0 && r.spellings.some((s) => kanjiIn(s).length > 0 && kanjiIn(s).every((k) => inPhrase.has(k))));
    const best = (spelled ? null : same) ?? fitting[0];
    if (!best || (!spelled && best !== same && kanjiIn(best.headword).length > 0 && !inKana([best.headword], best.senses))) return null;
    const word = spelled ? best.word : best.reading?.split("、")[0] ?? best.word;
    if (u === within.at(-1) && ![phrase.headword, phrase.reading ?? phrase.word].some((p) => p.endsWith(word) || p.endsWith(text))) return null;
    for (const s of [text, ...best.spellings]) for (const k of kanjiIn(s)) accounted.add(k);
    const before = tokens[tokens.indexOf(u.tokens[0]!) - 1];
    // The に of 静かに and 急に, which JMdict has no meaning for.
    const adverb = text === "に" && u === within.at(-1) && before?.pos === "名詞" && !["代名詞", "非自立"].includes(before.detail) && phrase.senses[0]!.pos.includes("adv");
    const particle = u.tokens[0]!.pos === "助詞";
    const certain = !particle || best.fitting || PLAIN_PARTICLES.has(text);
    parts.push({ text, word, steps: best.steps, gloss: adverb ? "makes an adverb" : certain ? best.senses[0]!.glosses.slice(0, particle ? 1 : 2).join(", ") : "particle", tapped: u.start <= tap && tap < u.end });
  }
  const particles = within.filter((u) => u.tokens[0]!.pos === "助詞").map((u) => line.slice(u.start, u.end));
  const spelled = (s: string) => kanjiIn(s).every((k) => accounted.has(k)) && particles.every((p) => s.includes(p));
  return phrase.spellings.length === 0 || phrase.spellings.some(spelled) ? parts : null;
}

/** What starts at `from`, with what a particle does there first when it is the answer. Within a longer one, such as からには, it has no meaning of its own. */
async function searchMeaning(line: string, from: number, analysis: Analysis | null, terms: Terms): Promise<Ranked[]> {
  const found = await searchJapanese(line, from, analysis, terms);
  const at = analysis?.tokens.findIndex((t) => t.start === from) ?? -1;
  const [first, ...rest] = found;
  if (!first || at < 0 || first.matched !== analysis!.tokens[at]!.surface) return found;
  return [{ ...first, ...fittingFirst(first.id, first.senses, meantHere(analysis!.tokens, at)) }, ...rest];
}

/** What the word tapped can be, best first, and where it starts, which can be before the tap. */
async function lookupTapped(line: string, tap: number, behind: string, analysis: Analysis | null, terms: Terms): Promise<{ found: Ranked[]; start: number }> {
  // A counter after a number goes with it: 2人 is ふたり, and 5日 いつか. JMdict spells these with wide digits.
  // Tapped on the number, they are looked up together too.
  const passed = /[0-9]+$/.exec(behind)?.[0] ?? "";
  const digits = passed + (/^[0-9]+/.exec(line.slice(tap))?.[0] ?? "");
  if (digits && /^[\p{Script=Han}つ]/u.test(line.slice(tap - passed.length + digits.length))) {
    const at = tap - passed.length;
    const wide = line.slice(0, at) + [...digits].map((d) => WIDE_DIGITS[Number(d)]).join("") + line.slice(at + digits.length);
    const found = (await searchJapanese(wide, at, analysis, terms)).filter((r) => r.matched.length > digits.length && !r.doubtful);
    if (found.length) return { found: found.map((r) => ({ ...r, matched: digits + r.matched.slice(digits.length) })), start: at };
  }

  // The same with a number in kanji: the 日 of 二十日 is はつか. Not a word of old that only looks like one, as はたとせ for 二十年.
  const counted = analysis?.tokens.findIndex((t) => t.start === tap && t.detail === "接尾") ?? -1;
  let number = counted;
  while (number > 0 && analysis!.tokens[number - 1]!.detail === "数") number--;
  if (number < counted && !digits) {
    const at = analysis!.tokens[number]!.start;
    const found = (await searchJapanese(line, at, analysis, terms)).filter((r) => at + r.matched.length >= analysis!.tokens[counted]!.end && !r.doubtful && !r.senses.every((s) => s.notes.includes("arch")));
    if (found.length) return { found, start: at };
  }

  // A tap inside a word looks it up from where it starts. Only what reaches the word tapped
  // counts, and not a guess in kana at a word written in kanji. When nothing does, the word
  // starts later than kuromoji thought: the させて of 仕事もねさせて, not the 寝 it read.
  const word = analysis?.units.find((u) => u.start < tap && tap < u.end);
  for (const start of word?.tokens.map((t) => t.start).filter((at) => at < tap) ?? []) {
    const found = (await searchJapanese(line, start, analysis, terms)).filter((r) => start + r.matched.length > tap && !r.doubtful);
    if (found.length) return { found, start };
  }
  // A suffix tapped on its own goes with the word before it when the two are one word:
  // the 長 of 編集長, not 長 the height. A number's counter has its own way, above.
  const at = analysis?.tokens.findIndex((t) => t.start === tap) ?? -1;
  const suffix = analysis?.tokens[at];
  const stem = analysis?.tokens[at - 1];
  if (suffix?.detail === "接尾" && suffix.pos === "名詞" && stem?.pos === "名詞" && stem.detail !== "数" && stem.detail !== "非自立") {
    // After another suffix, only a noun: the 階建て of 3階建て, but not 注す, to pour, for the さそう of 良さそう.
    // After a word, anything, as kuromoji sometimes takes a verb for a noun: the 始め|よう of 始めよう.
    const nominal = (r: Ranked) => stem.detail !== "接尾" || r.senses.some((s) => s.pos.some((p) => /^(n|pn|adj-na|adj-no|suf)$/.test(p)));
    const found = (await searchJapanese(line, stem.start, analysis, terms)).filter((r) => stem.start + r.matched.length === suffix.end && !r.doubtful && nominal(r));
    if (found.length) return { found, start: stem.start };
  }
  // Nor is the middle of a name in kana a word of its own: the すけ of けいすけ is not 助, help. One in
  // kanji may be kuromoji's mistake, as with the 春野 of 春野菜, so the 野 there is still looked up.
  const inside = analysis?.tokens.find((t) => t.start < tap && tap < t.end);
  if (inside && !/\p{Script=Han}/u.test(inside.surface) && aName(analysis!, inside)) return { found: [], start: tap };
  return { found: await searchMeaning(line, tap, analysis, terms), start: tap };
}

/** `headword` is what JMdict lists first, whether or not that is shown, and `meanings` how many it has. */
type Ranked = LookupResult & { headword: string; meanings: number; spellings: string[]; saying: boolean; noun: boolean; exact: boolean; otherScript: boolean; grammar: boolean; strained: boolean; fits: boolean; agrees: boolean; doubtful: boolean; counter: boolean; linking: boolean; partial: boolean; searchOnly: boolean; primary: boolean };

/**
 * Whether an ending only spells the same as a longer verb that kuromoji heard:
 * the うけとった of 電報をうけとった is 受け取る, not 受ける as うけておった, and
 * the したがった of 忠告にしたがった is 従う, not wanting to する.
 * After の a verb's stem is a noun, whatever kuromoji heard: the おごり of 私のおごりだ is a treat, not "to treat".
 * Not before another word, as in バイクの乗り方.
 */
function strained(explained: Conjugation | null, term: string, token: Token | undefined, prev: Token | undefined, next: Token | undefined): boolean {
  // 片づけ is also a command of 片づく.
  if (explained?.steps.length === 1 && ["stem", "command"].includes(explained.steps[0]!.form) && token?.surface === explained.steps[0]!.text && prev?.surface === "の" && prev.pos === "助詞" && (!next || ["助詞", "助動詞", "記号"].includes(next.pos))) return true;
  if (!explained || !token?.known || token.base === term) return false;
  return explained.steps.some((s) => s.form === "ongoing-humble" || (s.form === "wants-to" && prev?.surface === "に"));
}

/** Particles that say what part a noun has in the sentence, so what stands before them is one: the いす of いすに座る. */
const CASE = new Set(["が", "を", "に", "で", "へ"]);

/** `partial` when the steps only reach part of what matched. */
type Candidate = { matched: string; class: ReturnType<typeof deinflect>[number]["class"]; steps: string[]; term: string; converted: boolean; partial?: boolean };

/** Every dictionary form that what starts at `from` could be, from the longest to the shortest of at least `least` letters. */
function candidatesAt(line: string, from: number, analysis: Analysis | null, least = 1): Candidate[] {
  const start = [...line.slice(from)].slice(0, LONGEST_WORD);
  const end = start.findIndex((c) => !isJapanese(c) && !WIDE_DIGITS.includes(c));
  const run = start.slice(0, end < 0 ? undefined : end);
  if (run.length === 0) return [];
  const candidates: Candidate[] = run.flatMap((_, i) => {
    const matched = run.slice(0, run.length - i).join("");
    if (matched.length < least) return [];
    return deinflect(matched).flatMap((c) => {
      const hiragana = toHiragana(c.term);
      const base = { matched, class: c.class, steps: c.steps };
      return hiragana === c.term ? [{ ...base, term: c.term, converted: false }] : [{ ...base, term: c.term, converted: false }, { ...base, term: hiragana, converted: true }];
    });
  });
  // kuromoji's own dictionary form of the word, which the endings above cannot always
  // reach: です from でした, or 聞く from a 聞い the caption cut off. Tried after the
  // dictionary's own ways to the same length, so their steps are kept when they get there.
  const unit = analysis?.units.find((u) => u.start === from);
  const base = unit && (SPOKEN[unit.tokens[0]!.base] ?? unit.tokens[0]!.base);
  const whole = unit && line.slice(from, unit.end);
  if (base && whole && whole.length >= least && base !== "*" && isJapanese(base) && run.join("").startsWith(whole)) {
    const at = candidates.findIndex((c) => c.matched.length < whole.length);
    // The steps of the longest part the endings do reach: negative, from the 使わない of 使わないで.
    const parts = unit.tokens.map((t) => line.slice(from, t.end)).reverse();
    const reached = ["ます", "です", "だ"].includes(base) && POLITE_AND_PLAIN[whole] ? { part: whole, steps: POLITE_AND_PLAIN[whole] } : parts.map((part) => ({ part, steps: deinflect(part).find((c) => c.term === base)?.steps })).find((r) => r.steps);
    const steps = reached?.steps ?? [];
    // Partial when the steps fall short of the whole, as for 長い in 長すぎた, or nothing explains a verb or
    // adjective said in its dictionary form, like the よし kuromoji reads as an old form of よい. A caption
    // that cuts off 明る|い is not.
    const head = unit.tokens[0]!;
    const partial = reached ? reached.part !== whole && unit.tokens.length > 1 : unit.tokens.length > 1 || (whole !== base && (head.pos === "動詞" || head.pos === "形容詞") && ["基本形", "文語基本形"].includes(head.form));
    candidates.splice(at < 0 ? candidates.length : at, 0, { matched: whole, class: null, steps, term: base, converted: false, partial });
  }
  return candidates;
}

/** The words that `line` could start with at `from`, best first. */
async function searchJapanese(line: string, from: number, analysis: Analysis | null, terms: Terms): Promise<Ranked[]> {
  const candidates = candidatesAt(line, from, analysis);
  if (candidates.length === 0) return [];
  await terms.read(candidates.map((c) => c.term));

  const results = new Map<number, Ranked>();
  const at = analysis?.tokens.findIndex((t) => t.start === from) ?? -1;
  const token = analysis?.tokens[at];
  const helper = token?.detail === "非自立" || token?.detail === "接尾";
  // A word kuromoji knows and read whole, such as the やむ of 吹雪がやむ or the ぜひ of ぜひ紹介して,
  // is not a guess in kana at a word written in kanji, even when short.
  const said = (term: string, matched: string) =>
    token !== undefined && token.known && term === token.base && from + matched.length >= token.end &&
    // One letter is enough with an ending after it, as in みた and でて. But the ね and させ of 仕事もね、させて are two words.
    (["動詞", "形容詞", "副詞", "連体詞", "接続詞", "感動詞"].includes(token.pos) ? token.surface.length >= 2 || (token.pos === "動詞" && from + matched.length > token.end && analysis!.tokens[at + 1]?.base !== "させる") : token.pos === "名詞" && (token.surface.length >= 3 || (token.surface.length === 2 && token.detail === "一般" && matched === token.surface && CASE.has(analysis!.tokens[at + 1]?.surface ?? ""))));
  // What follows a number counts it: the 杯 of 100杯 is はい, not さかずき, a sake cup.
  const counting = token?.detail === "接尾" && analysis?.tokens[at - 1]?.detail === "数";
  // A suffix right after a noun, where kuromoji's reading of it can be trusted. After いちばん, the 下 it reads か is した.
  const suffixed = token?.detail === "接尾" && analysis?.tokens[at - 1]?.pos === "名詞" && !["副詞可能", "非自立"].includes(analysis.tokens[at - 1]!.detail);
  const first = token && (SENSE_FIRST[`${token.pos}/${token.detail}`] ?? SENSE_FIRST[token.pos]);
  const unitAt = analysis?.units.find((u) => u.start <= from && from < u.end);
  // The で that joins two sentences, "and so", rather than the で of 家で, "at".
  // The 曇り of 曇りです and the 終わり of 終わりだ are nouns by then. Before に they may still be verbs: 飲みに行く.
  const after = analysis?.tokens[at + 1];
  const asNoun = token?.pos === "動詞" && token.form === "連用形" && after !== undefined && (["です", "だ"].includes(after.base) || (after.pos === "助詞" && ["が", "を", "の"].includes(after.surface)));
  const joiningWords = token?.pos === "接続詞" || token?.detail === "接続助詞";
  // Candidates run from longest to shortest and from least to most unwound, so
  // the first way of reaching an entry is the best one, unless it does not fit
  // and a shorter one does: the ね of ね|え|あとは, first reached as ねえ.
  for (const c of candidates) {
    for (const row of terms.of(c.term)) {
      const { kanji, kana, senses } = row.data;
      const pos = [...new Set(senses.flatMap((s) => s.pos))];
      if (!classMatches(c.class, pos)) continue;
      // もっている is a form of 持つ. Of もつ, offal, there are no forms. And a verb with an ending is no noun: みた is not 海松.
      const changed = !c.converted && c.matched !== c.term;
      if (changed && c.class === null && !Object.values(SPOKEN).includes(c.term) && token?.pos !== "感動詞" && (!conjugates(c.term, pos) || (token?.pos === "動詞" && !pos.some((p) => p.startsWith("v") || p.startsWith("aux"))))) continue;
      // Usually written in kana, and not only as an ending: 兼ねる is かねる after a verb, but the かね of とかね is not 兼ねる.
      // Also the words speech writes in kana, and katakana as the entry spells it, as with the サケ of salmon.
      const exact = kanji.length === 0 || kanji.includes(c.term) || senses.some((s) => s.notes.includes("uk") && (helper || !s.pos.some((p) => p === "suf" || p.startsWith("aux")))) ||
        (kana.includes(c.term) && (kanji.some((k) => OFTEN_IN_KANA.has(k)) || /^[\p{Script=Katakana}ー]+$/u.test(c.term)));
      // Somebody in katakana, and what comes after it: バクさん is not 爆散, nor the ヤツめ of 他力本願なヤツめ 八目.
      if (!exact && token && after && from + c.matched.length === after.end && /^[\p{Script=Katakana}ー]+$/u.test(token.surface) && (after.kind === "人名" || after.surface === "め")) continue;
      // A short word in kana that is written in kanji is nearly always something
      // else run together: not 寝る but the ね of 仕事もね, not 跳ねる but the は
      // and ね of 日本はね. Captions and subtitles write such words in kanji. Not
      // so the helpers, such as the みる of 食べてみる.
      // Katakana words are also filed under hiragana, so katakana in the text finds
      // words written in hiragana. The other way round it mostly finds nonsense: the
      // は and です of 今日はですね read as ハデス, Hades, or the ね of 寝る as ネル, flannel.
      const otherScript = !c.converted && !kanji.includes(c.term) && !kana.includes(c.term) && kana.some((k) => k !== c.term && toHiragana(k) === c.term);
      // Found only through a spelling the entry keeps for searches. In kana that is a guess, unless kuromoji
      // read the word so too: the け of けいすけ reaches が through the ケ of 関ケ原, and the そっ of そっか
      // reaches the そう of seeming, but the あぁ of あぁ, そう is ああ. In kanji it is a rare spelling,
      // like 閉込める, and comes after the usual one: 行けなく is 行く before いけない.
      const searched = !kanji.includes(c.term) && !kana.some((k) => k === c.term || toHiragana(k) === c.term);
      const hidden = searched && !/\p{Script=Han}/u.test(c.term) && !said(c.term, c.matched);
      const built = changed ? conjugation(c.matched, c.term, pos, line.slice(0, from), line.slice(from + c.matched.length)) : null;
      const forced = strained(built, c.term, token, analysis?.tokens[at - 1], analysis?.tokens[at + 1]);
      // Better no explanation than one for another word.
      const explained = forced ? null : built;
      // Said quickly or roughly, as in すげえ, 行こっか and 分かんない, which IPAdic mostly does not know and takes apart at random.
      // Not where a particle was said, or the はええ of 今日はええ天気 would be 早い. And ねえ is as likely ね.
      // Nor where a name has its さん: the さんな of 鳥山さんなら is not 去る.
      const spoken = explained !== null && row.common && c.term !== "ない" && token?.kind !== "人名" && explained.steps.some((s) => s.form === "rough" || s.form === "shall-we" || s.note === "n") &&
        token !== undefined && !((token.pos === "助詞" || token.pos === "助動詞") && at > 0 && analysis!.tokens[at - 1]!.pos !== "記号") &&
        // The みんな of 聞いてみんな喜んだ is everybody, not "don't try".
        !analysis!.tokens.some((t) => t.start > from && t.end <= from + c.matched.length && t.detail === "代名詞") &&
        // The え of いてえ, ouch, ends a sentence. The one of 人がいて、え、こんな is an "er", where captions leave out the commas.
        !(analysis!.tokens.some((t) => t.start > from && t.end === from + c.matched.length && t.pos === "フィラー") && analysis!.tokens.some((t) => t.start === from + c.matched.length && !standsAlone(t)));
      const doubtful = otherScript || hidden || (!exact && !helper && !said(c.term, c.matched) && /^[\p{Script=Hiragana}ー]+$/u.test(c.matched + c.term) && [...c.term].length <= 3);
      const fit = spoken || ((analysis ? fits(analysis, from, c.matched, senses, row.common, exact) : true) && !doubtful);
      const saying = c.term === c.matched && SAYINGS.has(c.term);
      const prior = results.get(row.id);
      if (prior && (prior.fits || !fit)) continue;
      // Grammar words count as common: JMdict leaves some unmarked, so the ます of
      // 思います came after 鱒, trout. 事 and 物 are marked, so こと and もの stay nouns.
      // Only as spelled in the text, or the つ of この2つ would be っつ, and バイ in
      // katakana a dialect particle rather than bye. Not archaic ones either.
      const grammar = !c.converted && kana.includes(c.term) && senses.some((s) => !s.notes.includes("arch") && s.pos.some((p) => GRAMMAR.has(p)));
      // The spelling and reading in the text come before the usual ones, since that is what is being learned.
      // But not the wide digits of a number looked up with its counter: 2人 is 二人.
      const headword = kanji.includes(c.term) && !/[０-９]/.test(c.term) ? c.term : (kanji[0] ?? kana[0]!);
      // And the reading kuromoji heard first, such as なんじ for the 何時 of 今何時ですか, rather than いつ.
      const heard = analysis && toHiragana(analysis.tokens.filter((t) => t.start >= from && t.end <= from + c.matched.length).map((t) => t.reading).join(""));
      const ordered = orderSenses(senses, kanji, token, analysis?.tokens[at - 1], analysis?.tokens[at + 1], first && from + c.matched.length <= (unitAt?.end ?? 0) ? first : undefined);
      results.set(row.id, {
        ...asWritten({ ...row.data, senses: ordered }, /[０-９]/.test(c.term) ? headword : c.term, [...kana.filter((k) => k === SAID_AS[c.term]), ...kana.filter((k) => toHiragana(k) === heard)]),
        id: row.id, headword, meanings: senses.length, spellings: kanji, matched: c.matched, conjugation: explained, steps: explained?.steps.map((s) => FORMS[s.form].name) ?? (forced ? [] : c.steps), common: row.common, exact, otherScript, grammar,
        fits: fit, doubtful: doubtful && !spoken,
        strained: forced,
        agrees: analysis ? agrees(analysis, from, c.matched, kanji, kana, senses) : false,
        // And a suffix read as kuromoji heard it: the 長 of 編集長 is ちょう, not たけ.
        counter: (counting && senses.some((s) => s.pos.some((p) => /^(ctr|suf|n-suf)/.test(p))) && soundsLike(token, kanji, kana) !== false) || (suffixed && soundsLike(token, kanji, kana) === true),
        saying, noun: asNoun && !changed && row.common && token.end === from + c.matched.length && senses.some((s) => s.pos.includes("n")),
        linking: joiningWords && senses.some((s) => s.pos.includes("conj")),
        partial: changed ? ways(c.matched, c.term, pos).length === 0 : c.partial ?? false,
        searchOnly: searched,
        primary: kana[0] === c.term,
      });
    }
  }
  const usual = (r: { common: boolean; grammar: boolean }) => r.common || r.grammar;
  const kana = (r: Ranked) => /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(r.matched);
  const alone = token?.pos === "感動詞" ? !after || standsAlone(after) : token?.pos === "副詞" && token.surface === "あんま";
  const inKanji = (r: Ranked) => r.spellings.length > 0 && !r.senses.some((s) => s.notes.includes("uk"));
  // Two letters of katakana that kuromoji knows as a noun are hardly a verb: ワル is a bad guy, not 割る. Nor is the ド of ドピンク a degree.
  const inKatakana = token?.known && /^[\p{Script=Katakana}ー]{1,2}$/u.test(token.surface) && (!after || ["助詞", "記号"].includes(after.pos) || ["だ", "です"].includes(after.base) || token.pos === "接頭詞");
  const mistaken = (r: Ranked) => r.matched === token!.surface && (token!.pos === "接頭詞" ? !r.senses.some((s) => s.pos.includes("pref")) : token!.pos === "名詞" && r.matched.length === 2 && r.senses.every((s) => !s.pos.includes("n") && s.pos.some((p) => p.startsWith("v"))));
  /** Long enough, just as the dictionary has it, that it is hardly some other word with an ending: すいません is not 吸う. */
  const saying = (r: Ranked) => r.steps.length === 0 && r.matched.length >= 4 && !/[ただ]$/.test(r.matched) && r.senses.some((s) => s.pos.some((p) => /^(exp|int|adv|conj|adj-i)/.test(p)));
  const all = [...results.values()];
  // What does not fit is dropped when anything does: under ね, 猫 would only mislead.
  const kept = all.some((r) => r.fits) ? all.filter((r) => r.fits) : analysis ? unfitting(analysis, from, all) : all;
  const byLikelihood = (a: Ranked, b: Ranked) =>
    Number(a.otherScript) - Number(b.otherScript) || Number(a.doubtful) - Number(b.doubtful) || b.matched.length - a.matched.length || Number(b.saying) - Number(a.saying) || Number(a.partial) - Number(b.partial) || Number(a.searchOnly) - Number(b.searchOnly) || Number(a.strained) - Number(b.strained) || Number(b.noun) - Number(a.noun) ||
    // Where somebody makes a sound and says no more, a word that is written in kanji comes last: ほう is "oh" on its own, not 方.
    // The same with the あんま of あんま言わない, which is not あん摩, a massage.
    (alone && kana(a) ? Number(inKanji(a)) - Number(inKanji(b)) : 0) ||
    (inKatakana ? Number(mistaken(a)) - Number(mistaken(b)) : 0) ||
    // In kana, a rare word usually written so is not what was said when an everyday one sounds the same: みた is 見る, not 海松, seaweed.
    (kana(a) ? Number(usual(b) || saying(b)) - Number(usual(a) || saying(a)) : 0) || Number(b.exact) - Number(a.exact) ||
    Number(b.counter) - Number(a.counter) || Number(usual(b)) - Number(usual(a)) || Number(b.linking) - Number(a.linking) || Number(b.agrees) - Number(a.agrees) ||
    // A set phrase as said, だった, before だ with endings. Only after the rest, as JMdict has
    // entries for forms with meanings of their own, such as あったら, alas, and 知らない, unknown.
    Number(b.steps.length === 0) - Number(a.steps.length === 0) || Number(b.common) - Number(a.common) || a.steps.length - b.steps.length ||
    // Last, between words in kana, the one spelled that way first, so ママ is mom before 儘, and then
    // the one with more meanings, the everyday one: とる is 取る, to take, before 摂る, to take vitamins.
    // Not for kanji, where it would take the 上 of 木の上 for じょう and the 1日 of 1日100杯 for ついたち.
    (kana(a) ? Number(b.primary) - Number(a.primary) || b.meanings - a.meanings : 0);
  const sorted = kept.sort(byLikelihood);
  // A set phrase goes just ahead of the word it is a form of: 良かったら is "if you like" more than
  // 良い [if], and お願いします is "please". Only phrases, since interjections such as 頑張って, "go for
  // it!", are as often the plain verb, and not a plain past: the できた of ゴムでできた is not "of fine
  // character". Nor where the word helps the one before it, the いただきます of 教えていただきます. A greeting
  // made of a command is only ever the greeting: 行ってらっしゃい.
  const stemOf = (word: string) => word.replace(/\p{Script=Hiragana}+$/u, "");
  const formOf = (phrase: Ranked, word: Ranked) =>
    word.matched === phrase.matched && word.steps.length > 0 && word.steps.join() !== "past" &&
    /\p{Script=Han}/u.test(stemOf(word.headword)) && phrase.headword.startsWith(stemOf(word.headword)) && phrase.headword.length > stemOf(word.headword).length;
  const commands = (word: Ranked) => (word.conjugation?.steps.length ?? 0) > 1 && word.conjugation!.steps.at(-1)!.form.startsWith("command");
  for (const phrase of helper ? [] : sorted.filter((r) => r.steps.length === 0 && r.senses.some((s) => s.pos.includes("exp") || s.pos.includes("int")))) {
    const set = phrase.senses.some((s) => s.pos.includes("exp"));
    const word = sorted.findIndex((r) => formOf(phrase, r) && (set || commands(r)));
    if (word >= 0 && word < sorted.indexOf(phrase)) sorted.splice(word, 0, ...sorted.splice(sorted.indexOf(phrase), 1));
  }
  // Without kuromoji, the browser's idea of a word is the next best guide.
  if (!analysis) return particleFirst(candidates[0]!.matched, sorted);
  const dropped = all.filter((r) => !sorted.includes(r)).sort(byLikelihood);
  return meantFirst(sorted, dropped.filter((r) => analysis.ends.has(from + r.matched.length)), analysis.tokens, from);
}
