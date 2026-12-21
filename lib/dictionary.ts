import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import type { ReadableStream } from "node:stream/web";
import { one, query, transaction } from "./db";
import { classMatches, deinflect, isJapanese, toHiragana } from "./japanese";
import { loadWiktionary, lookupWiktionary } from "./wiktionary";

/**
 * Japanese to English lookup using JMdict, the dictionary behind Jisho and
 * Yomitan. It is published by the Electronic Dictionary Research and
 * Development Group under CC BY-SA 4.0, which requires crediting it wherever it
 * is shown.
 */

const RELEASE = "https://api.github.com/repos/scriptin/jmdict-simplified/releases/latest";

type Form = { text: string; common: boolean; tags: string[] };
type Word = {
  id: string;
  kanji: Form[];
  kana: Form[];
  sense: { partOfSpeech: string[]; misc: string[]; info: string[]; gloss: { text: string }[] }[];
};

export type Sense = { pos: string[]; notes: string[]; glosses: string[] };

/** Only what a lookup shows. The full records are three times the size. */
type DictionaryData = { kanji: string[]; kana: string[]; senses: Sense[] };

/** What a lookup in any language answers with. */
export type LookupResult = {
  id: number;
  /** The dictionary form. */
  word: string;
  reading: string | null;
  /** The part of the text that matched. */
  matched: string;
  /** How the matched form was made, such as ["causative", "past"]. */
  steps: string[];
  common: boolean;
  senses: Sense[];
};

export async function loadDictionary(language: string, log: (message: string) => void): Promise<void> {
  await (language === "ja" ? loadJapaneseDictionary(log) : loadWiktionary(language, log));
}

/** Looks up the word at the start of `text`, whatever follows it. */
export const lookup = (text: string, language: string): Promise<LookupResult[]> => (language === "ja" ? lookupJapanese(text) : lookupWiktionary(text, language));

export async function dictionaryReady(language: string): Promise<boolean> {
  return (await one("SELECT 1 FROM dictionary_versions WHERE language = $1", [language])) !== null;
}

function compact(word: Word): { id: number; common: boolean; data: DictionaryData; terms: string[] } {
  // Search-only spellings are misspellings and rarities. They are found, but not shown.
  const shown = (forms: Form[]) => forms.filter((f) => !f.tags.includes("sK") && !f.tags.includes("sk")).map((f) => f.text);
  const all = [...word.kanji, ...word.kana].map((f) => f.text);
  return {
    id: Number(word.id),
    common: [...word.kanji, ...word.kana].some((f) => f.common),
    data: {
      kanji: shown(word.kanji),
      kana: shown(word.kana),
      senses: word.sense.map((s) => ({ pos: s.partOfSpeech, notes: [...s.misc, ...s.info], glosses: s.gloss.map((g) => g.text) })),
    },
    terms: [...new Set([...all, ...all.map(toHiragana)])],
  };
}

/**
 * Downloads and loads the dictionary. Read line by line, since the file has one
 * word per line: parsing all 118 MB at once would need several times that in
 * memory, which a small home server may not have.
 */
async function loadJapaneseDictionary(log: (message: string) => void): Promise<void> {
  const release = (await (await fetch(RELEASE, { headers: { "User-Agent": "Zuke" }, signal: AbortSignal.timeout(20_000) })).json()) as {
    tag_name: string;
    assets?: { name: string; browser_download_url: string }[];
  };
  const asset = release.assets?.find((a) => /^jmdict-eng-\d.*\.json\.tgz$/.test(a.name));
  if (!asset) throw new Error("The dictionary download could not be found.");
  log(`downloading dictionary ${release.tag_name}`);
  const res = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok || !res.body) throw new Error(`The dictionary download failed with status ${res.status}.`);

  // One transaction, so a download that dies halfway leaves nothing behind.
  const count = await transaction(async (db) => {
    await db.query("DELETE FROM dictionary_entries");
    // Opened only now, with nothing to wait for before the loop below. Lines it
    // reads before the loop starts are lost, which once cost the first 9,516
    // words, それとも among them.
    const source = Readable.fromWeb(res.body as ReadableStream).pipe(createGunzip());
    const lines = createInterface({ input: source, crlfDelay: Infinity });
    let batch: ReturnType<typeof compact>[] = [];
    let total = 0;
    const flush = async () => {
      if (batch.length === 0) return;
      await db.query(
        "INSERT INTO dictionary_entries (id, common, data) SELECT * FROM unnest($1::int[], $2::boolean[], $3::jsonb[]) ON CONFLICT DO NOTHING",
        [batch.map((w) => w.id), batch.map((w) => w.common), batch.map((w) => JSON.stringify(w.data))],
      );
      const pairs = batch.flatMap((w) => w.terms.map((t) => [t, w.id] as const));
      await db.query("INSERT INTO dictionary_terms (term, entry_id) SELECT * FROM unnest($1::text[], $2::int[]) ON CONFLICT DO NOTHING", [pairs.map((p) => p[0]), pairs.map((p) => p[1])]);
      total += batch.length;
      batch = [];
    };
    for await (const line of lines) {
      if (!line.startsWith('{"id":')) continue;
      // Cut at the last brace, because what follows a word is a comma, or on the
      // final line the bracket that closes the whole list.
      batch.push(compact(JSON.parse(line.slice(0, line.lastIndexOf("}") + 1)) as Word));
      if (batch.length >= 2000) await flush();
    }
    await flush();
    if (total < 100_000) throw new Error(`The dictionary looks incomplete: only ${total} words.`);
    await db.query(
      `INSERT INTO dictionary_versions (language, version) VALUES ('ja', $1)
       ON CONFLICT (language) DO UPDATE SET version = EXCLUDED.version, loaded_at = now()`,
      [release.tag_name],
    );
    return total;
  });
  await query("ANALYZE dictionary_terms");
  log(`dictionary ready: ${count} words`);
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
/** The most used come first. 今日 has five, and the rest would only be noise on a flashcard. */
const READINGS_SHOWN = 2;

async function lookupJapanese(text: string): Promise<LookupResult[]> {
  const start = [...text.normalize("NFKC").trimStart()].slice(0, LONGEST_WORD);
  const end = start.findIndex((c) => !isJapanese(c));
  const run = start.slice(0, end < 0 ? undefined : end);
  if (run.length === 0) return [];

  const candidates = run.flatMap((_, i) => {
    const matched = run.slice(0, run.length - i).join("");
    return deinflect(matched).flatMap((c) => {
      const hiragana = toHiragana(c.term);
      const base = { matched, class: c.class, steps: c.steps };
      return hiragana === c.term ? [{ ...base, term: c.term, converted: false }] : [{ ...base, term: c.term, converted: false }, { ...base, term: hiragana, converted: true }];
    });
  });
  const rows = await query<{ term: string; id: number; common: boolean; data: DictionaryData }>(
    `SELECT t.term, e.id, e.common, e.data FROM dictionary_terms t JOIN dictionary_entries e ON e.id = t.entry_id WHERE t.term = ANY($1::text[])`,
    [[...new Set(candidates.map((c) => c.term))]],
  );
  const byTerm = Map.groupBy(rows, (r) => r.term);

  const results = new Map<number, LookupResult & { exact: boolean; otherScript: boolean; grammar: boolean }>();
  // Candidates run from longest to shortest and from least to most unwound, so
  // the first way of reaching an entry is the best one.
  for (const c of candidates) {
    for (const row of byTerm.get(c.term) ?? []) {
      if (results.has(row.id) || !classMatches(c.class, row.data.senses.flatMap((s) => s.pos))) continue;
      const exact = row.data.kanji.length === 0 || row.data.kanji.includes(c.term) || row.data.senses.some((s) => s.notes.includes("uk"));
      const { kanji, kana, senses } = row.data;
      // Katakana words are also filed under hiragana, so katakana in the text finds
      // words written in hiragana. The other way round it mostly finds nonsense: the
      // は and です of 今日はですね read as ハデス, Hades. Kept, but last.
      const otherScript = !c.converted && !kanji.includes(c.term) && !kana.includes(c.term) && kana.some((k) => k !== c.term && toHiragana(k) === c.term);
      // Grammar words count as common: JMdict leaves some unmarked, so the ます of
      // 思います came after 鱒, trout. 事 and 物 are marked, so こと and もの stay nouns.
      // Only as spelled in the text, or the つ of この2つ would be っつ, and バイ in
      // katakana a dialect particle rather than bye. Not archaic ones either.
      const grammar = !c.converted && kana.includes(c.term) && senses.some((s) => !s.notes.includes("arch") && s.pos.some((p) => GRAMMAR.has(p)));
      // The spelling and reading in the text come before the usual ones, since that is what is being learned.
      const word = kanji.includes(c.term) ? c.term : (kanji[0] ?? kana[0]!);
      const readings = [...new Set([...kana.filter((k) => k === c.term), ...kana])].slice(0, READINGS_SHOWN);
      results.set(row.id, { id: row.id, word, reading: kanji.length ? readings.join("、") : null, matched: c.matched, steps: c.steps, common: row.common, senses, exact, otherScript, grammar });
    }
  }
  const usual = (r: { common: boolean; grammar: boolean }) => r.common || r.grammar;
  const sorted = [...results.values()].sort((a, b) => Number(a.otherScript) - Number(b.otherScript) || b.matched.length - a.matched.length || Number(b.exact) - Number(a.exact) || Number(usual(b)) - Number(usual(a)) || Number(b.common) - Number(a.common) || a.steps.length - b.steps.length);
  return particleFirst(run.join(""), sorted)
    .slice(0, 12)
    .map(({ exact: _, otherScript: __, grammar: ___, ...r }) => r);
}
