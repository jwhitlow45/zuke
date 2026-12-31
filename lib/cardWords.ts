import { canBeWord, HAN, KANA_ONLY, plainWords, wordField, WORDS_IN_FIELD, type WordFields } from "./cardText";
import { cut, withoutTags } from "./cut";
import { query } from "./db";
import { classMatches, deinflect, toHiragana } from "./japanese";
import { entriesOf, type DictionaryData, type JapaneseEntry } from "./jmdict";
import type { LearnedCard } from "./sources/types";
import { lookupKey } from "./spelling";

/**
 * What somebody would have to say for a recording to fit a flashcard: which
 * word is on it, and how that word is read. Where a card leaves this open, the
 * answer is nothing, since a wrong recording is worse than none.
 */

export type Say = {
  /** In its dictionary form, spelled as on the card. */
  word: string;
  /** How it is read, in kana or pinyin. The same as the word where the spelling says it all. */
  reading: string;
  /** The polite form of a Japanese verb, for cards that show it. */
  form: "" | "masu";
  /** JMdict's number for the word. 0 in other languages. */
  entry: number;
};

// ---------------------------------------------------------------- Japanese

const posOf = (e: JapaneseEntry) => e.data.senses.flatMap((s) => s.pos);
const same = (a: string, b: string) => toHiragana(a) === toHiragana(b);

/** The first reading of a word is the usual one. These are said both ways all the time. */
const EITHER_WAY = new Set(["四", "七", "九"]);

/** Never said alone, such as the じん of 日本人, or no longer said at all, or only by some, such as あたし for 私. */
const PART = new Set(["suf", "pref", "ctr", "n-suf", "n-pref"]);
const isLeftOut = (e: JapaneseEntry) => e.data.senses.every((s) => s.pos.every((p) => PART.has(p)) || s.notes.some((n) => ["arch", "obs", "poet", "fem"].includes(n)));

/** How this entry is read when it is spelled like that, the most usual reading first. */
export function readingsOf({ data }: JapaneseEntry, term: string): string[] {
  const { kanji, kana, odd = [], readingOf = {} } = data;
  if (!kanji.includes(term)) return kana.filter((k) => same(k, term)).slice(0, 1);
  const fits = kana.filter((k) => readingOf[k]?.includes(term) ?? true), usual = fits.filter((k) => !odd.includes(k));
  return [...new Map((usual.length ? usual : fits).map((k) => [toHiragana(k), k])).values()];
}

/** Whether people write it in kana, even where there are kanji for it. */
export const inKana = ({ data }: JapaneseEntry) => !data.kanji.length || Boolean(data.senses[0]?.notes.includes("uk"));

const pitchOf = ({ data: { pitch = {} } }: JapaneseEntry, reading: string) => pitch[reading] ?? pitch[toHiragana(reading)];

/** Those that count when nothing says which entry is meant. */
export function usualEntries(entries: JapaneseEntry[]): JapaneseEntry[] {
  const alone = entries.filter((e) => !isLeftOut(e)), common = alone.filter((e) => e.common);
  return common.length ? common : alone.length ? alone : entries;
}

/** Whether these sound the same. In kana, はし can be a bridge or chopsticks, which only the pitch tells apart, so there it has to be known. */
export function oneSound(entries: JapaneseEntry[], term: string): boolean {
  if (entries.length < 2) return true;
  const readings = new Set(entries.map((e) => toHiragana(readingsOf(e, term)[0] ?? "")));
  const pitches = entries.map((e) => pitchOf(e, readingsOf(e, term)[0] ?? ""));
  return readings.size === 1 && new Set(HAN.test(term) ? pitches.filter((p) => p !== undefined) : pitches).size <= 1 && (HAN.test(term) || pitches[0] !== undefined);
}

/** Kana that a card gives as a reading: 食[た]べる, <ruby>, and 今日 (きょう). Plain text loses all of these. */
function readingsShown(field: string): string[] {
  const ruby = cut(cut(field, /<rp\b[^<>]*>/, /<\/rp>/), /<ruby\b[^<>]*>/, /<\/ruby>/, (inside) => {
    const said: string[] = [];
    cut(inside, /<rt\b[^<>]*>/, /<\/rt>/, (kana) => { said.push(kana); return ""; });
    return said.join("");
  });
  const read = withoutTags(cut(ruby, /\[sound:/, /\]/).replace(/<br\s*\/?>|<\/div>|<\/p>/gi, "\n")).replace(/&nbsp;|\u3000/g, " ");
  // Looked for from the first kanji and up to the last kana of a row only, or a long row would be tried from each of its letters.
  const over = read.replace(/ ?(?<![\p{Script=Han}々ヶ])[\p{Script=Han}々ヶ]+\[([ぁ-ゖァ-ヺー]+)(?![ぁ-ゖァ-ヺー])[^\][]*\]/gu, "$1");
  return [...plainWords(over), ...[...read.matchAll(/[(（【[]([ぁ-ゖァ-ヺー]+)[)）】\]]/g)].map((m) => m[1]!)].filter((w) => KANA_ONLY.test(w));
}

type Root = { term: string; polite: boolean; suru: boolean };

/** The words a text on a card can be a form of: itself, 勉強 for 勉強する, and 読む for 読みます. */
function roots(text: string): Root[] {
  const found: Root[] = [{ term: text, polite: false, suru: false }];
  if (text.length > 2 && text.endsWith("する")) found.push({ term: text.slice(0, -2), polite: false, suru: true });
  if (text.endsWith("ます")) {
    for (const { term, steps } of deinflect(text)) {
      if (steps.join() === "polite") found.push({ term, polite: true, suru: false });
      if (steps.join() === "する verb,polite") found.push({ term, polite: true, suru: true });
    }
  }
  return found;
}

const politeClass = (text: string, term: string) => deinflect(text).filter((c) => c.term === term && c.steps.join() === "polite").map((c) => c.class);
/** Whether this entry can be what the root says, by its part of speech. */
const allows = (e: JapaneseEntry, text: string, root: Root) =>
  root.suru ? posOf(e).includes("vs") : !root.polite || politeClass(text, root.term).some((c) => classMatches(c, posOf(e)));

export const inWords = (text: string) => ` ${withoutTags(text.toLowerCase(), " ").replace(/&nbsp;/g, " ").replace(/[^\p{L}\p{N}']+/gu, " ")} `;
/** The meaning on a card tells からい from つらい, both 辛い. */
export const means = (e: { data: Pick<DictionaryData, "senses"> }, card: string) => e.data.senses.some((s) => s.glosses.some((g) => {
  const gloss = inWords(g.replace(/\([^)]*\)/g, " ")).trim(), short = gloss.replace(/^to /, "");
  return gloss !== "" && (card.includes(` ${gloss} `) || (short.length > 2 && card.includes(` ${short} `)));
}));

/** Keeps the entries that pass, unless none does. */
export const narrow = (entries: JapaneseEntry[], passes: (e: JapaneseEntry) => boolean) => { const left = entries.filter(passes); return left.length ? left : entries; };

/** What each field of a flashcard says, as far as it can be a word. */
type Written = { card: LearnedCard; fields: string[][] };
const writtenOn = (cards: LearnedCard[], canBe: (text: string) => boolean): Written[] =>
  cards.map((card) => ({ card, fields: card.fields.map((f) => plainWords(f).filter(canBe).slice(0, WORDS_IN_FIELD)) }));
const everyText = (written: Written[]) => [...new Set(written.flatMap((w) => w.fields.flat()))];

/** What a kind of card is called in WordFields. The same one can be used for several languages, and filled in differently. */
export const kindKey = (language: string, kind: string) => `${language}/${kind}`;
/** The words in the field that has them, which is the same for all cards of a kind. */
const inWordField = (written: Written[], language: string, isWord: (text: string) => boolean, known: WordFields) =>
  written.map((w) => ({ ...w, words: (w.fields[known[kindKey(language, w.card.kind)] ?? -1] ?? []).filter(isWord) }));

/** What a card says about its word: the text it is found by, what that can be, and the kana on the card. */
export type JapaneseCard = { card: LearnedCard; all: string[]; from: string; rootOf: Map<JapaneseEntry, Root>; kana: Set<string> };

async function readJapanese(cards: LearnedCard[]) {
  const written = writtenOn(cards, canBeWord), entries = await entriesOf([...new Set(everyText(written).flatMap((t) => roots(t).map((r) => r.term)))]);
  const can = (text: string) => roots(text).flatMap((root) => (entries.get(root.term) ?? []).filter((e) => allows(e, text, root)).map((entry) => ({ entry, root })));
  return { written, entries, can, isWord: (text: string) => can(text).length > 0 };
}

/** Cards with a word that the dictionary has, also where they show only its polite form. */
export async function japaneseCards(cards: LearnedCard[], known: WordFields): Promise<JapaneseCard[]> {
  const { written, entries, can, isWord } = await readJapanese(cards);
  return inWordField(written, "ja", isWord, known).flatMap(({ card, fields, words }) => {
    // The dictionary form where the card has it, and otherwise whatever its polite form can come from.
    const from = words.find((w) => !can(w).some((c) => c.root.polite)) ?? words[0];
    if (!from) return [];
    const all = fields.flat(), kana = new Set([...all.filter((t) => KANA_ONLY.test(t)), ...card.fields.flatMap(readingsShown)].map(toHiragana));
    return { card, all, from, rootOf: new Map(can(from).filter((c) => !entries.has(from) || c.root.term === from).map((c) => [c.entry, c.root])), kana };
  });
}

/** How an entry is read by what the card says, or undefined when it says nothing about it. */
export function readingShown({ rootOf, kana }: JapaneseCard, entry: JapaneseEntry): string | undefined {
  const root = rootOf.get(entry)!;
  return readingsOf(entry, root.term).find((r) => {
    const whole = toHiragana(root.suru ? `${r}する` : r);
    return kana.has(whole) || kana.has(toHiragana(r)) || [...kana].some((k) => k.endsWith("ます") && roots(k).some((o) => o.polite && allows(entry, k, o) && toHiragana(o.term) === toHiragana(r)));
  });
}

function sayJapanese(on: JapaneseCard): Say[] {
  const { card, all, rootOf, kana } = on;
  const polite = [...new Set([...all, ...kana])].filter((t) => t.endsWith("ます"));
  const about = inWords(card.fields.join(" "));
  let left = [...rootOf.keys()];
  const spelled = [...rootOf.values()].some((r) => HAN.test(r.term));
  const isShown = (e: JapaneseEntry) => readingShown(on, e) !== undefined;
  // A field with a reading that the dictionary does not know for this word: one of the two is mistaken.
  if (spelled && !left.some(isShown) && card.fields.map((f) => plainWords(f)).some((f) => f.length === 1 && f[0]!.length > 1 && KANA_ONLY.test(f[0]!))) return [];
  if (spelled) left = narrow(left, isShown);
  if (polite.length) left = narrow(left, (e) => polite.some((p) => roots(p).some((r) => r.polite && (r.term === rootOf.get(e)!.term || e.data.kana.includes(r.term)) && allows(e, p, r))));
  const settled = () => new Set(left.map((e) => rootOf.get(e)!.term)).size === 1 && oneSound(left, rootOf.get(left[0]!)!.term);
  if (!settled()) left = narrow(left, (e) => means(e, about));
  if (!settled()) left = usualEntries(left);
  if (!settled()) return [];

  const entry = left.find((e) => e.common) ?? left[0]!, root = rootOf.get(entry)!;
  const known = readingShown(on, entry), ways = readingsOf(entry, root.term), read = known ?? ways[0];
  if (!read || (!known && EITHER_WAY.has(root.term))) return [];
  const end = root.suru ? "する" : "";
  const say = { word: root.term + end, reading: read + end, entry: entry.id };
  // In the order the card shows them.
  const at = (is: (text: string) => boolean) => all.findIndex(is);
  const isRoot = (term: string) => term === say.word || same(term, say.reading);
  const plainAt = at(isRoot), masuAt = at((t) => roots(t).some((r) => r.polite && isRoot(r.suru ? `${r.term}する` : r.term)));
  const forms: ["" | "masu", number][] = [["", plainAt], ["masu", masuAt]];
  const here = forms.filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1]);
  return (here.length ? here : forms.slice(0, 1)).map(([form]) => ({ ...say, form }));
}

// ------------------------------------------------------------ all the others

/** Put before a noun to learn it with. The recording is of the noun. */
const ARTICLES: Record<string, RegExp> = {
  de: /^(der|die|das|ein|eine)(\/(der|die|das))* /i, fr: /^(les?|la|une?|des) |^l['’]/i, es: /^(el|la|los|las|una?|unos|unas)(\/(el|la))? /i, it: /^(il|lo|la|i|gli|le|un|uno|una) |^(l|un)['’]/i,
  pt: /^(os?|as?|uma?) /i, nl: /^(de|het|een) /i, sv: /^(en|ett) /i, no: /^(en|ei|et) /i, da: /^(en|et) /i, ca: /^(el|la|els|les|una?) |^l['’]/i, ro: /^(un|o) /i, hu: /^az? /i,
};

/**
 * Spelled the same, said differently, and nothing in the dictionary shows it.
 * Its readings do for Chinese and Russian. Only words people learn by
 * themselves, and only where neither way of saying them is rare.
 */
const SAID_TWO_WAYS: Record<string, Set<string>> = Object.fromEntries(Object.entries({
  de: "modern umfahren umschreiben umstellen umgehen überziehen übergehen übertreten überführen unterstellen untergraben durchlaufen durchschauen durchbrechen durchfahren durchdringen August Tenor Band Montage Service Konstanz Spiegelei Collagen",
  fr: "est fils plus tous as os sens vis fier jet lis couvent reporter punch",
  it: "ancora principi pesca botte venti ambito compito nocciolo seguito meta razza collega",
  ko: "잠자리 대가 문구 시가 고가 인적 성적 사적 공적 전적",
  pt: "sede forma colher corte molho",
  nl: "voorkomen regent appel overweg kantelen bedelen verspringen ondergaan doorlopen overdrijven overkomen beamen",
}).map(([language, words]) => [language, new Set(words.split(" "))]));

/** A reading as it is compared: xíng for "xíng (xing²)". */
export const plainReading = (reading: string | null) => cut((reading ?? "").replace(/^-|-$/g, ""), /\(/, /\)/).normalize("NFC").replace(/\s+/g, "").toLowerCase();

export type OtherWord = { key: string; word: string; reading: string | null; said: string | null; note: string | null };

/** Every word spelled like these, and what they are forms of. */
export const wordsLike = (keys: string[], language: string) => query<OtherWord>(
  `SELECT key, word, reading, said, NULL AS note FROM wiktionary_words WHERE language = $1 AND key = ANY($2::text[])
   UNION ALL SELECT f.key, w.word, w.reading, w.said, f.note FROM wiktionary_forms f JOIN wiktionary_words w ON w.language = f.language AND w.key = f.word_key AND w.word = f.word
   WHERE f.language = $1 AND f.key = ANY($2::text[])`, [language, keys],
);

/** Letters that stand for the same word. Other notes are about forms, such as a plural. */
export const SIMPLIFIED = "Simplified-Chinese";
/** Readings of Cantonese and other languages written in the same letters, such as ga¹. Mandarin has its own marks. */
const NOT_MANDARIN = /^[^(]*[¹²³⁴⁵⁶⁷⁸⁹⁰]/;
/** How a word of these can be read. In Vietnamese these are the characters it was once written in, and the spelling says it all. */
export const waysToRead = (like: OtherWord[], language: string) =>
  language === "vi" ? [] : [...new Set(like.filter((w) => (w.note === null || w.note === SIMPLIFIED) && !NOT_MANDARIN.test(w.reading ?? "")).map((w) => plainReading(w.reading)).filter(Boolean))];

/** More than this is a sentence, or a translation. */
const WORDS_MOST = 4, LETTERS_MOST = 40;
export const canBeOther = (text: string) => text.length <= LETTERS_MOST && text.split(" ").length <= WORDS_MOST && /\p{L}/u.test(text);

/** A card can have an article, or a capital that the word itself does not. */
export function spellings(text: string, language: string): string[] {
  const bare = text.replace(ARTICLES[language] ?? /^$/, "").trim();
  return [...new Set([text, bare].filter(Boolean))];
}

function sayOther(card: LearnedCard, text: string, language: string, like: Map<string, OtherWord[]>): Say[] {
  const written = spellings(text, language).find((s) => like.has(lookupKey(s, language)));
  if (!written) return [];
  const all = like.get(lookupKey(written, language))!;
  const own = new Set(all.filter((w) => w.note === null).map((w) => w.word));
  // Weg, the way, and weg, gone, are said differently. A card that writes it like neither has to leave no choice.
  const word = own.has(written) || own.size === 0 ? written : own.size === 1 ? [...own][0]! : null;
  if (!word || SAID_TWO_WAYS[language]?.has(word)) return [];
  const ways = waysToRead(all.filter((w) => w.note !== null || w.word === word), language);
  const on = plainReading(withoutTags(card.fields.join(" "), " ").replace(/&nbsp;/g, " "));
  const shown = ways.filter((w) => on.includes(w));
  const reading = ways.length < 2 ? ways[0] : shown.length === 1 ? shown[0] : undefined;
  if (reading === undefined && ways.length) return [];
  return [{ word, reading: reading ?? word, form: "", entry: 0 }];
}

async function readOther(cards: LearnedCard[], language: string) {
  const written = writtenOn(cards, canBeOther);
  const like = Map.groupBy(await wordsLike([...new Set(everyText(written).flatMap((t) => spellings(t, language).map((s) => lookupKey(s, language))))], language), (w) => w.key);
  return { written, like, isWord: (text: string) => spellings(text, language).some((s) => like.has(lookupKey(s, language))) };
}

// ------------------------------------------------------------------- cards

/** Which field of these cards has the word, for each kind. -1 where none does. */
export async function fieldsOn(cards: LearnedCard[], language: string): Promise<WordFields> {
  const { written, isWord } = await (language === "ja" ? readJapanese(cards) : readOther(cards, language));
  return Object.fromEntries([...Map.groupBy(written, (w) => kindKey(language, w.card.kind))].map(([key, alike]) => [key, wordField(alike.map((w) => w.fields.map((texts) => texts.find(isWord) ?? "")), isWord)]));
}

/** What to say for each card. None for one whose word is not found, or could be read in more than one way. */
export async function saysOnCards(cards: LearnedCard[], language: string, known: WordFields): Promise<Map<string, Say[]>> {
  const found = new Map<string, Say[]>(cards.map((c) => [c.card, []]));
  if (language === "ja") {
    for (const on of await japaneseCards(cards, known)) found.set(on.card.card, sayJapanese(on));
    return found;
  }
  const { written, like, isWord } = await readOther(cards, language);
  for (const { card, words: [word] } of inWordField(written, language, isWord, known)) if (word) found.set(card.card, sayOther(card, word, language, like));
  return found;
}

/** Whether a card still has the word it had. Somebody can have made it about another one since. */
export function stillSays(card: LearnedCard, says: Say[], language: string): boolean {
  const texts = card.fields.flatMap((f) => plainWords(f)).flatMap((t) => (language === "ja" ? roots(t).map((r) => (r.suru ? `${r.term}する` : r.term)) : spellings(t, language)));
  const on = new Set(texts.map((t) => (language === "ja" ? toHiragana(t) : lookupKey(t, language))));
  return says.some((s) => [s.word, s.reading].some((w) => on.has(language === "ja" ? toHiragana(w) : lookupKey(w, language))));
}
