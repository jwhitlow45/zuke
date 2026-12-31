import { query } from "./db";
import type { Sense } from "./dictionary";
import { replaceDictionary } from "./dictionaryStore";
import { toHiragana } from "./japanese";
import { downloadLatest, entriesIn } from "./jmdictRelease";
import { loadPitch } from "./pitchFile";

/**
 * JMdict, the Japanese to English dictionary behind Jisho and Yomitan. It is
 * published by the Electronic Dictionary Research and Development Group under
 * CC BY-SA 4.0, which requires crediting it wherever it is shown.
 */

/** Goes up when `compact` changes what it keeps or db/pitch.tsv changes, so that a dictionary stored before that is loaded again. */
export const JAPANESE_LOADER = 3;

type Form = { text: string; common: boolean; tags: string[] };
/** The lists of what it applies to hold "*" where that is everything. */
type Word = {
  id: string;
  kanji: Form[];
  kana: (Form & { appliesToKanji: string[] })[];
  sense: { partOfSpeech: string[]; misc: string[]; info: string[]; dialect: string[]; appliesToKanji: string[]; appliesToKana: string[]; gloss: { type: string | null; text: string }[] }[];
};

/**
 * Only what a lookup shows. The full records are three times the size. `odd`
 * are the spellings and readings that are out of date, irregular, or rare, and
 * `readingOf` has the readings that go with some of the spellings only. The
 * same for a meaning with `kanji` or `kana`. `pitch` is the accent of the
 * readings that have a certain one.
 */
export type DictionaryData = { kanji: string[]; kana: string[]; odd?: string[]; readingOf?: Record<string, string[]>; pitch?: Record<string, number>; senses: (Sense & { kanji?: string[]; kana?: string[] })[] };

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
export async function loadJapaneseDictionary(log: (message: string) => void): Promise<void> {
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

export type JapaneseEntry = { id: number; common: boolean; data: DictionaryData };

/** For many more, Postgres reads the whole table instead of its index, which takes ten times as long. */
const TERMS_AT_ONCE = 1000;

/** What the dictionary has under each of these spellings and readings. One it does not have is left out. */
export async function entriesOf(terms: string[]): Promise<Map<string, JapaneseEntry[]>> {
  const found = new Map<string, JapaneseEntry[]>();
  for (let at = 0; at < terms.length; at += TERMS_AT_ONCE) {
    const rows = await query<JapaneseEntry & { term: string }>(
      "SELECT t.term, e.id, e.common, e.data FROM dictionary_terms t JOIN dictionary_entries e ON e.id = t.entry_id WHERE t.term = ANY($1::text[]) ORDER BY e.id", [terms.slice(at, at + TERMS_AT_ONCE)],
    );
    for (const [term, entries] of Map.groupBy(rows, (r) => r.term)) found.set(term, entries);
  }
  return found;
}

export const entriesById = async (ids: number[]) => new Map((await query<JapaneseEntry>("SELECT id, common, data FROM dictionary_entries WHERE id = ANY($1::int[])", [[...new Set(ids)]])).map((e) => [e.id, e]));
