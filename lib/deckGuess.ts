import { plainWords } from "./cardText";
import { canBeOther, inWords, means, spellings } from "./cardWords";
import { cut, withoutTags } from "./cut";
import { query } from "./db";
import { dictionaryReady } from "./dictionary";
import type { DictionaryData } from "./jmdict";
import { hasDictionary, languageNamedIn, languageOfScript, LETTERS, usesLatinScript } from "./languages";
import type { LearnedCard } from "./sources/types";
import { lookupKey } from "./spelling";

/** Which language a deck is for, as far as its cards and its name say. */

export type Guess = {
  /** Null when it is not known. */
  language: string | null;
  by: "cards" | "name" | null;
  /** Its cards are in letters that none of somebody's languages is written in, so it is for none of them. */
  foreign?: true;
};

/** So many of the cards have to say the same. */
const MOST = 0.5;
/** Fewer cards with kana than this can also be Chinese ones with a note on them. */
const SOME_KANA = 0.1;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** A deck can have its name from what it is inside, so the last part that names one language counts. */
const namedBy = (deck: string) => deck.split("::").reverse().map((part) => languageNamedIn(part) ?? languageOfScript(part)).find((l) => l !== null) ?? null;

/** Of cards in the letters of several languages, the one that somebody learns is what they are for, and the other is only what it is explained in. `mine` are the languages somebody learns. */
export async function guessLanguage(deck: string, cards: LearnedCard[], mine: string[]): Promise<Guess> {
  const texts = cards.map((c) => withoutTags(cut(c.fields.join("\n"), /\[sound:/, /\]/), " ")), named = namedBy(deck);
  const share = (letters: RegExp) => texts.filter((t) => letters.test(t)).length / (texts.length || 1);
  const written = Object.keys(LETTERS).filter((l) => share(LETTERS[l]!) >= MOST), kana = share(KANA) >= SOME_KANA;
  // Kanji alone can be Chinese too.
  const fits = kana && mine.includes("ja") ? written.filter((l) => l !== "zh" && l !== "yue") : written, learned = fits.filter((l) => mine.includes(l));
  if (named && fits.includes(named)) return { language: named, by: learned.includes(named) ? "cards" : "name" };
  if (learned.length) return learned.length === 1 ? { language: learned[0]!, by: "cards" } : { language: null, by: null };
  if (named && mine.includes(named)) return { language: named, by: "name" };
  const latin = await inLatinLetters(cards, mine);
  if (latin) return { language: latin, by: "cards" };
  if (named) return { language: named, by: "name" };
  // Somebody can learn Spanish from cards in Korean.
  const foreign = fits.length > 0 && !mine.some(usesLatinScript);
  return { ...(fits.length === 1 ? { language: fits[0]!, by: "cards" } : { language: null, by: null }), ...(foreign && { foreign }) };
}

/** Fewer say too little about languages that look alike. */
const ENOUGH = 10;
/** Relatives such as Spanish and Portuguese share many words, so the runner-up has to be this far behind. */
const FAR_BEHIND = 0.7;

/**
 * The language whose words are on most cards together with what they mean. A
 * word alone says nothing: "actor" is a word in Spanish too, and the names of
 * cities are in every dictionary.
 */
async function inLatinLetters(cards: LearnedCard[], mine: string[]): Promise<string | null> {
  if (cards.length < ENOUGH) return null;
  const written = cards.map((c) => c.fields.flatMap(plainWords)), shares: { language: string; share: number }[] = [];
  for (const language of mine) {
    if (!usesLatinScript(language) || !hasDictionary(language) || !(await dictionaryReady(language))) continue;
    const keys = (text: string) => spellings(text, language).map((s) => lookupKey(s, language));
    const senses = Map.groupBy(await query<{ key: string; senses: DictionaryData["senses"] }>(
      `SELECT key, data AS senses FROM wiktionary_words WHERE language = $1 AND key = ANY($2::text[])
       UNION ALL SELECT f.key, w.data FROM wiktionary_forms f JOIN wiktionary_words w ON w.language = f.language AND w.key = f.word_key AND w.word = f.word WHERE f.language = $1 AND f.key = ANY($2::text[])`,
      [language, [...new Set(written.flat().filter(canBeOther).flatMap(keys))]],
    ), (r) => r.key);
    const isExplained = (all: string[]) => all.some((word) => {
      if (!canBeOther(word)) return false;
      const found = keys(word).flatMap((k) => senses.get(k) ?? []);
      return found.length > 0 && found.some((data) => means({ data }, inWords(all.filter((other) => other.toLowerCase() !== word.toLowerCase()).join(" "))));
    });
    shares.push({ language, share: written.filter(isExplained).length / written.length });
  }
  const [best, next] = shares.sort((a, b) => b.share - a.share);
  return best && best.share >= MOST && (next?.share ?? 0) <= best.share * FAR_BEHIND ? best.language : null;
}
