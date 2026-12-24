import { one, query, transaction } from "./db";
import { toHiragana } from "./japanese";
import type { Token } from "./japaneseWords";
import { downloadLatest, entriesIn } from "./jmdictRelease";

/**
 * How Japanese names are read, from JMnedict, the dictionary of names of the
 * same people as JMdict and under the same license. It has 740,000 of them, and
 * nearly every word is a name too, so it only answers about what was already
 * found to be one.
 */

/** Its row in `dictionary_versions`. Not a language, so nothing takes it for a dictionary. */
export const NAMES = "ja-names";

/** Goes up when `loadNames` changes what it keeps, so that names stored before that are loaded again. */
const NAMES_LOADER = 1;

type Entry = { kanji: { text: string }[]; kana: { text: string; appliesToKanji: string[] }[]; translation: { type: string[] }[] };

/** What a name can be besides somebody's. The rest are first, last, and whole names, and those nobody has sorted yet. */
const THINGS = new Set(["place", "station", "organization", "company", "product", "work", "serv", "ev", "obj", "doc", "ship"]);

export async function namesOutdated(): Promise<boolean> {
  return (await one("SELECT 1 FROM dictionary_versions WHERE language = $1 AND loader = $2", [NAMES, NAMES_LOADER])) === null;
}

/**
 * Loads the names that have kanji. JMnedict lists every reading it ever came
 * across without a word on which is usual: 上田 can be うえだ, but also ういるそん.
 * So the names in it are counted for each other. `people` is how many known
 * people are called so and read so, by first or last name, and `longer` how many
 * other names begin that way, as 新宿区 does for 新宿.
 */
export async function loadNames(log: (message: string) => void): Promise<void> {
  const { version, file } = await downloadLatest("jmnedict-all", log);
  const count = await transaction(async (db) => {
    await db.query("CREATE TEMP TABLE heard (name TEXT NOT NULL, reading TEXT NOT NULL, person BOOLEAN NOT NULL, whole BOOLEAN NOT NULL) ON COMMIT DROP");
    let batch: [name: string, reading: string, person: boolean, whole: boolean][] = [];
    const flush = async () => {
      await db.query("INSERT INTO heard SELECT * FROM unnest($1::text[], $2::text[], $3::boolean[], $4::boolean[])", [0, 1, 2, 3].map((i) => batch.map((row) => row[i])));
      batch = [];
    };
    for await (const { kanji, kana, translation } of entriesIn<Entry>(file)) {
      const types = translation.flatMap((t) => t.type);
      for (const { text } of kanji) for (const k of kana) {
        if (k.appliesToKanji.includes("*") || k.appliesToKanji.includes(text)) batch.push([text.normalize("NFKC"), k.text, types.some((t) => !THINGS.has(t)), types.includes("person")]);
      }
      if (batch.length >= 5000) await flush();
    }
    await flush();
    await db.query("CREATE INDEX ON heard (name)");
    await db.query("ANALYZE heard");
    await db.query("DELETE FROM dictionary_names");
    const { rowCount } = await db.query(`
      WITH names AS (SELECT name, reading, bool_or(person) AS person, bool_or(whole) AS whole FROM heard GROUP BY name, reading),
      halves AS (
        SELECT w.name AS of, w.reading AS read, a.name AS first, a.reading AS first_reading, b.name AS last, b.reading AS last_reading
        FROM names w CROSS JOIN generate_series(1, char_length(w.name) - 1) AS at
        JOIN heard a ON a.name = left(w.name, at) AND starts_with(w.reading, a.reading)
        JOIN heard b ON b.name = substr(w.name, at + 1) AND b.reading = substr(w.reading, char_length(a.reading) + 1)
        WHERE w.whole
      ),
      people AS (
        SELECT name, reading, count(DISTINCT (of, read)) AS n
        FROM (SELECT of, read, first AS name, first_reading AS reading FROM halves UNION ALL SELECT of, read, last, last_reading FROM halves) h GROUP BY name, reading
      ),
      longer AS (
        SELECT a.name, a.reading, count(DISTINCT (w.name, w.reading)) AS n
        FROM names w CROSS JOIN generate_series(2, char_length(w.name) - 1) AS at
        JOIN heard a ON a.name = left(w.name, at) AND starts_with(w.reading, a.reading) AND a.reading <> w.reading
        WHERE NOT w.whole GROUP BY a.name, a.reading
      )
      INSERT INTO dictionary_names (name, reading, person, people, longer)
      SELECT name, reading, person, coalesce(p.n, 0), coalesce(l.n, 0) FROM names LEFT JOIN people p USING (name, reading) LEFT JOIN longer l USING (name, reading) ORDER BY name`);
    if ((rowCount ?? 0) < 100_000) throw new Error(`The names look incomplete: only ${rowCount} readings.`);
    await db.query(
      `INSERT INTO dictionary_versions (language, version, loader) VALUES ($1, $2, $3)
       ON CONFLICT (language) DO UPDATE SET version = EXCLUDED.version, loader = EXCLUDED.loader, loaded_at = now()`,
      [NAMES, version, NAMES_LOADER],
    );
    return rowCount;
  });
  await query("ANALYZE dictionary_names");
  log(`names ready: ${count} readings`);
}

/** How a name is read. `sure` when it is only ever read that one way. Otherwise these are the one or two likeliest, best first. */
export type Read = { readings: string[]; sure: boolean };

/** What people are called by, after their name. */
export const TITLES = new Set(["さん", "さま", "くん", "ちゃん", "君", "様", "氏", "殿", "先生", "先輩"]);

/**
 * How `name` is read, or null when nobody knows. `own` is how kuromoji reads it, which counts as much as one person
 * called so: it reads nine in ten family names right and four in five first names, and the counts do a little better.
 */
export async function readName(name: string, own: string | null, place: boolean): Promise<Read | null> {
  const rows = await query<{ reading: string; people: number; longer: number }>("SELECT reading, people, longer FROM dictionary_names WHERE name = $1 ORDER BY reading", [name]);
  const same = (reading: string) => own !== null && toHiragana(reading) === own;
  if (rows.length < 2) return rows[0] ? { readings: [rows[0].reading], sure: own === null || same(rows[0].reading) } : null;
  const [first, second] = rows
    .map(({ reading, people, longer }) => ({ reading, weight: (place ? longer + people / 10 : people + longer / 10) + (same(reading) ? 1 : 0) }))
    .sort((a, b) => b.weight - a.weight) as [{ reading: string; weight: number }, { reading: string; weight: number }];
  // With nothing to go by, any of them would be a guess. Of two, both can be said.
  if (rows.length > 2 && first.weight === 0) return null;
  const close = (second.weight + 1) / (first.weight + 1) >= (place ? 0.2 : 0.1) && (second.weight > 0 || rows.length === 2);
  return { readings: [first, ...(close ? [second] : [])].map((r) => r.reading), sure: false };
}

/**
 * A name around the tap that kuromoji does not know and took apart, as 一之瀬 into 一, 之, and 瀬. Somewhere nearly everything
 * is a name, 日後 and 目の too. So only what JMdict does not have, and only before a title or in brackets, where captions say who speaks.
 */
export async function nameInPieces(line: string, tokens: Token[], tap: number): Promise<Token | null> {
  const at = tokens.findIndex((t) => t.start <= tap && tap < t.end);
  const spelled = (t: Token | undefined) => t !== undefined && /^[\p{Script=Han}ヶ]+$/u.test(t.surface);
  if (!spelled(tokens[at])) return null;
  let first = at, last = at;
  while (spelled(tokens[first - 1])) first--;
  // 君 ends some names too, but far more often it is the title.
  while (spelled(tokens[last + 1]) && !TITLES.has(tokens[last + 1]!.surface)) last++;
  const end = tokens[last]!.end;
  const speaks = line.slice(0, tokens[first]!.start).endsWith("(") && /^[)\s]/.test(line.slice(end));
  if (first === last || (!speaks && !TITLES.has(tokens[last + 1]?.surface ?? ""))) return null;
  // The 一王子 of 第一王子様 is no name.
  const starts = tokens.slice(first, speaks ? first + 1 : at + 1).filter((t) => t.end < end && tokens[tokens.indexOf(t) - 1]?.pos !== "接頭詞");
  const known = await query<{ name: string }>(
    "SELECT name FROM dictionary_names n WHERE name = ANY($1::text[]) AND person AND NOT EXISTS (SELECT 1 FROM dictionary_terms t WHERE t.term = n.name)", [starts.map((t) => line.slice(t.start, end))],
  );
  const start = starts.find((t) => known.some((k) => k.name === line.slice(t.start, end)));
  return start ? { ...start, end, surface: line.slice(start.start, end), base: "*", reading: "", known: false, pos: "名詞", detail: "固有名詞", kind: "人名" } : null;
}
