import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import type { ReadableStream } from "node:stream/web";
import { one, query, transaction } from "./db";
import { classMatches, deinflect, isJapanese, toHiragana } from "./japanese";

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

/** Only what a lookup shows. The full records are three times the size. */
export type DictionaryData = {
  kanji: string[];
  kana: string[];
  senses: { pos: string[]; notes: string[]; glosses: string[] }[];
};

export type LookupResult = {
  id: number;
  /** The part of the text that matched. */
  matched: string;
  /** Endings that were unwound, innermost first, such as ["causative", "past"]. */
  steps: string[];
  common: boolean;
} & DictionaryData;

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
export async function loadJapaneseDictionary(log: (message: string) => void): Promise<void> {
  const release = (await (await fetch(RELEASE, { headers: { "User-Agent": "Zuke" }, signal: AbortSignal.timeout(20_000) })).json()) as {
    tag_name: string;
    assets?: { name: string; browser_download_url: string }[];
  };
  const asset = release.assets?.find((a) => /^jmdict-eng-\d.*\.json\.tgz$/.test(a.name));
  if (!asset) throw new Error("The dictionary download could not be found.");
  log(`downloading dictionary ${release.tag_name}`);
  const res = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok || !res.body) throw new Error(`The dictionary download failed with status ${res.status}.`);

  const source = Readable.fromWeb(res.body as ReadableStream).pipe(createGunzip());
  const lines = createInterface({ input: source, crlfDelay: Infinity });
  // One transaction, so a download that dies halfway leaves nothing behind.
  const count = await transaction(async (db) => {
    await db.query("DELETE FROM dictionary_entries");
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

/** Looks up the longest word starting at the beginning of `text`, whatever follows it. */
export async function lookupJapanese(text: string): Promise<LookupResult[]> {
  const start = [...text.normalize("NFKC").trimStart()].slice(0, LONGEST_WORD);
  const end = start.findIndex((c) => !isJapanese(c));
  const run = start.slice(0, end < 0 ? undefined : end);
  if (run.length === 0) return [];

  const candidates = run.flatMap((_, i) => {
    const matched = run.slice(0, run.length - i).join("");
    return deinflect(matched).flatMap((c) => {
      const hiragana = toHiragana(c.term);
      const base = { matched, class: c.class, steps: c.steps };
      return hiragana === c.term ? [{ ...base, term: c.term }] : [{ ...base, term: c.term }, { ...base, term: hiragana }];
    });
  });
  const rows = await query<{ term: string; id: number; common: boolean; data: DictionaryData }>(
    `SELECT t.term, e.id, e.common, e.data FROM dictionary_terms t JOIN dictionary_entries e ON e.id = t.entry_id WHERE t.term = ANY($1::text[])`,
    [[...new Set(candidates.map((c) => c.term))]],
  );
  const byTerm = Map.groupBy(rows, (r) => r.term);

  const results = new Map<number, LookupResult & { exact: boolean }>();
  // Candidates run from longest to shortest and from least to most unwound, so
  // the first way of reaching an entry is the best one.
  for (const c of candidates) {
    for (const row of byTerm.get(c.term) ?? []) {
      if (results.has(row.id) || !classMatches(c.class, row.data.senses.flatMap((s) => s.pos))) continue;
      const exact = row.data.kanji.length === 0 || row.data.kanji.includes(c.term) || row.data.senses.some((s) => s.notes.includes("uk"));
      results.set(row.id, { id: row.id, matched: c.matched, steps: c.steps, common: row.common, exact, ...row.data });
    }
  }
  return [...results.values()]
    .sort((a, b) => b.matched.length - a.matched.length || Number(b.exact) - Number(a.exact) || Number(b.common) - Number(a.common) || a.steps.length - b.steps.length)
    .slice(0, 12)
    .map(({ exact: _, ...r }) => r);
}
