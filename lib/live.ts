import { transaction, type Queryable } from "./db";
import { insertEntry, judge, languageContext, type NewEntry, type Observed } from "./entries";
import { localDay } from "./time";

/**
 * Turns repeated "what is playing right now?" snapshots into watched time.
 *
 * Media servers can say how long a film is, or how far in the viewer got, but
 * not how long they actually watched: skipping to the end looks the same as
 * sitting through it. So time is counted on the clock, and only between two
 * looks where playback was running. Pauses and skips add nothing.
 */

/** Anything shorter is somebody browsing. */
export const MIN_SECONDS = 60;
/** How long something may vanish before it counts as finished. Covers a brief network drop. */
const GRACE_MS = 60_000;
/** The most one gap between looks may add, so a worker that was down for an hour does not credit an hour. */
const MAX_GAP_SECONDS = 45;

export type Playing = {
  /**
   * Identifies one uninterrupted viewing. It includes the audio and subtitle
   * track, so switching from the dub to the original starts a new entry and
   * only the right part counts.
   */
  key: string;
  playing: boolean;
  item: Observed;
};

type Row = { key: string; started_at: Date; last_seen_at: Date; playing: boolean; seconds: number; item: Observed };

/** What every entry the live check makes from one key begins with. */
const liveKey = (connection: { id: string; type: string }, key: string) => `${connection.type}:${connection.id}:${key}:`;

/**
 * Whether a play read later from a player's own list was heard already: logged
 * live, deleted after it was, or inside a longer entry. After a pause, the live
 * entry may begin long before the list says the play ended. It is made about a
 * minute after the viewing is over, so one made later than that covers the play.
 */
export async function alreadyHeard(db: Queryable, connection: { id: string; user_id: string; type: string }, { key, entry }: { key: string; entry: NewEntry }): Promise<boolean> {
  const start = entry.occurred_at;
  const end = new Date(start.getTime() + entry.seconds * 1000);
  const found = await db.query(
    `SELECT 1 FROM entries WHERE user_id = $1 AND connection_id = $2 AND (
       starts_with(external_id, $3) AND occurred_at <= $5 AND (occurred_at >= $4::timestamptz - interval '30 minutes' OR created_at > $4::timestamptz + interval '90 seconds')
       OR occurred_at < $5::timestamptz - interval '30 seconds' AND occurred_at + seconds * interval '1 second' > $4::timestamptz + interval '30 seconds')
     UNION ALL
     SELECT 1 FROM deleted_viewings WHERE user_id = $1 AND starts_with(external_id, $3)
       AND to_timestamp(substring(external_id from '(\\d+)$')::bigint / 1000.0) BETWEEN $4::timestamptz - interval '30 minutes' AND $5
     LIMIT 1`,
    [connection.user_id, connection.id, liveKey(connection, key), start, end],
  );
  return found.rows.length > 0;
}

export function creditSeconds(wasPlaying: boolean, lastSeen: Date, now: Date): number {
  if (!wasPlaying) return 0;
  return Math.min(MAX_GAP_SECONDS, Math.max(0, (now.getTime() - lastSeen.getTime()) / 1000));
}

/** How much there is to judge the language by. The first look can come while a server is too busy starting the video to describe it. */
const evidence = (item: Observed) => item.tracks.length + Number(Boolean(item.originalLanguage)) + Number(Boolean(item.library));

export async function observe(
  connection: { id: string; user_id: string; type: string },
  current: Playing[],
  now = new Date(),
): Promise<void> {
  const context = await languageContext(connection.user_id, connection.id);
  await transaction(async (db) => {
    const rows = (await db.query<Row>("SELECT * FROM live_sessions WHERE connection_id = $1 FOR UPDATE", [connection.id])).rows;
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const finish = async (row: Row) => {
      await db.query("DELETE FROM live_sessions WHERE connection_id = $1 AND key = $2", [connection.id, row.key]);
      if (row.seconds < MIN_SECONDS) return;
      await insertEntry(db, connection.user_id, {
        ...judge(row.item, context),
        // Restated because judge() returns a partial type for these three.
        category: row.item.category,
        title: row.item.title,
        source: connection.type,
        occurred_at: row.started_at,
        seconds: row.seconds,
        connection_id: connection.id,
        external_id: `${liveKey(connection, row.key)}${row.started_at.getTime()}`,
      });
    };
    const { timezone, day_start_hour } = (await db.query<{ timezone: string; day_start_hour: number }>("SELECT timezone, day_start_hour FROM users WHERE id = $1", [connection.user_id])).rows[0]!;
    const day = (at: Date) => localDay(at, timezone, day_start_hour);

    // A server can list one device twice for a while, once as it was left and once as it plays now.
    const seen = new Map<string, Playing>();
    for (const p of current) seen.set(p.key, { ...p, playing: p.playing || seen.get(p.key)?.playing === true });

    let somethingCameOn = false;
    for (const p of seen.values()) {
      let row = byKey.get(p.key);
      byKey.delete(p.key);
      // Left paused overnight. An entry belongs to the day it began, so going on in the same one would hide today's time.
      if (row && p.playing && !row.playing && day(row.started_at) !== day(now)) {
        await finish(row);
        row = undefined;
      }
      if (p.playing && !row?.playing) somethingCameOn = true;
      await db.query(
        `INSERT INTO live_sessions (connection_id, key, started_at, last_seen_at, playing, seconds, item)
         VALUES ($1, $2, $3, $3, $4, 0, $5)
         ON CONFLICT (connection_id, key) DO UPDATE SET last_seen_at = $3, playing = $4, item = $5, seconds = live_sessions.seconds + $6`,
        [connection.id, p.key, now, p.playing, JSON.stringify(row && evidence(row.item) >= evidence(p.item) ? row.item : p.item), row ? creditSeconds(row.playing, row.last_seen_at, now) : 0],
      );
    }

    for (const row of byKey.values()) {
      // Another song came on in its place, so something played all the while since the last look. Counted for neither, that is a tenth of every song.
      if (somethingCameOn && row.playing) {
        row.seconds += creditSeconds(true, row.last_seen_at, now);
        await db.query("UPDATE live_sessions SET seconds = $3, playing = false WHERE connection_id = $1 AND key = $2", [connection.id, row.key, row.seconds]);
      }
      if (now.getTime() - row.last_seen_at.getTime() >= GRACE_MS) await finish(row);
    }
  });
}
