import { query } from "./db";
import { dictionaryReady } from "./dictionary";
import { Terms, wordsAt } from "./japaneseLookup";
import { tokenize, units } from "./japaneseWords";
import { japaneseAt, mayHold, type KnownWord, type Placed } from "./known";
import { listedText, TEXTS, wordsSaid, type Text } from "./vocabulary";
import { knownWords } from "./words";

/** Lines read before whoever else is waiting gets a turn. */
const LINES_AT_ONCE = 30;
/** Kinds of small words that no longer one begins with. The な of そうなんだ is one, so the なんだ there is not 何だ. */
const SMALL = new Set(["助詞", "助動詞"]);

/**
 * Where saved words are said that the list of a text's words leaves out, such as phrases, names, and small words.
 * Each place that has the letters of one is looked up as a tap on it would be. `listed` is that list, whose places
 * are known already.
 */
export async function placesBesides(words: KnownWord[], lines: { text: string }[], listed: Placed[], terms = new Terms()): Promise<Placed[]> {
  const ids = new Set(words.flatMap((w) => w.entries)), writtenAt = japaneseAt(words), possible = mayHold(words, "ja");
  const taken = new Map<number, [from: number, to: number][]>();
  for (const { spots } of listed) for (let i = 0; i < spots.length; i += 3) taken.set(spots[i]!, [...(taken.get(spots[i]!) ?? []), [spots[i + 1]!, spots[i + 1]! + spots[i + 2]!]]);
  const found = new Map<number, Placed>();
  for (const [number, { text }] of lines.entries()) {
    if (number % LINES_AT_ONCE === 0) await new Promise(setImmediate);
    const line = text.normalize("NFC");
    if (line.length !== text.length || !possible(line)) continue;
    const tokens = await tokenize(line), ends = new Set(tokens.map((t) => t.end));
    let done = 0;
    for (const { start, tokens: [head] } of units(tokens)) {
      if (start < done) continue;
      const range = writtenAt(line, start, ends);
      if (!range || (SMALL.has(head!.pos) && head!.end < range[1]) || taken.get(number)?.some(([from, to]) => from <= start && to >= range[1])) continue;
      const result = (await wordsAt(line.slice(start, start + 80), line.slice(Math.max(0, start - 20), start), terms)).find((r) => ids.has(r.id));
      if (!result) continue;
      const from = start - (result.back ?? 0);
      const place = found.get(result.id) ?? { id: result.id, word: result.word, spots: [] };
      place.spots.push(number, from, result.matched.length);
      found.set(result.id, place);
      done = from + result.matched.length;
    }
  }
  return [...found.values()];
}

/** The same for everything somebody saved, in one video or chapter. Null as long as its words are not listed. */
export async function savedBesides(userId: string, text: Text): Promise<Placed[] | null> {
  const key = await listedText(userId, text);
  if (!key) return null;
  const words = await knownWords(userId, "ja");
  if (words.length === 0) return [];
  const [[row], listed] = await Promise.all([
    query<{ lines: { text: string }[] }>(`SELECT lines FROM ${TEXTS} t WHERE media_key = $1`, [key]),
    query<Placed>("SELECT entry_id AS id, word, spots FROM vocabulary_words WHERE media_key = $1", [key]),
  ]);
  return row ? placesBesides(words, row.lines, listed) : null;
}

/** The same for lines that are kept nowhere, such as those read in a picture. */
export async function savedBesidesIn(userId: string, lines: { text: string }[]): Promise<Placed[] | null> {
  if (!(await dictionaryReady("ja"))) return null;
  const words = await knownWords(userId, "ja");
  return words.length ? placesBesides(words, lines, await wordsSaid(lines)) : [];
}
