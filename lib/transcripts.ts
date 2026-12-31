import { one, query } from "./db";
import { InvalidInput } from "./entries";
import { textKey, youtubeItem } from "./items";
import { normalizeLanguage } from "./languages";
import { languageBefore, videoInfo, type CaptionFiles } from "./youtube";
import { keep, known } from "./youtubeAnswers";
import { VIDEO_ID } from "./youtubeIds";

/** Timed subtitles for a video, fetched once and kept. */

export type Line = { start: number; end: number; text: string };
export type Transcript = {
  language: string; automatic: boolean; lines: Line[];
  /** The file or place it came from, when that was not the video itself. */
  origin?: string | null;
  /** Whether somebody chose that file or pasted the text, so that it can be let go again. */
  picked?: boolean;
  /** Seconds to add to every line. */
  shift?: number;
};

type Json3 = { events?: { tStartMs?: number; dDurationMs?: number; aAppend?: number; segs?: { utf8?: string }[] }[] };

export function readJson3(data: Json3): Line[] {
  const lines: Line[] = [];
  for (const event of data.events ?? []) {
    // Append events only carry the line break of a rolling caption.
    if (!event.segs || event.aAppend) continue;
    const text = event.segs.map((s) => s.utf8 ?? "").join("").split("\n").map((row) => row.trim()).filter(Boolean).join(" ");
    if (!text) continue;
    const start = (event.tStartMs ?? 0) / 1000;
    lines.push({ start, end: start + (event.dDurationMs ?? 0) / 1000, text });
  }
  // Rolling captions stay on screen past the next line. For following along,
  // each line should end where the next one begins.
  return lines.map((line, i) => ({ ...line, end: Math.min(line.end, lines[i + 1]?.start ?? line.end) }));
}

/**
 * Captions somebody wrote beat automatic ones. An automatic track counts only
 * if it is in the language that was spoken: YouTube also offers machine
 * translations of it into everything else, which would be wrong to study from.
 */
export function chooseTrack(written: CaptionFiles, automatic: CaptionFiles, language: string) {
  const pick = (tracks: CaptionFiles, accept: (key: string) => boolean) => {
    const key = Object.keys(tracks).find(accept);
    return key ? tracks[key]!.find((t) => t.ext === "json3")?.url : undefined;
  };
  // The ones without a name come first, since a name can say that they are something else, such as romaji.
  const byHand = pick(written, (k) => k !== "live_chat" && normalizeLanguage(k) === language) ?? pick(written, (k) => languageBefore(k) === language);
  if (byHand) return { url: byHand, automatic: false };
  const spoken = pick(automatic, (k) => k.endsWith("-orig") && normalizeLanguage(k.slice(0, -5)) === language);
  return spoken ? { url: spoken, automatic: true } : null;
}

/** The columns of a `Transcript`. */
export const TRANSCRIPT = "language, automatic, lines, origin, picked, shift";
export const savedTranscript = (key: string) => one<Transcript>(`SELECT ${TRANSCRIPT} FROM transcripts WHERE media_key = $1`, [key]);

/** Keeps lines that did not come with the video, in place of any it had. */
export async function saveTranscript(key: string, language: string, { lines, origin, picked = false }: { lines: Line[]; origin: string | null; picked?: boolean }): Promise<Transcript> {
  await query(
    `INSERT INTO transcripts (media_key, language, automatic, lines, origin, picked) VALUES ($1, $2, false, $3, $4, $5)
     ON CONFLICT (media_key) DO UPDATE SET automatic = false, lines = EXCLUDED.lines, origin = EXCLUDED.origin, picked = EXCLUDED.picked, shift = 0, fetched_at = now()`,
    [key, language, JSON.stringify(lines), origin?.slice(0, 200) ?? null, picked],
  );
  return { language, automatic: false, lines, origin, picked, shift: 0 };
}

/** Not longer, since YouTube takes a while to write one for a new video, and now and then leaves out those it has. */
const NONE_MS = 3600_000;

/** `waited` is false when nobody has the video open. */
export async function youtubeTranscript(videoId: string, language: string, waited = true): Promise<Transcript | null> {
  if (!VIDEO_ID.test(videoId)) throw new InvalidInput("That is not a YouTube video.");
  const key = textKey(youtubeItem(videoId), language), saved = await savedTranscript(key);
  if (saved) return saved;

  const none = `no-transcript:${videoId}:${language}`;
  if (await known(none)) return null;
  const nothing = async () => { await keep(none, true, Date.now() + NONE_MS); return null; };
  const info = await videoInfo(videoId, waited);
  const track = chooseTrack(info.subtitles ?? {}, info.automatic_captions ?? {}, language);
  if (!track) return nothing();
  const res = await fetch(track.url, { signal: AbortSignal.timeout(20_000) });
  // When it wants fewer requests it can also answer as if all were well, with nothing in the answer.
  const data = res.ok ? ((await res.json().catch(() => null)) as Json3 | null) : null;
  if (!data) throw new InvalidInput("YouTube did not send the transcript. Try again in a few minutes.");
  const lines = readJson3(data);
  if (lines.length === 0) return nothing();
  await query("INSERT INTO transcripts (media_key, language, automatic, lines) VALUES ($1, $2, $3, $4) ON CONFLICT (media_key) DO NOTHING", [key, language, track.automatic, JSON.stringify(lines)]);
  return { language, automatic: track.automatic, lines };
}
