import { one, query, transaction } from "./db";
import { answerDeck, deckQuestions } from "./deckQuestions";
import { InvalidInput, type EntryStatus } from "./entries";
import { languageName, normalizeLanguage } from "./languages";

/** The inbox of things whose language or subtitles were uncertain, grouped so one answer settles a whole show. Decks without a language wait there too, and are kept in lib/deckQuestions.ts. */

/** Videos that count already, but whose subtitles nobody knows. */
const ASKS_SUBTITLES = "status = 'logged' AND asks_subtitles AND (SELECT ask_subtitles FROM users WHERE id = entries.user_id)";
const WAITING = `(status = 'review' OR (${ASKS_SUBTITLES}))`;

/** What waits for an answer. */
export async function reviewCount(userId: string): Promise<number> {
  const [entries, decks] = await Promise.all([one<{ n: number }>(`SELECT count(*)::int AS n FROM entries WHERE user_id = $1 AND ${WAITING}`, [userId]), deckQuestions(userId)]);
  return entries!.n + decks.length;
}

export type ReviewGroup = {
  /** "logged" asks for the subtitles, since the language is known. */
  status: EntryStatus;
  source: string;
  name: string;
  /** Only when all of them are the same one. */
  title: string | null;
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
    `SELECT status, source, COALESCE(series, title) AS name, library, connection_id, language, tagged_language, CASE WHEN count(DISTINCT title) = 1 THEN min(title) END AS title,
       (array_agg(language_reason ORDER BY occurred_at DESC))[1] AS reason,
       count(*)::int AS count, sum(seconds)::int AS seconds, max(occurred_at) AS latest
     FROM entries WHERE user_id = $1 AND ${status === "review" ? WAITING : "status = 'skipped'"}
     GROUP BY status, source, COALESCE(series, title), library, connection_id, language, tagged_language
     ORDER BY max(occurred_at) DESC LIMIT 200`,
    [userId],
  );
}

/** What every answer says about the group it is for. */
async function readAnswer(userId: string, input: Record<string, unknown>) {
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  const answer = {
    name: text(input.name) ?? "", source: text(input.source) ?? "", connectionId: text(input.connection_id), library: text(input.library),
    remember: input.remember === "series" || input.remember === "library" ? (input.remember as "series" | "library") : null,
  };
  if (answer.remember === "library" && !answer.library) throw new InvalidInput("This did not come from a library.");
  if (answer.connectionId && !(await one("SELECT 1 FROM connections WHERE id::text = $1 AND user_id = $2", [answer.connectionId, userId]))) {
    throw new InvalidInput("That connection does not exist.");
  }
  return answer;
}

/** An old tab would otherwise change what happens next time without touching anything it shows. */
const ANSWERED = "This was already answered. Reload to see what is left.";
/** Which entries a group is made of, with the source, name, and connection as the values after `from`. */
const group = (from: number) => `source = $${from} AND COALESCE(series, title) = $${from + 1} AND connection_id::text IS NOT DISTINCT FROM $${from + 2}`;

/** Says which subtitles were on, or with `dismiss` that nobody will. Remembering a library settles the rest of it too, as with languages. */
async function resolveSubtitles(userId: string, input: Record<string, unknown>): Promise<number> {
  const { name, source, connectionId, library, remember } = await readAnswer(userId, input);
  const dismiss = input.action === "dismiss";
  const language = dismiss ? null : input.subtitles === "none" ? "none" : normalizeLanguage(String(input.subtitles ?? ""));
  if (!name || (!dismiss && !language)) throw new InvalidInput("Choose which subtitles were on.");
  return transaction(async (db) => {
    const set = "UPDATE entries SET subtitle_language = $2, asks_subtitles = false WHERE user_id = $1 AND status = 'logged' AND asks_subtitles";
    let total = (await db.query(`${set} AND ${group(3)}`, [userId, language, source, name, connectionId])).rowCount ?? 0;
    if (total === 0) throw new InvalidInput(ANSWERED);
    if (dismiss) return total;
    const value = remember === "library" ? library! : name;
    const scopeConnection = remember === "library" ? connectionId : null;
    await db.query("DELETE FROM subtitle_rules WHERE user_id = $1 AND scope = $2 AND lower(value) = lower($3) AND connection_id::text IS NOT DISTINCT FROM $4", [userId, remember ?? "series", value, scopeConnection]);
    if (remember) await db.query("INSERT INTO subtitle_rules (user_id, connection_id, scope, value, language) VALUES ($1, $2, $3, $4, $5)", [userId, scopeConnection, remember, value.slice(0, 300), language]);
    if (remember === "library") total += (await db.query(`${set} AND library = $3 AND connection_id::text IS NOT DISTINCT FROM $4`, [userId, language, library, connectionId])).rowCount ?? 0;
    return total;
  });
}

/**
 * Applies one answer to a group, and optionally remembers it.
 *
 * Remembering a library also settles everything else waiting from that library,
 * since asking again about the next show in it is what the rule is meant to
 * prevent. A dub picked on purpose stays skipped, as the rule leaves it alone
 * the next time too.
 *
 * Dismissing says nothing about the language. The entries wait among the
 * skipped ones, and the next one is asked about again.
 */
export async function resolve(userId: string, input: Record<string, unknown>): Promise<number> {
  if (input.deck !== undefined) {
    if (await answerDeck(userId, input)) return 1;
    throw new InvalidInput(ANSWERED);
  }
  if (input.status === "logged") return resolveSubtitles(userId, input);
  const from = input.status === "skipped" ? "skipped" : "review";
  const { name, source, connectionId, library, remember } = await readAnswer(userId, input);
  const count = input.action === "count", dismiss = input.action === "dismiss" && from === "review";
  if (!name || (!count && !dismiss && input.action !== "skip")) throw new InvalidInput("Choose whether to count this or skip it.");
  const language = count ? normalizeLanguage(String(input.language ?? "")) : null;
  if (count && !language) throw new InvalidInput("Choose a language.");

  return transaction(async (db) => {
    const set = "UPDATE entries SET status = $3, language = COALESCE($4, language), language_reason = $5, skipped_at = CASE WHEN $3 = 'skipped' THEN now() END WHERE user_id = $1 AND status = $2";
    const values = [userId, from, count ? "logged" : "skipped", language, dismiss ? "Dismissed in Review." : count ? "Set by hand." : "Skipped in Review."];
    const updated = await db.query(`${set} AND ${group(6)}`, [...values, source, name, connectionId]);
    let total = updated.rowCount ?? 0;
    if (total === 0) throw new InvalidInput(ANSWERED);
    if (dismiss) return total;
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
        const rest = await db.query(`${set} AND library = $6 AND connection_id::text IS NOT DISTINCT FROM $7 AND dub IS NOT TRUE`, [...values, library, connectionId]);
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
        [userId, rule.language, language, `You chose ${languageName(language)} for "${rule.value}".`, rule.value, ...(rule.scope === "series" ? [] : [rule.connection_id])],
      );
    }
    return true;
  });
}

export async function forgetRule(userId: string, id: string): Promise<boolean> {
  return (await query("DELETE FROM language_rules WHERE id::text = $1 AND user_id = $2 RETURNING id", [id, userId])).length > 0;
}

/** Changes which subtitles a remembered answer assumes. Only for what plays next, since what is logged can have been set one by one. */
export async function changeSubtitleRule(userId: string, id: string, choice: unknown): Promise<boolean> {
  const language = choice === "none" ? "none" : normalizeLanguage(String(choice ?? ""));
  if (!language) throw new InvalidInput("Choose which subtitles were on.");
  return (await query("UPDATE subtitle_rules SET language = $3 WHERE id::text = $1 AND user_id = $2 RETURNING id", [id, userId, language])).length > 0;
}

export async function forgetSubtitleRule(userId: string, id: string): Promise<boolean> {
  return (await query("DELETE FROM subtitle_rules WHERE id::text = $1 AND user_id = $2 RETURNING id", [id, userId])).length > 0;
}
