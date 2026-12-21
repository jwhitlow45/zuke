import { InvalidInput, judge, LIMITS, parseEntry, type NewEntry } from "./entries";
import type { Rule } from "./decide";
import { languageOfScript } from "./languages";
import { SPOTIFY_SONGS } from "./sources/spotify";
import { zonedTime } from "./time";
import { youtubeIds } from "./youtube";
import { isZip, readZip } from "./zip";

/** Readers for files exported from other services. Pure functions: the route decides what to store. */

/** Services send their exports as a zip, so the whole thing can be handed over without unpacking it first. */
export function unpack(bytes: Buffer, wanted: RegExp, name: string): string[] {
  if (!isZip(bytes)) return [bytes.toString("utf8")];
  const found: string[] = [];
  try {
    for (const file of readZip(bytes)) if (wanted.test(file.name)) found.push(file.data().toString("utf8"));
  } catch {
    throw new InvalidInput("That zip file is damaged or was cut short.");
  }
  if (found.length === 0) throw new InvalidInput(`There is no ${name} in that zip file.`);
  return found;
}

export function parseCsv(input: string): Record<string, string>[] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") row.push(cell), (cell = "");
    else if (c === "\n") row.push(cell.replace(/\r$/, "")), rows.push(row), (row = []), (cell = "");
    else cell += c;
  }
  if (cell || row.length) row.push(cell.replace(/\r$/, "")), rows.push(row);
  const header = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  return rows.filter((r) => r.some((v) => v.trim())).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

/** Cells starting with these run as formulas when a spreadsheet opens the file, and titles come from strangers. */
const csvCell = (value: unknown) => {
  let s = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

const EXPECTED = "date, title, minutes, category, language, series, url, subtitles, notes";

/** Zuke's own format, which is also what the export writes. */
export function readZukeCsv(text: string, targets: string[], timezone: string): NewEntry[] {
  const rows = parseCsv(text);
  if (!rows[0] || !("title" in rows[0]) || !("minutes" in rows[0])) throw new InvalidInput(`The first line must name the columns: ${EXPECTED}. Only title and minutes are required.`);
  return rows.map((r, i) => {
    try {
      const day = /^(\d{4}-\d{2}-\d{2})$/.exec(r.date ?? "")?.[1];
      const entry = parseEntry(
        {
          title: r.title, seconds: Number(r.minutes) * 60, category: (r.category || "watching").toLowerCase(), language: r.language, series: r.series,
          url: r.url, notes: r.notes, subtitle_language: r.subtitles, units: r.units, unit_name: r.unit_name, source: "import",
          // Noon, so a date with no time cannot slide into a neighboring day.
          occurred_at: day ? zonedTime(day, 12, 0, timezone) : r.date || undefined,
        },
        targets,
      );
      return { ...entry, external_id: `csv:${entry.occurred_at.toISOString()}:${entry.title}:${entry.seconds}` };
    } catch (err) {
      throw new InvalidInput(`Line ${i + 2}: ${(err as Error).message}`);
    }
  });
}

/**
 * Netflix's "Download your personal information" file.
 *
 * It has real watch times but no audio language, so everything lands in review
 * grouped by show, where one answer settles the whole series.
 */
export function readNetflixCsv(text: string, profile: string | null, since: Date): { entries: NewEntry[]; profiles: string[] } {
  const rows = parseCsv(text);
  const first = rows[0];
  if (!first || !("start time" in first) || !("duration" in first)) {
    throw new InvalidInput("This needs ViewingActivity.csv from Netflix's full data export. The quick download on the viewing activity page has no watch times.");
  }
  const profiles = [...new Set(rows.map((r) => r["profile name"] ?? ""))].filter(Boolean);
  const entries: NewEntry[] = [];
  for (const r of rows) {
    if (profile && r["profile name"] !== profile) continue;
    // Trailers and autoplaying previews.
    if (r["supplemental video type"]) continue;
    const [h, m, s] = (r.duration ?? "").split(":").map(Number);
    const seconds = (h ?? 0) * 3600 + (m ?? 0) * 60 + (s ?? 0);
    const started = new Date(`${(r["start time"] ?? "").replace(" ", "T")}Z`);
    if (!(seconds >= 60) || Number.isNaN(started.getTime()) || started < since) continue;
    const title = (r.title ?? "Untitled").slice(0, LIMITS.title);
    const parts = title.split(/:\s(?=Season|Part|Volume|Chapter|Series|Limited|Episode|シーズン)/i);
    entries.push({
      status: "review", language: languageOfScript(title), language_reason: "Netflix does not say which audio language was played.", category: "watching",
      title, series: parts.length > 1 ? parts[0]!.slice(0, LIMITS.series) : title.slice(0, LIMITS.series), source: "netflix", occurred_at: started, seconds: Math.min(seconds, LIMITS.maxSeconds),
      external_id: `netflix:${r["profile name"] ?? ""}:${r["start time"]}:${title}`,
    });
  }
  return { entries, profiles };
}

type TakeoutItem = { title?: string; titleUrl?: string; time?: string; details?: { name?: string }[] };

/** Google Takeout's watch-history.json, which covers phones and TVs but says nothing about length or language. */
export function readTakeout(text: string, since: Date): { url: string; title: string; occurred_at: Date }[] {
  let items: TakeoutItem[];
  try {
    items = JSON.parse(text);
  } catch {
    throw new InvalidInput("That is not JSON. In Google Takeout, set the history format to JSON instead of HTML.");
  }
  if (!Array.isArray(items)) throw new InvalidInput("This needs watch-history.json from Google Takeout.");
  const out: { url: string; title: string; occurred_at: Date }[] = [];
  for (const item of items) {
    const id = item.titleUrl ? youtubeIds(item.titleUrl)?.video : null;
    const time = new Date(item.time ?? "");
    if (!id || Number.isNaN(time.getTime()) || time < since) continue;
    if (item.details?.some((d) => d.name === "From Google Ads")) continue;
    out.push({ url: `https://www.youtube.com/watch?v=${id}`, title: (item.title ?? "").replace(/^Watched /, "").slice(0, LIMITS.title), occurred_at: time });
  }
  return out;
}

/** The full history and the shorter "account data" name the same things differently. */
type SpotifyPlay = {
  ts?: string; ms_played?: number; episode_name?: string | null; episode_show_name?: string | null; spotify_episode_uri?: string | null;
  master_metadata_track_name?: string | null; master_metadata_album_artist_name?: string | null; master_metadata_album_album_name?: string | null;
  endTime?: string; msPlayed?: number; podcastName?: string; episodeName?: string; artistName?: string; trackName?: string;
};

/**
 * Spotify's exported history.
 *
 * It never says which language anything is in. Podcasts are asked about once
 * per show. Songs count only when their name is in a script that settles it,
 * and add up to one entry a day, as they do when Zuke listens along.
 */
export function readSpotify(texts: string[], { since, songs, targets, rules, timezone }: { since: Date; songs: boolean; targets: string[]; rules: Rule[]; timezone: string }): NewEntry[] {
  let plays: SpotifyPlay[];
  try {
    plays = texts.flatMap((t) => JSON.parse(t) as SpotifyPlay[]).flat();
  } catch {
    throw new InvalidInput("That is not JSON. Choose the zip file from Spotify, or the files inside it whose names start with Streaming.");
  }
  if (!plays.some((p) => p && typeof p === "object" && ((p.ts && "ms_played" in p) || (p.endTime && "msPlayed" in p)))) throw new InvalidInput("This needs the streaming history from Spotify's data export.");

  // Made once, because a long history has a hundred thousand plays.
  const calendar = new Intl.DateTimeFormat("sv", { timeZone: timezone });
  const days = new Map<string, NewEntry>();
  const add = (key: string, entry: () => NewEntry, started: Date, seconds: number) => {
    const known = days.get(key);
    if (!known) return void days.set(key, { ...entry(), occurred_at: started, seconds, external_id: `spotify-history:${key}`.slice(0, 300) });
    known.seconds += seconds;
    if (started < known.occurred_at) known.occurred_at = started;
  };
  for (const p of plays) {
    const seconds = Number(p?.ms_played ?? p?.msPlayed) / 1000;
    // Both formats give the moment it stopped, in UTC.
    const ended = new Date(p?.ts ?? `${(p?.endTime ?? "").replace(" ", "T")}Z`);
    const started = new Date(ended.getTime() - seconds * 1000);
    if (!(seconds > 0) || Number.isNaN(started.getTime()) || started < since) continue;
    const day = calendar.format(started);
    const show = p.episode_show_name ?? p.podcastName, episode = p.episode_name ?? p.episodeName;
    if (show || episode) {
      const id = p.spotify_episode_uri?.split(":")[2];
      add(`${day}:${id ?? `${show}:${episode}`}`, () => {
        const title = episode || show!;
        const item = { category: "listening" as const, title, series: show ?? null, library: null, url: id ? `https://open.spotify.com/episode/${id}` : null, tracks: [], originalLanguage: languageOfScript(title) ?? languageOfScript(show), subtitleLanguage: null, mediaRef: id ? { spotify: id } : ({} as Record<string, string>) };
        return { ...judge(item, { targets, rules }), category: item.category, title, source: "spotify", occurred_at: started, seconds: 0 };
      }, started, seconds);
    } else if (songs) {
      const language = [p.master_metadata_track_name ?? p.trackName, p.master_metadata_album_artist_name ?? p.artistName, p.master_metadata_album_album_name].map(languageOfScript).find(Boolean);
      if (!language || !targets.includes(language)) continue;
      add(`${day}:songs:${language}`, () => ({ category: "listening", title: "Songs", series: SPOTIFY_SONGS, language, language_reason: "The names of the songs are in this language.", source: "spotify", occurred_at: started, seconds: 0 }), started, seconds);
    }
  }
  return [...days.values()].filter((e) => e.seconds >= 60 && e.status !== "skipped").map((e) => ({ ...e, seconds: Math.min(e.seconds, LIMITS.maxSeconds) }));
}
