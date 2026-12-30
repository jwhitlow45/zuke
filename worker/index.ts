import { isDeepStrictEqual } from "node:util";
import { backUpWhenDue, WORKER } from "../lib/backup";
import { clearUploads } from "../lib/bookFiles";
import { lookAtNextDecks, workOnCards } from "../lib/cardRecordings";
import { audioOf, fetchNextClip, forgetClips } from "../lib/clips";
import { appSecret, encrypt } from "../lib/crypto";
import { forgetTranscripts, open, pollContext } from "../lib/connections";
import { pool, query, ready, transaction } from "../lib/db";
import { findNextUndecided } from "../lib/deckQuestions";
import { followRename } from "../lib/decks";
import { dictionaryOutdated, dictionaryReady, loadDictionary } from "../lib/dictionary";
import { updateNextDictionary } from "../lib/dictionaryUpdates";
import { askDue } from "../lib/dueCounts";
import { deliverSubtitles } from "../lib/sentSubtitles";
import { insertEntry, judge, mediaAlreadyLogged, takeOver, videoAlreadyLogged } from "../lib/entries";
import { alreadyHeard, observe } from "../lib/live";
import { hasDictionary } from "../lib/languages";
import { readNextLearned } from "../lib/learned";
import { NAMES, loadNames, namesOutdated } from "../lib/names";
import { explainError } from "../lib/net";
import { findNextRecording } from "../lib/recordings";
import { lookForRelease } from "../lib/releases";
import { SOURCES } from "../lib/sources";
import { str, type Connection, type PollContext } from "../lib/sources/types";
import { dropTimes, keptTimes } from "../lib/studyTime";
import { zonedTime } from "../lib/time";
import { forgetVocabularies, prepareNextVocabulary } from "../lib/vocabulary";
import { fetchNextWanted, forgetWanted, wantWatched } from "../lib/wanted";
import { deliverWords, sendWordsNow } from "../lib/words";
import { lookupVideo, videoItem, youtubeIds, YoutubeRefused } from "../lib/youtube";
import { forgetOld } from "../lib/youtubeAnswers";

/**
 * The background half of Zuke: polls every connection, works through imports,
 * and cleans up. Separate from the web server so tracking does not depend on
 * anyone having the site open, or on Next's request lifecycle.
 */

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let stopping = false;
// Restoring a backup ends the connections of this name. The worker then stops, and starts again with what was restored.
process.env.PGAPPNAME = WORKER;

/** Waits longer after each failure, so a server that is switched off is not asked every 15 seconds all night. */
const failures = new Map<string, number>();
const MAX_BACKOFF_SECONDS = 300;
const waitAfter = (failed: number) => Math.min(MAX_BACKOFF_SECONDS, 15 * 2 ** Math.min(failed, 6));

/** A pause of this length is more than an update of Zuke or a restart of the media server, and somebody may have watched something meanwhile. */
const MISSED_AFTER = "10 minutes";

type Due = Connection & { secret: never; last_polled_at: Date | null; created_at: Date };
const running = new Set<string>();

async function poll(row: Due) {
  running.add(row.id);
  // Changed on the Sources page, which may be what it takes to read the past.
  if (!row.last_polled_at) { past.trouble.delete(row.id); subtitles.trouble.delete(row.id); }
  try {
    const connection = open(row as unknown as Connection & { secret: string | null });
    const context = { ...(await pollContext(connection.user_id, connection.id)), timed: () => keptTimes(connection.id) };
    const result = await SOURCES[connection.type]!.poll(connection, context);
    if (result.renamed) {
      // Read again under the new names within seconds, since this look is not marked as done.
      for (const { from, to } of result.renamed) await followRename(connection, from, to);
      return;
    }
    if (result.playing) await observe(connection, result.playing);
    // Entries and the cursor that says they were read are saved together, so a
    // crash between the two can neither lose nor double count anything.
    const saved = await transaction(async (db) => {
      const secret = result.secret ? encrypt(result.secret) : null;
      const now = (await db.query<{ config: unknown; removed: unknown }>("SELECT config, state->'removed' AS removed FROM connections WHERE id = $1 FOR UPDATE", [connection.id])).rows[0];
      // Changed while the answer was on its way, so what it says about decks or libraries may be wrong by now. The next round is soon.
      if (now && !isDeepStrictEqual([now.config, now.removed ?? null], [connection.config, connection.state.removed ?? null])) {
        if (secret) await db.query("UPDATE connections SET secret = $2 WHERE id = $1", [connection.id, secret]);
        return false;
      }
      await takeOver(db, connection, (result.entries ?? []).map((e) => e.entry));
      for (const { entry, onDuplicate } of result.entries ?? []) await insertEntry(db, connection.user_id, entry, onDuplicate);
      for (const play of result.played ?? []) if (!(await alreadyHeard(db, connection, play))) await insertEntry(db, connection.user_id, play.entry);
      if (result.timed) await dropTimes(db, connection.id, result.timed);
      if (result.gone?.length) await db.query("DELETE FROM entries WHERE user_id = $1 AND external_id = ANY($2::text[])", [connection.user_id, result.gone]);
      await db.query(
        `UPDATE connections SET last_polled_at = now(), last_ok_at = now(), last_error = $5, secret = COALESCE($3, secret), name = COALESCE($4, name),
           state = state || COALESCE($2::jsonb, '{}') || CASE WHEN $6 AND last_ok_at < now() - $7::interval
             THEN jsonb_build_object('missed', jsonb_build_object('since', COALESCE(state->'missed'->'since', to_jsonb(last_ok_at)), 'before', now(), 'cursor', NULL)) ELSE '{}' END
         WHERE id = $1`, [
        connection.id, result.state ? JSON.stringify(result.state) : null, secret, result.name?.trim().slice(0, 80) || null, (past.trouble.get(connection.id) ?? subtitles.trouble.get(connection.id))?.message ?? null, Boolean(SOURCES[connection.type]!.history), MISSED_AFTER,
      ]);
      return true;
    });
    if (!saved) return;
    await deliverWords(connection);
    // Left as it was when that fails. The next time is soon, and what the app said about the past is saved already.
    await askDue(connection).catch(() => {});
    void past.look(row, connection, context);
    void subtitles.look(row, connection, context);
    if (failures.delete(row.id)) log(`${row.type} "${row.name}" is working again`);
  } catch (err) {
    const message = explainError(err);
    const count = (failures.get(row.id) ?? 0) + 1;
    failures.set(row.id, count);
    if (count === 1) log(`${row.type} "${row.name}" failed: ${message}`);
    await query("UPDATE connections SET last_polled_at = now(), last_error = $2 WHERE id = $1", [row.id, message.slice(0, 500)]).catch(() => {});
  } finally {
    running.delete(row.id);
  }
}

/**
 * What is done beside the polls, with failures of its own. A past that is slow
 * or broken, or subtitles that are refused, must not keep Zuke from looking at
 * what is playing now. `able` says what works again afterwards.
 */
function beside(able: string, work: (row: Due, connection: Connection, context: PollContext) => Promise<void>, explain = explainError) {
  const trouble = new Map<string, { failed: number; retryAt: number; message: string }>(), busy = new Set<string>();
  const look = async (row: Due, connection: Connection, context: PollContext) => {
    const before = trouble.get(row.id);
    if (busy.has(row.id) || (before && performance.now() < before.retryAt)) return;
    busy.add(row.id);
    try {
      await work(row, connection, context);
      if (trouble.delete(row.id)) log(`${row.type} "${row.name}" can ${able} again`);
    } catch (err) {
      const message = explain(err).slice(0, 500);
      const failed = (before?.failed ?? 0) + 1;
      trouble.set(row.id, { failed, retryAt: performance.now() + waitAfter(failed) * 1000, message });
      if (failed === 1) log(`${row.type} "${row.name}" could not ${able}: ${message}`);
      await query("UPDATE connections SET last_error = $2 WHERE id = $1", [row.id, message]).catch(() => {});
    } finally {
      busy.delete(row.id);
    }
  };
  return { trouble, look };
}

const past = beside("read the past", async (row, connection, context) => {
  await readMissed(connection, context);
  await readHistory(row, connection, context);
});
const subtitles = beside("take subtitles", (_, connection) => deliverSubtitles(connection), (err) => `Subtitles could not be added. ${explainError(err)}`);

type HistoryState = { before: string; cursor: unknown; found: number; done: boolean };

/** One page of the past after each poll, so years of it never hold up what is playing now. */
async function readHistory(row: Due, connection: Connection, context: PollContext) {
  const source = SOURCES[connection.type]!;
  const wanted = str(connection.config, "history");
  if (!source.history || !wanted) return;
  // Read again, since the last page may have been saved after this poll began.
  const saved = (await query<{ history: HistoryState | null }>("SELECT state->'history' AS history FROM connections WHERE id = $1", [connection.id]))[0]?.history;
  if (saved?.done) return;
  const state = saved ?? { before: row.created_at.toISOString(), cursor: null, found: 0, done: false };
  const since = wanted === "all" ? null : zonedTime(wanted, context.dayStartHour, 0, context.timezone);
  const page = await source.history(connection, context, { since, before: new Date(state.before), cursor: state.cursor });
  await transaction(async (db) => {
    const now = (await db.query<{ config: unknown }>("SELECT config FROM connections WHERE id = $1 FOR UPDATE", [connection.id])).rows[0];
    // Changed while the page was on its way, perhaps to another person or start date.
    if (!now || !isDeepStrictEqual(now.config, connection.config)) return;
    let found = state.found;
    for (const entry of page.entries) {
      // Years of other languages are of no use here, unlike a recent skip that may need undoing.
      if (entry.status === "skipped") continue;
      if (await mediaAlreadyLogged(db, connection.user_id, entry)) continue;
      if (await insertEntry(db, connection.user_id, entry)) found++;
    }
    const next: HistoryState = { ...state, found, cursor: page.cursor, done: page.cursor === null };
    await db.query("UPDATE connections SET state = jsonb_set(state, '{history}', $2) WHERE id = $1", [connection.id, JSON.stringify(next)]);
    if (next.done) log(`${connection.type} "${connection.name}": ${found} from before it was connected`);
  });
}

type Missed = { since: string; before: string; cursor: unknown };

/** What was watched while Zuke was off or could not reach the server, from the server's own history. A page after each poll here too. */
async function readMissed(connection: Connection, context: PollContext) {
  const missed = (await query<{ missed: Missed | null }>("SELECT state->'missed' AS missed FROM connections WHERE id = $1", [connection.id]))[0]?.missed;
  if (!missed) return;
  const page = await SOURCES[connection.type]!.history!(connection, context, { since: new Date(missed.since), before: new Date(missed.before), cursor: missed.cursor });
  await transaction(async (db) => {
    const now = (await db.query<{ config: unknown; missed: Missed | null }>("SELECT config, state->'missed' AS missed FROM connections WHERE id = $1 FOR UPDATE", [connection.id])).rows[0];
    if (!now || !isDeepStrictEqual([now.config, now.missed], [connection.config, missed])) return;
    let found = 0;
    for (const entry of page.entries) {
      // A server calls something watched shortly before its end. What still plays is counted as it plays.
      if ((await db.query("SELECT 1 FROM live_sessions WHERE connection_id = $1 AND item->'mediaRef' = $2::jsonb", [connection.id, JSON.stringify(entry.media_ref ?? null)])).rowCount) continue;
      if (await mediaAlreadyLogged(db, connection.user_id, entry)) continue;
      if (await insertEntry(db, connection.user_id, entry)) found++;
    }
    await db.query("UPDATE connections SET state = CASE WHEN $2::jsonb = 'null' THEN state - 'missed' ELSE jsonb_set(state, '{missed,cursor}', $2) END WHERE id = $1", [connection.id, JSON.stringify(page.cursor)]);
    if (found) log(`${connection.type} "${connection.name}": ${found} from while it could not be reached`);
  });
}

async function pollDue() {
  // One that ends while the rows are read could look due again in them, without what it just saved. Polled from that, WaniKani's answers would count twice.
  const busy = new Set(running);
  const rows = await query<Due>("SELECT * FROM connections WHERE enabled");
  const enabled = new Set(rows.map((r) => r.id));
  for (const source of Object.values(SOURCES)) {
    for (const id of source.open?.() ?? []) if (!enabled.has(id)) source.stop?.(id);
  }
  for (const row of rows) {
    const source = SOURCES[row.type];
    if (!source || busy.has(row.id)) continue;
    const failed = failures.get(row.id) ?? 0;
    const wait = Math.max(source.wait?.(row.state, failed) ?? source.intervalSeconds, failed ? waitAfter(failed) : 0);
    // A clock that was set back leaves the last poll in the future, so a long way ahead is as due as a long way behind.
    if (row.last_polled_at && Math.abs(Date.now() - row.last_polled_at.getTime()) < wait * 1000 - 500) continue;
    void poll(row);
  }
}

/** Finishes viewings whose server went away or whose connection was paused. */
async function finishAbandoned() {
  const rows = await query<{ id: string; user_id: string; type: string }>(
    `SELECT DISTINCT c.id, c.user_id, c.type FROM live_sessions l JOIN connections c ON c.id = l.connection_id
     WHERE l.last_seen_at < now() - interval '10 minutes'`,
  );
  for (const row of rows) if (!running.has(row.id)) await observe(row, []);
}

const MAX_IMPORT_ATTEMPTS = 3;
const IMPORT_PAUSE_MS = 5 * 60_000;
let importingFrom = 0;

/** YouTube turned Zuke away or could not be reached, which says nothing about the video that was asked for. */
const isNoAnswer = (err: unknown) => err instanceof YoutubeRefused || err instanceof TypeError || (err as Error).name === "TimeoutError";

async function importNext(): Promise<boolean> {
  if (Date.now() < importingFrom) return false;
  const [item] = await query<{ id: string; user_id: string; url: string; title: string | null; occurred_at: Date; attempts: number }>(
    "SELECT * FROM import_items WHERE error IS NULL AND retry_at <= now() ORDER BY id LIMIT 1",
  );
  if (!item) return false;
  try {
    const id = youtubeIds(item.url)?.video;
    const video = id ? await lookupVideo(id) : null;
    if (!video) throw new Error("The video is private or was removed.");
    if (!(await videoAlreadyLogged(item.user_id, video.id, item.occurred_at))) {
      const context = await pollContext(item.user_id, null);
      await transaction((db) =>
        insertEntry(db, item.user_id, {
          ...judge(videoItem(video), context), source: "youtube", occurred_at: item.occurred_at, seconds: video.seconds, estimated: true,
          external_id: `youtube-import:${video.id}:${item.occurred_at.getTime()}`,
        }),
      );
    }
    await query("DELETE FROM import_items WHERE id = $1", [item.id]);
  } catch (err) {
    if (isNoAnswer(err)) {
      // The others would fare the same, and an attempt for each would lose a long history to one bad hour. This one goes last, in case it is the reason after all.
      importingFrom = Date.now() + IMPORT_PAUSE_MS;
      await query("UPDATE import_items SET retry_at = now() + interval '1 hour' WHERE id = $1", [item.id]);
      return false;
    }
    const last = item.attempts + 1 >= MAX_IMPORT_ATTEMPTS;
    await query("UPDATE import_items SET attempts = attempts + 1, retry_at = now() + interval '5 minutes', error = $2 WHERE id = $1", [
      item.id, last ? explainError(err).slice(0, 300) : null,
    ]);
  }
  return true;
}

/** Gives the sound of a sentence from YouTube to the words that waited for it, and sends their cards. */
async function fetchClip() {
  const words = await fetchNextClip();
  for (const { id } of words) await audioOf(id);
  for (const userId of new Set(words.map((w) => w.user_id))) await sendWordsNow(userId);
}

async function cleanUp() {
  await query("DELETE FROM entries WHERE status = 'skipped' AND COALESCE(skipped_at, created_at) < now() - interval '14 days'");
  await query("DELETE FROM deleted_viewings WHERE deleted_at < now() - interval '7 days'");
  await query("DELETE FROM sessions WHERE expires_at < now()");
  await query("DELETE FROM invites WHERE expires_at < now()");
  await query("DELETE FROM login_failures WHERE failed_at < now() - interval '1 day'");
  await query("DELETE FROM import_items WHERE error IS NOT NULL AND retry_at < now() - interval '7 days'");
  // One can still be on its way as its connection is removed.
  await forgetTranscripts();
  await forgetVocabularies();
  await forgetWanted();
  // Somebody may have shared the words by now.
  await query("DELETE FROM missing_lyrics WHERE asked_at < now() - interval '30 days'");
  await forgetClips();
  await forgetOld();
  await clearUploads();
}

const dictionaryRetryAt = new Map<string, number>();

/** Fetches a dictionary for each language somebody studies, one at a time, and newer versions of those that are there. */
async function ensureDictionaries() {
  if (process.env.DICTIONARY === "off") return;
  const wanted = await query<{ language: string }>("SELECT DISTINCT language FROM user_languages");
  for (const { language } of wanted) {
    if (!hasDictionary(language) || Date.now() < (dictionaryRetryAt.get(language) ?? 0) || ((await dictionaryReady(language)) && !(await dictionaryOutdated(language)))) continue;
    // Set before trying, so a failure does not download it all again every minute.
    dictionaryRetryAt.set(language, Date.now() + 3600_000);
    await loadDictionary(language, log);
  }
  // Last, since words are looked up without them too.
  if (wanted.some((w) => w.language === "ja") && Date.now() >= (dictionaryRetryAt.get(NAMES) ?? 0) && (await namesOutdated())) {
    dictionaryRetryAt.set(NAMES, Date.now() + 3600_000);
    await loadNames(log);
  }
  await updateNextDictionary(log);
}

/** Runs a job forever, one run at a time. One job failing never stops the others. */
async function every(seconds: number, name: string, job: () => Promise<unknown>) {
  let lastError = "";
  while (!stopping) {
    try {
      await job();
      lastError = "";
    } catch (err) {
      const message = explainError(err);
      if (message !== lastError) log(`${name} failed: ${message}`);
      lastError = message;
    }
    await sleep(seconds * 1000);
  }
}

/** Leaves out a few runs after one that found nothing to do, where finding that out takes longer the more cards there are. */
function restful(job: () => Promise<boolean>): () => Promise<void> {
  let left = 0;
  return async () => {
    if (left > 0) left--;
    else if (!(await job())) left = 5;
  };
}

async function main() {
  appSecret();
  for (;;) {
    try {
      await ready();
      break;
    } catch (err) {
      log(`waiting for postgres: ${(err as Error).message}`);
      await sleep(3000);
    }
  }
  // Two workers would count every minute twice, so the second one waits here
  // until the first goes away.
  const lock = await pool().connect();
  await lock.query("SELECT pg_advisory_lock(7285002)");
  // Losing this connection loses the lock, so stop and let Docker or the desktop app start again.
  lock.on("error", () => process.exit(1));
  log("worker started");
  void every(5, "polling", pollDue);
  void every(60, "finishing viewings", finishAbandoned);
  // YouTube starts refusing clients that ask faster than this for long.
  void every(3, "importing", importNext);
  void every(2, "youtube audio", fetchClip);
  void every(3600, "clean up", cleanUp);
  void every(3600, "looking for a newer Zuke", lookForRelease);
  void every(20, "dictionary", ensureDictionaries);
  void every(600, "looking for missing transcripts", wantWatched);
  void every(15, "transcripts of watched videos", () => fetchNextWanted());
  void every(10, "words in transcripts and books", async () => { while (!stopping && (await prepareNextVocabulary())); });
  void every(60, "learned words", readNextLearned);
  void every(10, "looking for decks without a language", findNextUndecided);
  void every(5, "decks with voice recordings", lookAtNextDecks);
  void every(3, "voice recordings on cards", restful(workOnCards));
  void every(2, "looking for voice recordings", restful(findNextRecording));
  void every(60, "backup", () => backUpWhenDue());
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    stopping = true;
    // Playback in progress is already in the database, so there is nothing to flush.
    process.exit(0);
  });
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
