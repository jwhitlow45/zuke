import type { User } from "./auth";
import { aboutTheVideo } from "./clips";
import { one, query } from "./db";
import { InvalidInput } from "./entries";
import { LIBRARY_TYPES, mediaTranscript, transcriptKey } from "./media";
import { explainError } from "./net";
import { youtubeTranscript } from "./transcripts";
import { shares } from "./vocabulary";
import { VIDEO_ID } from "./youtubeIds";

/**
 * Transcripts of videos nobody has open. Without them a word could only be
 * found in what was played in Zuke itself, and not in what ran on a TV.
 */

/**
 * Everything somebody watched or listened to that can have a transcript, as `media_key`, `user_id`, `language`,
 * `title`, `series`, and `occurred_at`, once for each time. Only in languages they still study.
 */
export const WATCHED = `
  SELECT * FROM (
    SELECT CASE WHEN e.media_ref ? 'youtube' THEN 'youtube:' || (e.media_ref->>'youtube') || ':' || e.language
                WHEN e.media_ref ? 'spotify' THEN 'spotify:' || (e.media_ref->>'spotify') || ':' || e.language
                ELSE 'media:' || c.id || ':' || (e.media_ref->>c.type) || ':' || e.language END AS media_key,
           e.user_id, e.language, e.title, e.series, e.occurred_at
    FROM entries e LEFT JOIN connections c ON c.id = e.connection_id AND c.enabled AND c.type IN (${LIBRARY_TYPES.map((t) => `'${t}'`).join(", ")})
    WHERE e.status = 'logged' AND EXISTS (SELECT 1 FROM user_languages l WHERE l.user_id = e.user_id AND l.language = e.language)
  ) each_time WHERE media_key IS NOT NULL`;

/** Puts the transcripts that are missing in line. Songs are left out: which ones somebody hears is told to LRCLIB only when they open one. */
export const wantWatched = () => query(
  `INSERT INTO wanted_transcripts (media_key, user_id, wanted_at)
   SELECT DISTINCT ON (media_key) media_key, user_id, occurred_at FROM (${WATCHED}) w
   WHERE NOT starts_with(media_key, 'spotify:') AND NOT EXISTS (SELECT 1 FROM transcripts t WHERE t.media_key = w.media_key) ORDER BY media_key, occurred_at DESC
   ON CONFLICT DO NOTHING`,
);

/** Videos somebody is likely to watch next, which go first. */
export const wantSoon = (userId: string, keys: string[]) => query(
  `INSERT INTO wanted_transcripts (media_key, user_id) SELECT k, $1 FROM unnest($2::text[]) k WHERE NOT EXISTS (SELECT 1 FROM transcripts t WHERE t.media_key = k)
   ON CONFLICT DO NOTHING`, [userId, keys],
);

/**
 * Nobody is waiting for these, while a video somebody opens needs YouTube to
 * answer. So it is asked far less often than it would put up with, and left
 * alone for hours once it turns Zuke away.
 */
const YOUTUBE_GAP_MS = 4 * 60_000, HOUR_MS = 3600_000;
const pace = { next: 0, refusals: 0 };

type Wanted = { media_key: string; user_id: string; tries: number };

/** A key as `transcriptKey`, `youtubeTranscript`, and `songKey` write it. */
export function readKey(key: string) {
  const [kind, ...rest] = key.split(":"), language = rest.pop()!;
  if (kind === "spotify") return { song: rest[0]!, language };
  return kind === "youtube" ? { youtube: rest.join(":"), language } : { connection: rest[0]!, item: rest.slice(1).join(":"), language };
}

const later = (key: string, after: string) => query("UPDATE wanted_transcripts SET tries = tries + 1, retry_at = now() + $2::interval WHERE media_key = $1", [key, after]);
const done = (key: string) => query("DELETE FROM wanted_transcripts WHERE media_key = $1", [key]);

/** For the worker: gets the next one in line, those of media servers first. */
export async function fetchNextWanted(now = Date.now()): Promise<boolean> {
  const next = await one<Wanted>(
    `SELECT media_key, user_id, tries FROM wanted_transcripts WHERE retry_at <= now() AND ($1 OR NOT starts_with(media_key, 'youtube:'))
     ORDER BY starts_with(media_key, 'youtube:'), tries, wanted_at DESC LIMIT 1`, [now >= pace.next],
  );
  if (!next) return false;
  const video = readKey(next.media_key), fromYoutube = "youtube" in video;
  // Not asked about: the answer would look as if YouTube turned Zuke away.
  if ("youtube" in video && !VIDEO_ID.test(video.youtube!)) { await done(next.media_key); return true; }
  if (fromYoutube) pace.next = now + YOUTUBE_GAP_MS;
  if ("song" in video) { await done(next.media_key); return true; }
  try {
    const found = "youtube" in video ? await youtubeTranscript(video.youtube!, video.language, false) : await mediaTranscript({ id: next.user_id }, video.connection!, video.item!, video.language);
    if (fromYoutube) pace.refusals = 0;
    // Somebody can still write subtitles for it, and YouTube takes a while to make its own.
    await (found ? done(next.media_key) : later(next.media_key, next.tries ? "30 days" : "3 days"));
  } catch (err) {
    const message = explainError(err);
    if (fromYoutube && !aboutTheVideo(message)) {
      pace.next = now + Math.min(12, 2 ** pace.refusals++) * HOUR_MS;
      console.warn(`YouTube did not send a transcript: ${message}`);
      // This one goes to the end, in case it is the reason after all.
      await later(next.media_key, "1 day");
    } else if (err instanceof InvalidInput && !fromYoutube) await done(next.media_key);
    else await later(next.media_key, fromYoutube || next.tries > 4 ? "30 days" : "1 hour");
  }
  return true;
}

/** Nothing ties these to a person or a connection, or restoring a backup could not empty those tables. */
export const forgetWanted = () => query(
  `DELETE FROM wanted_transcripts w WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = w.user_id) OR EXISTS (SELECT 1 FROM transcripts t WHERE t.media_key = w.media_key)
   OR (starts_with(media_key, 'media:') AND NOT EXISTS (SELECT 1 FROM connections c WHERE c.id::text = split_part(w.media_key, ':', 2)))`,
);

/** A video as pages name it: `youtube:<id>`, or `media:<connection>:<item>`. */
export const keyOf = (video: string, language: string) => {
  const [, connection, ...item] = /^media:/.test(video) ? video.split(":") : [];
  return connection ? transcriptKey(connection, item.join(":"), language) : `${video}:${language}`;
};

const AT_ONCE = 300, SOON = 24;

const BOOK = /^book:([0-9a-f-]{36})(?::(\d{1,4}))?$/;

/** For the pictures of videos and books on a page: how much of each somebody knows. `soon` are the ones to have ready next. Only Japanese has lists of words. */
export async function sharesOf(user: Pick<User, "id" | "languages">, videos: unknown, soon: unknown): Promise<Record<string, number>> {
  if (!user.languages.some((l) => l.language === "ja") || !Array.isArray(videos)) return {};
  const own = new Set((await query<{ id: string }>("SELECT id FROM connections WHERE user_id = $1", [user.id])).map((c) => c.id));
  // What is on somebody else's server is nobody's business here.
  const theirs = (list: unknown[]) => list.map(String).filter((v) => /^youtube:[A-Za-z0-9_-]{11}$/.test(v) || (/^media:[^:]+:[^:]{1,100}$/.test(v) && own.has(v.split(":")[1]!)));
  const keys = new Map(theirs(videos.slice(0, AT_ONCE)).map((v) => [keyOf(v, "ja"), v]));
  if (Array.isArray(soon) && soon.length) await wantSoon(user.id, theirs(soon.slice(0, SOON)).map((v) => keyOf(v, "ja")));
  // A whole book, or one chapter of it.
  const books = videos.slice(0, AT_ONCE).map(String).filter((v) => BOOK.test(v));
  const chapters = books.length === 0 ? [] : await query<{ media_key: string; name: string }>(
    `SELECT c.media_key, n.name FROM unnest($2::text[], $3::text[], $4::int[]) n(name, book, chapter) JOIN books b ON b.id::text = n.book AND b.user_id = $1
     JOIN book_chapters c ON c.book_id = b.id AND c.number = COALESCE(n.chapter, c.number)`, [user.id, books, books.map((b) => BOOK.exec(b)![1]), books.map((b) => BOOK.exec(b)![2] ?? null)],
  );
  const found = await shares(user.id, [...keys.keys(), ...chapters.map((c) => c.media_key)], [...keys.values(), ...chapters.map((c) => c.name)]);
  return Object.fromEntries(found);
}
