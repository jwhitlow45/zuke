import { readFile } from "node:fs/promises";
import path from "node:path";
import { one, query } from "./db";
import { replaceDictionary } from "./dictionaryStore";
import { downloadLatest, entriesIn } from "./jmdictRelease";

/**
 * How Japanese names are read, from JMnedict, the dictionary of names of the
 * same people as JMdict and under the same license. It has 740,000 of them, and
 * nearly every word is a name too, so it only answers about what was already
 * found to be one.
 */

/** Its row in `dictionary_versions`. Not a language, so nothing takes it for a dictionary. */
export const NAMES = "ja-names";

/** Goes up when `loadNames` changes what it keeps or db/names.tsv changes, so that names stored before that are loaded again. */
const NAMES_LOADER = 2;

type Entry = { kanji: { text: string }[]; kana: { text: string; appliesToKanji: string[] }[]; translation: { type: string[] }[] };

/** What a name can be besides somebody's. The rest are first, last, and whole names, and those nobody has sorted yet. */
const THINGS = new Set(["place", "station", "organization", "company", "product", "work", "serv", "ev", "obj", "doc", "ship"]);

export async function namesOutdated(): Promise<boolean> {
  return (await one("SELECT 1 FROM dictionary_versions WHERE language = $1 AND loader = $2", [NAMES, NAMES_LOADER])) === null;
}

/** How many people on Wikidata are called what, by last name and by first name. scripts/names.mts makes that file. */
async function countedNames(): Promise<[name: string, reading: string, last: number, first: number][]> {
  const file = await readFile(path.join(process.cwd(), "db", "names.tsv"), "utf8");
  return file.split("\n").filter((line) => line && !line.startsWith("#")).flatMap((line) => {
    const [name, ...lists] = line.split("\t") as [string, string, string];
    const [last, first] = lists.map((list) => new Map([...list.matchAll(/(\S+) (\d+)/g)].map((m) => [m[1]!, Number(m[2])]))) as [Map<string, number>, Map<string, number>];
    return [...new Set([...last.keys(), ...first.keys()])].map((reading): [string, string, number, number] => [name, reading, last.get(reading) ?? 0, first.get(reading) ?? 0]);
  });
}

/**
 * Loads the names that have kanji. JMnedict lists every reading it ever came
 * across without a word on which is usual: 上田 can be うえだ, but also ういるそん.
 * So the names in it are counted for each other. `people` is how many known
 * people are called so and read so, by first or last name, and `longer` how many
 * other names begin that way, as 新宿区 does for 新宿. JMnedict has few people born
 * since the nineties, so those on Wikidata count along: 200,000 of them.
 */
export async function loadNames(log: (message: string) => void): Promise<void> {
  const { version, file } = await downloadLatest("jmnedict-all", log);
  const count = await replaceDictionary({
    language: NAMES, loader: NAMES_LOADER, least: 100_000, count: "SELECT count(*), count(*) FILTER (WHERE people > 0) AS people, count(*) FILTER (WHERE longer > 0) AS longer FROM dictionary_names",
  }, async (db) => {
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
    await db.query(`
      WITH names AS (SELECT name, reading, bool_or(person) AS person, bool_or(whole) AS whole FROM heard GROUP BY name, reading),
      halves AS (
        SELECT w.name AS of, w.reading AS read, a.name AS first, a.reading AS first_reading, b.name AS last, b.reading AS last_reading
        FROM names w CROSS JOIN generate_series(1, char_length(w.name) - 1) AS at
        JOIN heard a ON a.name = left(w.name, at) AND starts_with(w.reading, a.reading)
        JOIN heard b ON b.name = substr(w.name, at + 1) AND b.reading = substr(w.reading, char_length(a.reading) + 1)
        WHERE w.whole
      ),
      people AS (
        SELECT name, reading, count(DISTINCT (of, read)) AS n, count(DISTINCT (of, read)) FILTER (WHERE given) AS given
        FROM (SELECT of, read, first AS name, first_reading AS reading, false AS given FROM halves UNION ALL SELECT of, read, last, last_reading, true FROM halves) h GROUP BY name, reading
      ),
      longer AS (
        SELECT a.name, a.reading, count(DISTINCT (w.name, w.reading)) AS n
        FROM names w CROSS JOIN generate_series(2, char_length(w.name) - 1) AS at
        JOIN heard a ON a.name = left(w.name, at) AND starts_with(w.reading, a.reading) AND a.reading <> w.reading
        WHERE NOT w.whole GROUP BY a.name, a.reading
      )
      INSERT INTO dictionary_names (name, reading, person, people, given, longer)
      SELECT name, reading, person, coalesce(p.n, 0), coalesce(p.given, 0), coalesce(l.n, 0) FROM names LEFT JOIN people p USING (name, reading) LEFT JOIN longer l USING (name, reading) ORDER BY name`);
    const counted = await countedNames();
    await db.query(`
      INSERT INTO dictionary_names (name, reading, person, people, given, longer) SELECT name, reading, true, last + first, first, 0 FROM unnest($1::text[], $2::text[], $3::int[], $4::int[]) AS t(name, reading, last, first)
      ON CONFLICT (name, reading) DO UPDATE SET person = true, people = dictionary_names.people + EXCLUDED.people, given = dictionary_names.given + EXCLUDED.given`,
      [0, 1, 2, 3].map((i) => counted.map((row) => row[i])));
    return version;
  });
  await query("ANALYZE dictionary_names");
  log(`names ready: ${count} readings`);
}

/** What people are called by, after their name. */
export const TITLES = new Set(["さん", "さま", "くん", "ちゃん", "君", "様", "氏", "殿", "先生", "先輩"]);
