import { query } from "./db";
import { mediaItem, partsOf, readTextKey } from "./items";
import { Missing } from "./net";
import { SOURCES } from "./sources";
import type { Connection } from "./sources/types";
import { isTimed, writeSrt } from "./subtitles";
import type { Line } from "./transcripts";

/**
 * Subtitles that did not come with a video, but were found by Zuke or added in
 * it, can go to the media server as well, so that its own apps show them. The
 * server keeps them apart from the files of the video. Off until somebody turns
 * it on for a connection, and turned off again, they are taken back.
 */

/** `added` is what the server knows them by, or null where there was nothing to add. `mark` is the version of the lines. */
export type Sent = { added: string | null; mark: string };

const MARK = "(extract(epoch FROM fetched_at)::text || '/' || shift::text)";
/** Few at a time, since the server that gets them may be playing something. */
const ROUND = 5;

type Waiting = { media_key: string; language: string; lines: Line[]; shift: number; sent: Sent | null; mark: string; wanted: boolean };

export async function deliverSubtitles(connection: Connection): Promise<void> {
  const library = SOURCES[connection.type]?.library;
  if (!library?.addSubtitles || !library.removeSubtitles) return;
  const start = mediaItem(connection.id, "");
  // Without an origin, they are the server's own.
  const waiting = await query<Waiting>(
    `SELECT media_key, language, lines, shift, sent, ${MARK} AS mark, $2 AND origin IS NOT NULL AS wanted FROM transcripts
     WHERE starts_with(media_key, $1) AND CASE WHEN $2 AND origin IS NOT NULL THEN sent->>'mark' IS DISTINCT FROM ${MARK} ELSE sent->>'added' IS NOT NULL END
     ORDER BY fetched_at DESC LIMIT ${ROUND}`,
    [start, connection.config.subtitles === "on"],
  );
  let failure: unknown = null;
  for (const { media_key: key, language, lines, shift, sent, mark, wanted } of waiting) {
    const { id: item } = partsOf(readTextKey(key).item), before = sent?.added ?? null;
    try {
      let added: string | null = null;
      try {
        if (wanted && isTimed(lines)) added = await library.addSubtitles(connection, item, { language, srt: writeSrt(lines, shift), instead: before });
        else if (before) await library.removeSubtitles(connection, item, before);
      } catch (err) {
        // The video is gone from the server, and its subtitles with it.
        if (!(err instanceof Missing)) throw err;
      }
      const kept = await query("UPDATE transcripts SET sent = $2 WHERE media_key = $1 RETURNING media_key", [key, wanted ? JSON.stringify({ added, mark } satisfies Sent) : null]);
      // Taken back in Zuke while they were on their way.
      if (added && !kept.length) await library.removeSubtitles(connection, item, added);
    } catch (err) {
      failure ??= err;
    }
  }
  if (failure) throw failure;
}
