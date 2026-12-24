import { transaction, type Queryable } from "./db";

type Kept = {
  /** Its row in `dictionary_versions`. */
  language: string;
  loader?: number;
  /** Counts what is stored, words or readings first and then whatever else would tell that a file is not what it was. */
  count: string;
  countParams?: unknown[];
  /** With fewer than this, the file was cut short. */
  least: number;
};

/** A new version has about as much in it as the last one, or something is wrong with it. */
const SHRINKS_TO = 0.9;

/**
 * Replaces a dictionary with what `fill` writes, which returns the version it wrote. All in one transaction, so the old
 * one answers until the new one is complete, and stays when the load dies halfway or leaves far less than there was.
 */
export async function replaceDictionary({ language, loader = 1, count, countParams = [], least }: Kept, fill: (db: Queryable) => Promise<string>): Promise<number> {
  return transaction(async (db) => {
    const counted = async () => Object.values((await db.query<Record<string, string>>(count, countParams)).rows[0]!).map(Number);
    // Another loader may well keep less on purpose.
    const comparable = (await db.query("SELECT 1 FROM dictionary_versions WHERE language = $1 AND loader = $2", [language, loader])).rowCount;
    const before = comparable ? await counted() : [];
    const version = await fill(db);
    const after = await counted();
    if (after[0]! < least) throw new Error(`The dictionary for ${language} looks incomplete: only ${after[0]} words.`);
    const short = before.findIndex((n, i) => after[i]! < n * SHRINKS_TO);
    if (short >= 0) throw new Error(`Version ${version} of the dictionary for ${language} has far less in it than the one before, which stays: ${after[short]} instead of ${before[short]}.`);
    await db.query(
      `INSERT INTO dictionary_versions (language, version, loader) VALUES ($1, $2, $3)
       ON CONFLICT (language) DO UPDATE SET version = EXCLUDED.version, loader = EXCLUDED.loader, loaded_at = now()`,
      [language, version, loader],
    );
    return after[0]!;
  });
}
