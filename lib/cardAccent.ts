import { accentKind } from "./accents";
import { pitchesOf } from "./cardPitch";
import type { WordFields } from "./cardText";
import { plainReading, saysOnCards, SIMPLIFIED, wordsLike } from "./cardWords";
import type { LearnedCard } from "./sources/types";
import { lookupKey } from "./spelling";
import { syllables } from "./tones";

/**
 * How the word on a flashcard is said, as far as its spelling leaves that out.
 * `word` is as the card has it, in kanji or in Chinese characters where it does.
 */
export type CardAccent =
  /** After which sound of the kana the voice falls, and 0 when it does not. */
  | { word: string; kana: string; fall: number }
  /** The word with its stress or its accent. See lib/accents.ts. */
  | { word: string; said: string }
  /** The reading whose syllables have the tones, which is the word itself in Vietnamese. */
  | { word: string; reading: string };

/** Which cards have a word whose accent, stress, or tones are certain, and what they are. */
export async function accentsOf(cards: LearnedCard[], language: string, fields: WordFields): Promise<Map<string, CardAccent>> {
  if (language === "ja") return pitchesOf(cards, fields);
  const kind = accentKind(language), found = new Map<string, CardAccent>();
  if (!kind) return found;
  const says = await saysOnCards(cards, language, fields), like = Map.groupBy(await wordsLike([...new Set([...says.values()].flat().map((s) => lookupKey(s.word, language)))], language), (w) => w.key);
  for (const [card, [say]] of says) {
    if (!say) continue;
    // 学生 is found as the other spelling of 學生.
    const same = (like.get(lookupKey(say.word, language)) ?? []).filter((w) => (w.note === null ? w.word === say.word : w.note.startsWith(SIMPLIFIED)));
    const ways = same.filter((w) => say.reading === say.word || plainReading(w.reading) === say.reading);
    if (kind === "tones") {
      const reading = language === "vi" ? say.word : ways.find((w) => w.reading)?.reading?.replace(/\s*\(.*$/, "");
      if (reading && syllables(say.word, reading, language)) found.set(card, { word: say.word, reading });
      continue;
    }
    // Some entries of a word say nothing about it, such as that of a name. Two that differ leave it open.
    const [said, other] = new Set(ways.map((w) => w.said).filter((s) => s !== null));
    if (said && !other) found.set(card, { word: say.word, said });
  }
  return found;
}
