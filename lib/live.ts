import { transaction } from "./db";
import { insertEntry, judge, languageContext, type Observed } from "./entries";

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

export function creditSeconds(wasPlaying: boolean, lastSeen: Date, now: Date): number {
  if (!wasPlaying) return 0;
  return Math.min(MAX_GAP_SECONDS, Math.max(0, (now.getTime() - lastSeen.getTime()) / 1000));
}

export async function observe(
  connection: { id: string; user_id: string; type: string },
  current: Playing[],
  now = new Date(),
): Promise<void> {
  const context = await languageContext(connection.user_id, connection.id);
  await transaction(async (db) => {
    const rows = (await db.query<Row>("SELECT * FROM live_sessions WHERE connection_id = $1 FOR UPDATE", [connection.id])).rows;
    const byKey = new Map(rows.map((r) => [r.key, r]));

    for (const p of current) {
      const row = byKey.get(p.key);
      byKey.delete(p.key);
      await db.query(
        `INSERT INTO live_sessions (connection_id, key, started_at, last_seen_at, playing, seconds, item)
         VALUES ($1, $2, $3, $3, $4, 0, $5)
         ON CONFLICT (connection_id, key) DO UPDATE SET last_seen_at = $3, playing = $4, seconds = live_sessions.seconds + $6`,
        [connection.id, p.key, now, p.playing, JSON.stringify(p.item), row ? creditSeconds(row.playing, row.last_seen_at, now) : 0],
      );
    }

    for (const row of byKey.values()) {
      if (now.getTime() - row.last_seen_at.getTime() < GRACE_MS) continue;
      await db.query("DELETE FROM live_sessions WHERE connection_id = $1 AND key = $2", [connection.id, row.key]);
      if (row.seconds < MIN_SECONDS) continue;
      await insertEntry(db, connection.user_id, {
        ...judge(row.item, context),
        // Restated because judge() returns a partial type for these three.
        category: row.item.category,
        title: row.item.title,
        source: connection.type,
        occurred_at: row.started_at,
        seconds: row.seconds,
        connection_id: connection.id,
        external_id: `${connection.type}:${connection.id}:${row.key}:${row.started_at.getTime()}`,
      });
    }
  });
}
