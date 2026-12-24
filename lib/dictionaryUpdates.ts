import { adminZone } from "./backup";
import { one, query } from "./db";
import { loadDictionary } from "./dictionary";
import { latestRelease } from "./jmdictRelease";
import { loadNames, NAMES } from "./names";
import { wallClock } from "./time";
import { latestWiktionary } from "./wiktionary";

/** From two until five, while nobody is likely to look anything up. A load keeps a small server busy for a minute. */
const NIGHT = ["02", "03", "04"];

/**
 * Loads the newer version of a dictionary when there is one, for the worker. Each is looked at once a week, which is how
 * often JMdict comes out, and its license asks for at least once a month. One that fails is left alone for as long.
 */
export async function updateNextDictionary(log: (message: string) => void, now = new Date()): Promise<void> {
  if (!NIGHT.includes(wallClock(now, (await adminZone()) ?? "UTC").slice(11, 13))) return;
  const due = await one<{ language: string; version: string }>(
    `SELECT language, version FROM dictionary_versions WHERE checked_at < $1::timestamptz - interval '6 days 12 hours'
     AND (language IN (SELECT language FROM user_languages) OR (language = $2 AND EXISTS (SELECT 1 FROM user_languages WHERE language = 'ja')))
     ORDER BY checked_at, language LIMIT 1`, [now, NAMES],
  );
  if (!due) return;
  // Before trying, or a failure would download it all again every minute.
  await query("UPDATE dictionary_versions SET checked_at = $2 WHERE language = $1", [due.language, now]);
  const japanese = due.language === "ja" || due.language === NAMES;
  const latest = japanese ? (await latestRelease()).tag_name : await latestWiktionary(due.language);
  if (!latest || latest === due.version) return;
  await (due.language === NAMES ? loadNames(log) : loadDictionary(due.language, log));
}
