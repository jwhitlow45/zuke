import { one, query, transaction } from "./db";
import { InvalidInput, type EntryStatus } from "./entries";
import { languageName, normalizeLanguage } from "./languages";

/** The inbox of things whose language was uncertain, grouped so one answer settles a whole show. */

export type ReviewGroup = {
  status: EntryStatus;
  source: string;
  name: string;
  library: string | null;
  connection_id: string | null;
  language: string | null;
  tagged_language: string | null;
  reason: string | null;
  count: number;
  seconds: number;
  latest: Date;
};

export async function reviewGroups(userId: string, status: "review" | "skipped"): Promise<ReviewGroup[]> {
  return query<ReviewGroup>(
    `SELECT status, source, COALESCE(series, title) AS name, library, connection_id, language, tagged_language,
       (array_agg(language_reason ORDER BY occurred_at DESC))[1] AS reason,
       count(*)::int AS count, sum(seconds)::int AS seconds, max(occurred_at) AS latest
     FROM entries WHERE user_id = $1 AND status = $2
     GROUP BY status, source, COALESCE(series, title), library, connection_id, language, tagged_language
     ORDER BY max(occurred_at) DESC LIMIT 200`,
    [userId, status],
  );
}

/**
 * Applies one answer to a group, and optionally remembers it.
 *
 * Remembering a library also settles everything else waiting from that library,
 * since asking again about the next show in it is what the rule is meant to
 * prevent. A dub picked on purpose stays skipped, as the rule leaves it alone
 * the next time too.
 */
export async function resolve(userId: string, input: Record<string, unknown>): Promise<number> {
  const from = input.status === "skipped" ? "skipped" : "review";
  const name = typeof input.name === "string" ? input.name : "";
  const source = typeof input.source === "string" ? input.source : "";
  const connectionId = typeof input.connection_id === "string" ? input.connection_id : null;
  const library = typeof input.library === "string" ? input.library : null;
  const count = input.action === "count";
  const remember = input.remember === "series" || input.remember === "library" ? input.remember : null;
  if (!name || (!count && input.action !== "skip")) throw new InvalidInput("Choose whether to count this or skip it.");
  const language = count ? normalizeLanguage(String(input.language ?? "")) : null;
  if (count && !language) throw new InvalidInput("Choose a language.");
  if (remember === "library" && !library) throw new InvalidInput("This did not come from a library.");

  if (connectionId && !(await one("SELECT 1 FROM connections WHERE id::text = $1 AND user_id = $2", [connectionId, userId]))) {
    throw new InvalidInput("That connection does not exist.");
  }

  return transaction(async (db) => {
    const set = "UPDATE entries SET status = $3, language = COALESCE($4, language), language_reason = 'Set by hand.', skipped_at = CASE WHEN $3 = 'skipped' THEN now() END WHERE user_id = $1 AND status = $2";
    const values = [userId, from, count ? "logged" : "skipped", language];
    const updated = await db.query(`${set} AND source = $5 AND COALESCE(series, title) = $6 AND connection_id::text IS NOT DISTINCT FROM $7`, [...values, source, name, connectionId]);
    let total = updated.rowCount ?? 0;
    // An old tab would otherwise change what happens next time without touching anything it shows.
    if (total === 0) throw new InvalidInput("This was already answered. Reload to see what is left.");
    // "Ask again" has to undo an earlier answer, or the rule would go on skipping it.
    if (!remember) await db.query("DELETE FROM language_rules WHERE user_id = $1 AND scope = 'series' AND lower(value) = lower($2)", [userId, name]);
    if (remember) {
      const value = remember === "library" ? library! : name;
      // A show is the same show everywhere. A library name means something only on its own server.
      const scopeConnection = remember === "library" ? connectionId : null;
      await db.query("DELETE FROM language_rules WHERE user_id = $1 AND scope = $2 AND lower(value) = lower($3) AND connection_id::text IS NOT DISTINCT FROM $4", [userId, remember, value, scopeConnection]);
      await db.query("INSERT INTO language_rules (user_id, connection_id, scope, value, action, language) VALUES ($1, $2, $3, $4, $5, $6)", [
        userId, scopeConnection, remember, value.slice(0, 300), count ? "assume" : "skip", language,
      ]);
      if (remember === "library") {
        const rest = await db.query(`${set} AND library = $5 AND connection_id::text IS NOT DISTINCT FROM $6 AND dub IS NOT TRUE`, [...values, library, connectionId]);
        total += rest.rowCount ?? 0;
      }
    }
    return total;
  });
}

/**
 * Changes what a remembered answer says, from Settings.
 *
 * Moving from one language to another also moves the time it already counted,
 * since that is what fixing a wrong answer is for. Skipping, or no longer
 * skipping, only changes what plays next: skipped entries are deleted after two
 * weeks, so turning logged time into skipped time would lose it.
 */
export async function changeRule(userId: string, id: string, choice: unknown, targets: string[]): Promise<boolean> {
  const skip = choice === "skip";
  const language = skip ? null : normalizeLanguage(String(choice ?? ""));
  if (!skip && (!language || !targets.includes(language))) throw new InvalidInput("Choose one of your languages.");
  return transaction(async (db) => {
    const rule = (await db.query<{ id: string; scope: "series" | "library"; value: string; action: string; language: string | null; connection_id: string | null }>(
      "SELECT id, scope, value, action, language, connection_id::text FROM language_rules WHERE id::text = $1 AND user_id = $2 FOR UPDATE",
      [id, userId],
    )).rows[0];
    if (!rule) return false;
    await db.query("UPDATE language_rules SET action = $2, language = $3 WHERE id = $1", [rule.id, skip ? "skip" : "assume", language]);
    if (language && rule.action === "assume" && rule.language && rule.language !== language) {
      const scope = rule.scope === "series" ? "lower(COALESCE(series, title)) = lower($5)" : "library = $5 AND connection_id::text IS NOT DISTINCT FROM $6";
      await db.query(
        `UPDATE entries SET language = $3, language_reason = $4 WHERE user_id = $1 AND status = 'logged' AND language = $2 AND ${scope}`,
        [userId, rule.language, language, `A rule treats "${rule.value}" as ${languageName(language)}.`, rule.value, ...(rule.scope === "series" ? [] : [rule.connection_id])],
      );
    }
    return true;
  });
}
