import type { User } from "./auth";
import { open } from "./connections";
import { encrypt } from "./crypto";
import { one, query } from "./db";
import { InvalidInput, languageContext } from "./entries";
import { findLyrics, findVideoLyrics, LYRICS, PASTED, readPasted, type Found } from "./lyrics";
import { explainError } from "./net";
import { SPOTIFY_MUSIC } from "./places";
import { jumpTo, playingNow, songLanguage, songOf, SpotifyTrouble, trackById, type Song, type Track } from "./sources/spotify";
import type { Connection } from "./sources/types";
import { saveTranscript, youtubeTranscript, type Transcript } from "./transcripts";
import { lookupPlaying } from "./youtube";
import { VIDEO_ID } from "./youtubeIds";

/**
 * Songs somebody follows in Zuke while Spotify plays them.
 *
 * The sound never comes through here. Zuke only asks the account what plays and
 * how far it is, and shows the words that go with it.
 */

export type { Song };

/** As Spotify writes them. */
export const SONG_ID = /^[A-Za-z0-9]{22}$/;
export const songKey = (id: string, language: string) => `spotify:${id}:${language}`;
/** What lyrics belong to. */
export type Sung = { song: string } | { video: string };
const lyricsKey = (of: Sung, language: string) => ("song" in of ? songKey(of.song, language) : `youtube:${of.video}:${language}`);

type Row = Parameters<typeof open>[0];

/** Asks Spotify through somebody's own connection. Null when they have none. */
async function throughSpotify<T extends { secret?: string }>(userId: string, work: (c: Connection) => Promise<T>): Promise<T | null> {
  // With two accounts, the one that plays something.
  const row = await one<Row>("SELECT * FROM connections WHERE user_id = $1 AND type = 'spotify' AND enabled ORDER BY COALESCE(jsonb_typeof(state->'song'), 'null') = 'null', created_at LIMIT 1", [userId]);
  if (!row) return null;
  const answer = await work(open(row));
  // Only in place of the one it came from, since a new sign-in may have been stored in the meantime.
  if (answer.secret) await query("UPDATE connections SET secret = $2 WHERE id = $1 AND secret = $3", [row.id, encrypt(answer.secret), row.secret]);
  return answer;
}

// ----------------------------------------------------------------- what plays

/** What a page that follows along needs. `trouble` says why there is no answer. */
export type Now = {
  song: Song | null; playing: boolean; position: number;
  /** Whether Zuke may go to another moment of the song. */
  jumps: boolean;
  trouble?: "no-spotify" | "sign-in" | "refused" | "busy" | "silent";
};

const NOTHING = { song: null, playing: false, position: 0, jumps: false };
/** When Spotify may be asked again, for somebody it said was asking too often. */
const quiet = new Map<string, number>();

export async function songNow(userId: string): Promise<Now> {
  if ((quiet.get(userId) ?? 0) > Date.now()) return { ...NOTHING, trouble: "busy" };
  try {
    const now = await throughSpotify(userId, playingNow);
    if (!now) return { ...NOTHING, trouble: "no-spotify" };
    if (now.track) remember(now.track);
    return { song: now.track && songOf(now.track), playing: now.playing, position: now.position, jumps: now.jumps };
  } catch (err) {
    if (err instanceof SpotifyTrouble && err.kind === "busy") quiet.set(userId, Date.now() + Math.min(err.seconds, 3600) * 1000);
    return { ...NOTHING, trouble: err instanceof SpotifyTrouble ? err.kind : "silent" };
  }
}

/** The song the worker last saw playing, for a page that is drawn at once. Older than this, it may be over. */
export async function songPlaying(userId: string): Promise<Song | null> {
  const row = await one<{ song: Song }>(
    "SELECT state->'song' AS song FROM connections WHERE user_id = $1 AND type = 'spotify' AND enabled AND jsonb_typeof(state->'song') = 'object' AND last_ok_at > now() - interval '90 seconds' ORDER BY created_at LIMIT 1", [userId],
  );
  return row?.song ?? null;
}

export async function jump(userId: string, seconds: unknown): Promise<void> {
  if (typeof seconds !== "number" || !(seconds >= 0 && seconds < 36_000)) throw new InvalidInput("That is not a moment of a song.");
  if (!(await throughSpotify(userId, (c) => jumpTo(c, seconds)))) throw new InvalidInput("Spotify is not connected.");
}

// ------------------------------------------------------------------- one song

const tracks = new Map<string, Track>();
function remember(track: Track) {
  if (!track.id) return;
  tracks.delete(track.id);
  if (tracks.size > 500) tracks.delete(tracks.keys().next().value!);
  tracks.set(track.id, track);
}

async function trackOf(userId: string, id: string): Promise<Track | null> {
  const known = tracks.get(id);
  if (known) return known;
  const track = (await throughSpotify(userId, (c) => trackById(c, id)))?.track ?? null;
  if (track) remember(track);
  return track;
}

/** A song by its id, or null when neither Spotify nor History knows it. A song that was logged once can be opened without Spotify. */
export async function songById(userId: string, id: string): Promise<Song | null> {
  if (!SONG_ID.test(id)) return null;
  // Opened from the row on the Library page, which has all of this already.
  const playing = tracks.has(id) ? null : await songPlaying(userId);
  if (playing?.id === id) return playing;
  let problem: unknown = null;
  const track = await trackOf(userId, id).catch((err: unknown) => { problem = err; return null; });
  if (track) return { ...songOf(track)!, id };
  const logged = await one<{ title: string; series: string | null }>("SELECT title, series FROM entries WHERE user_id = $1 AND media_ref->>'spotify' = $2 AND library = $3 ORDER BY occurred_at DESC LIMIT 1", [userId, id, SPOTIFY_MUSIC]);
  if (logged) return { id, title: logged.title, artist: logged.series ?? "", seconds: 0, cover: null };
  if (problem) throw problem;
  return null;
}

/** The languages its words may be in, the likeliest first. */
async function languagesOf(userId: string, id: string, track: Track | null): Promise<string[]> {
  const [{ targets, rules }, logged] = await Promise.all([
    languageContext(userId, null),
    one<{ language: string }>("SELECT language FROM entries WHERE user_id = $1 AND media_ref->>'spotify' = $2 AND status = 'logged' ORDER BY occurred_at DESC LIMIT 1", [userId, id]),
  ]);
  const likely = [logged?.language, track && songLanguage(track, rules, targets)?.language].filter((l) => l && targets.includes(l)) as string[];
  return [...new Set([...likely, ...targets])];
}

/** What somebody pasted last, or else the first of these there is. */
const saved = (keys: string[]) => one<Transcript>(
  `SELECT language, automatic, lines, origin, picked, shift FROM transcripts WHERE media_key = ANY($1)
   ORDER BY CASE WHEN origin = $2 THEN fetched_at END DESC NULLS LAST, array_position($1, media_key) LIMIT 1`, [keys, PASTED],
);

/** Looks for lyrics once. What is not to be had is not asked for again for weeks. */
async function sought(keys: string[], find: () => Promise<Found | null>, keyIn: (language: string) => string): Promise<Transcript | null> {
  const missing = await one<{ n: number }>("SELECT count(*)::int AS n FROM missing_lyrics WHERE media_key = ANY($1)", [keys]);
  if (missing!.n === keys.length) return null;
  const found = await find();
  if (found) return saveTranscript(keyIn(found.language), found.language, { lines: found.lines, origin: LYRICS });
  await query("INSERT INTO missing_lyrics (media_key) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING", [keys]);
  return null;
}

/** The words of a song. `language` is the one they are in, or the one there are none in. */
export async function songLyrics(userId: string, id: string): Promise<{ language: string; transcript: Transcript | null }> {
  if (!SONG_ID.test(id)) throw new InvalidInput("That is not a song on Spotify.");
  const track = await trackOf(userId, id).catch(() => null);
  const languages = await languagesOf(userId, id, track), keys = languages.map((l) => songKey(id, l));
  const has = await saved(keys);
  if (has) return { language: has.language, transcript: has };
  // Without its length nothing tells the song from a live version.
  if (!track?.duration_ms) throw new InvalidInput("Spotify has to be connected to look for the words of a song.");
  const transcript = await sought(keys, () => findLyrics({ title: track.name, artists: track.artists.map((a) => a.name), seconds: track.duration_ms! / 1000 }, languages), (l) => songKey(id, l));
  return { language: transcript?.language ?? languages[0]!, transcript };
}

/**
 * The transcript of a YouTube video somebody opened. Lyrics beat what YouTube
 * made of a song by itself, and nothing beats what somebody wrote for the video,
 * which nobody can paste over. `others` are the languages pasted lyrics may be in
 * as well, since the language of a video without captions is only a guess.
 */
export async function videoTranscript(videoId: string, language: string, others: string[] = []): Promise<Transcript | null> {
  const has = await saved([language, ...others].map((l) => lyricsKey({ video: videoId }, l)));
  if (has?.origin === PASTED) return has;
  let problem: unknown = null;
  const own = await youtubeTranscript(videoId, language).catch((err: unknown) => { problem = err; return null; });
  if (own && !own.automatic) return own;
  const lyrics = await videoLyrics(videoId, language).catch((err: unknown) => { console.warn(`Lyrics for ${videoId}: ${explainError(err)}`); return null; });
  if (!lyrics && problem) throw problem;
  return lyrics ?? own;
}

async function videoLyrics(videoId: string, language: string): Promise<Transcript | null> {
  const video = await lookupPlaying(videoId);
  if (!video?.music || !video.seconds) return null;
  const key = lyricsKey({ video: videoId }, language);
  return sought([key], () => findVideoLyrics(video, language), () => key);
}

// ----------------------------------------------------------- changed by hand

/** Moves lyrics in time, for everybody here, since they are off for everybody. Subtitles that came with a video stay as they are. */
export async function shiftLyrics(of: Sung, language: string, shift: number): Promise<void> {
  if (!Number.isFinite(shift) || Math.abs(shift) > 3600) throw new InvalidInput("That is too far.");
  await query("UPDATE transcripts SET shift = $2 WHERE media_key = $1 AND origin = ANY($3)", [lyricsKey(of, language), shift, [LYRICS, PASTED]]);
}

/** The languages pasted lyrics can be in, that of the page first. A video can be in one its viewer does not study, while a song is only looked for in those they do. */
function pastedIn(user: Pick<User, "languages">, of: Sung, language: string): string[] {
  if ("song" in of ? !SONG_ID.test(of.song) : !VIDEO_ID.test(of.video)) throw new InvalidInput("song" in of ? "That is not a song on Spotify." : "That is not a YouTube video.");
  const own = user.languages.map((l) => l.language);
  return [...new Set("song" in of && !own.includes(language) ? own : [language, ...own])];
}

/** Takes lyrics that somebody pasted, in place of any there were, for everybody here. */
export async function pasteLyrics(user: Pick<User, "languages">, of: Sung, language: string, text: string): Promise<Transcript> {
  const languages = pastedIn(user, of, language);
  const found = readPasted(text, languages);
  if ("video" in of && (await one("SELECT 1 FROM transcripts WHERE media_key = ANY($1) AND origin IS NULL AND NOT automatic", [languages.map((l) => lyricsKey(of, l))]))) throw new InvalidInput("This video has subtitles of its own.");
  return saveTranscript(lyricsKey(of, found.language), found.language, { lines: found.lines, origin: PASTED, picked: true });
}

/** Lets go of pasted lyrics, for what there is without them. That can fail when they are gone already, so `problem` comes with the answer. */
export async function resetLyrics(user: Pick<User, "id" | "languages">, of: Sung, language: string): Promise<{ language: string; transcript: Transcript | null; problem?: string }> {
  const languages = pastedIn(user, of, language);
  await query("DELETE FROM transcripts WHERE media_key = ANY($1) AND origin = $2", [languages.map((l) => lyricsKey(of, l)), PASTED]);
  try {
    return "song" in of ? await songLyrics(user.id, of.song) : { language, transcript: await videoTranscript(of.video, language) };
  } catch (err) {
    return { language, transcript: null, problem: explainError(err) };
  }
}
