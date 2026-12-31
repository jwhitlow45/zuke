import { cut, withoutTags, withoutUnread } from "./cut";

/** What the fields of a flashcard say, and which of them has its word. */

const says = (text: string) => /[\p{L}\p{N}]/u.test(text);
const square = (text: string, change?: (inside: string) => string) => cut(text, /\[/, /\]/, change);
/** Without what is in brackets, unless there is no other word, as in 【開ける】、［閉める］. The square ones can still be furigana then, as in 【閉[し]める】. */
function besideBrackets(text: string): string {
  const left = cut(square(text), /【/, /】/);
  if (says(left)) return left;
  return cut(text, /【/, /】/, (inside) => `\n${inside}\n`).split("\n").map((line) => (says(square(line)) ? square(line) : square(line, (inside) => `${inside}\n`))).join("\n");
}

/** What a field says, without the markup, the furigana in brackets, and notes in parentheses. It can hold a few words, such as 読みます / 読む. */
export function plainWords(field: string): string[] {
  const html = withoutUnread(cut(field, /\[sound:/, /\]/));
  const text = withoutTags(html.replace(/<br\s*\/?>|<\/div>/gi, "\n")).replace(/&nbsp;|\u3000/g, " ").replace(/&[a-z]+;|&#\d+;/gi, "").normalize("NFKC")
    // Thai writes น้ำ with one letter that this takes apart, and no dictionary has it in two.
    .replace(/\u0E4D\u0E32/g, "\u0E33");
  return besideBrackets(cut(text, /\(/, /\)/)).trim()
    // Anki writes the furigana of a word in the middle of text as " 食[た]べ 物[もの]".
    .replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}]) (?=[\p{Script=Han}])/gu, "")
    .split(/[\n、,/・;]/).map((word) => word.replace(/^[\s~〜～-]+/, "").replace(/(?<![\s~〜～。-])[\s~〜～。-]+$/, "").replace(/^(?:「([^「」]+)」|『([^『』]+)』)$/, "$1$2")).filter(Boolean);
}

export const HAN = /\p{Script=Han}/u;
export const KANA_ONLY = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
/** A sentence, a letter, or a translation is no word. */
export const canBeWord = (text: string) => text.length > 0 && text.length <= 12 && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);

/** One letter, which きゃ is too. Korean writes a whole syllable as one, and 집 is a word. */
const LETTER = /^[^가-힣][ゃゅょぁぃぅぇぉャュョァィゥェォ]?$/u;

export const WORDS_IN_FIELD = 4;
/** Fewer say little about how the others of their kind are filled in. */
export const ENOUGH = 20;

/** People fill cards in as they like. The word is in the field that most often holds something the dictionary has, with kanji where two do. -1 when none does. */
export function wordField(cards: string[][], has: (word: string) => boolean): number {
  let best = { field: -1, score: 0 };
  for (let field = 0; field < Math.max(...cards.map((c) => c.length)); field++) {
    const words = cards.map((c) => c[field] ?? "").filter(has), kanji = words.filter((w) => HAN.test(w)).length;
    if (words.length < cards.length / 2) continue;
    // Cards that teach how a letter is written say nothing about words. A few words of one kanji are no such deck yet.
    const single = words.filter((w) => LETTER.test(w)).length;
    if (single > words.length * 0.9 && (kanji === 0 || words.length >= ENOUGH)) continue;
    if (words.length + kanji > best.score) best = { field, score: words.length + kanji };
  }
  return best.field;
}

/** Which field has the word, for each kind of card. */
export type WordFields = Record<string, number>;
