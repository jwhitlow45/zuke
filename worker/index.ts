import { appSecret } from "../lib/crypto";
import { open, pollContext } from "../lib/connections";
import { pool, query, ready, transaction } from "../lib/db";
import { dictionaryReady, loadJapaneseDictionary } from "../lib/dictionary";
import { insertEntry, judge, videoAlreadyLogged } from "../lib/entries";
import { observe } from "../lib/live";
import { explainError } from "../lib/net";
import { SOURCES } from "../lib/sources";
import type { Connection } from "../lib/sources/types";
import { lookupVideo, videoItem, youtubeIds } from "../lib/youtube";

/**
 * The background half of Zuke: polls every connection, works through imports,
 * and cleans up. Separate from the web server so tracking does not depend on
 * anyone having the site open, or on Next's request lifecycle.
 */

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let stopping = false;

/** Waits longer after each failure, so a server that is switched off is not asked every 15 seconds all night. */
const failures = new Map<string, number>();
const MAX_BACKOFF_SECONDS = 300;

type Due = Connection & { secret: never; last_polled_at: Date | null };
const running = new Set<string>();

async function poll(row: Due) {
  running.add(row.id);
  try {
    const connection = open(row as unknown as Connection & { secret: string | null });
    const context = await pollContext(connection.user_id, connection.id);
    const result = await SOURCES[connection.type]!.poll(connection, context);
    if (result.playing) await observe(connection, result.playing);
    // Entries and the cursor that says they were read are saved together, so a
    // crash between the two can neither lose nor double count anything.
    await transaction(async (db) => {
      for (const { entry, onDuplicate } of result.entries ?? []) await insertEntry(db, connection.user_id, entry, onDuplicate);
      await db.query("UPDATE connections SET last_polled_at = now(), last_ok_at = now(), last_error = NULL, state = COALESCE($2, state) WHERE id = $1", [
        connection.id, result.state ? JSON.stringify(result.state) : null,
      ]);
    });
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

async function pollDue() {
  const rows = await query<Due>("SELECT * FROM connections WHERE enabled");
  const enabled = new Set(rows.map((r) => r.id));
  for (const source of Object.values(SOURCES)) {
    for (const id of source.open?.() ?? []) if (!enabled.has(id)) source.stop?.(id);
  }
  for (const row of rows) {
    const source = SOURCES[row.type];
    if (!source || running.has(row.id)) continue;
    const failed = failures.get(row.id) ?? 0;
    const wait = Math.max(source.intervalSeconds, failed ? Math.min(MAX_BACKOFF_SECONDS, 15 * 2 ** Math.min(failed, 6)) : 0);
    if (row.last_polled_at && Date.now() - row.last_polled_at.getTime() < wait * 1000 - 500) continue;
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

async function importNext(): Promise<boolean> {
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
    const last = item.attempts + 1 >= MAX_IMPORT_ATTEMPTS;
    await query("UPDATE import_items SET attempts = attempts + 1, retry_at = now() + interval '5 minutes', error = $2 WHERE id = $1", [
      item.id, last ? explainError(err).slice(0, 300) : null,
    ]);
  }
  return true;
}

async function cleanUp() {
  await query("DELETE FROM entries WHERE status = 'skipped' AND created_at < now() - interval '14 days'");
  await query("DELETE FROM sessions WHERE expires_at < now()");
  await query("DELETE FROM invites WHERE expires_at < now()");
  await query("DELETE FROM login_failures WHERE failed_at < now() - interval '1 day'");
  await query("DELETE FROM import_items WHERE error IS NOT NULL AND retry_at < now() - interval '7 days'");
}

let dictionaryRetryAt = 0;

async function ensureDictionary() {
  if (process.env.DICTIONARY === "off" || Date.now() < dictionaryRetryAt || (await dictionaryReady("ja"))) return;
  const wanted = await query("SELECT 1 FROM user_languages WHERE language = 'ja' LIMIT 1");
  if (!wanted.length) return;
  // Set before trying, so a failure does not download 12 MB again every minute.
  dictionaryRetryAt = Date.now() + 3600_000;
  await loadJapaneseDictionary(log);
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
  // Losing this connection loses the lock, so stop and let Docker start again.
  lock.on("error", () => process.exit(1));
  log("worker started");
  void every(5, "polling", pollDue);
  void every(60, "finishing viewings", finishAbandoned);
  // YouTube starts refusing clients that ask faster than this for long.
  void every(3, "importing", importNext);
  void every(3600, "clean up", cleanUp);
  void every(60, "dictionary", ensureDictionary);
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
