import { isUtf8 } from "node:buffer";
import { InvalidInput, judge, LIMITS, parseEntry, type NewEntry } from "./entries";
import type { Rule, SubtitleRule } from "./decide";
import { languageOfScript } from "./languages";
import { SPOTIFY_MUSIC, SPOTIFY_PODCASTS } from "./places";
import { SPOTIFY_SONGS } from "./sources/spotify";
import { dayStart, localDay, readDate } from "./time";
import { youtubeIds } from "./youtube";
import { isZip, readZip } from "./zip";

/** Readers for files exported from other services. Pure functions: the route decides what to store. */

/**
 * Excel still saves a CSV in the old encoding of the computer it runs on. Read as
 * UTF-8, every letter outside English would be stored as a question mark.
 */
function decode(bytes: Buffer): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  if (utf16) return new TextDecoder(utf16).decode(bytes);
  const utf8 = bytes.toString("utf8");
  if (isUtf8(bytes)) return utf8;
  let read = 0, broken = 0;
  for (let i = 0; i < utf8.length; i++) {
    const c = utf8.charCodeAt(i);
    if (c === 0xfffd) broken++;
    else if (c > 0x7f) read++;
  }
  // A stray bad byte does not make the rest of the file anything else.
  if (broken < read / 10) return utf8;
  // Kana gives Japanese away, and hardly ever comes out of text that is not.
  const japanese = new TextDecoder("shift_jis").decode(bytes);
  return /[\u3041-\u3096\u30a1-\u30fa]/.test(japanese) ? japanese : new TextDecoder("windows-1252").decode(bytes);
}

/** Far more than any export unpacks to, all its files together. Stops a small zip made to fill all memory. */
const LARGEST = 512 * 1024 * 1024;

/** Services send their exports as a zip, so the whole thing can be handed over without unpacking it first. */
export function unpack(bytes: Buffer, wanted: RegExp, name: string): string[] {
  if (!isZip(bytes)) return [decode(bytes).replaceAll("\0", "")];
  const found: string[] = [];
  let size = 0;
  try {
    for (const file of readZip(bytes)) {
      // A Mac adds a hidden twin of every file it zips.
      if (!wanted.test(file.name) || /(^|\/)(__MACOSX\/|\._)/.test(file.name)) continue;
      const data = file.data();
      size += data.length;
      if (size > LARGEST) break;
      found.push(decode(data));
    }
  } catch {
    throw new InvalidInput("That zip file is damaged or was cut short.");
  }
  if (size > LARGEST) throw new InvalidInput("That is too large.");
  if (found.length === 0) throw new InvalidInput(`There is no ${name} in that zip file.`);
  return found;
}

/** More than any export has, counting the cells that a row leaves out. Few letters are enough to name thousands of columns and begin thousands of rows. */
const MOST_CELLS = 5_000_000;

export const parseCsv = (input: string) => csvRows(input).map((r) => r.cells);

/** With the line each row begins on, because a cell can hold several lines and blank ones are dropped. */
function csvRows(input: string): { line: number; cells: Record<string, string> }[] {
  const file = input.replace(/^\uFEFF/, "");
  // Old Mac programs end lines with this alone.
  const text = file.includes("\n") ? file : file.replace(/\r/g, "\n");
  // Excel separates with a semicolon where numbers are written with a comma. The names of the columns have neither in them.
  const names = /[^\n]+/.exec(text)?.[0] ?? "", between = [",", ";", "\t"].reduce((most, c) => (names.split(c).length > names.split(most).length ? c : most));
  const rows: string[][] = [], began: number[] = [];
  let row: string[] = [], cell = "", quoted = false, line = 1, begin = 1;
  const endRow = () => {
    row.push(cell.replace(/\r$/, ""));
    // Blank ones go at once. Millions of them, which fit in a small file, would otherwise fill the memory.
    if (row.some((v) => v.trim())) rows.push(row), began.push(begin);
    if (rows.length * (rows[0]?.length ?? 0) > MOST_CELLS) throw new InvalidInput("That is too large.");
    row = [];
    cell = "";
    begin = line;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\n") line++;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === between) row.push(cell), (cell = "");
    else if (c === "\n") endRow();
    else cell += c;
  }
  endRow();
  const header = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  return rows.map((r, n) => ({ line: began[n + 1]!, cells: Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])) }));
}

/** Cells starting with these run as formulas when a spreadsheet opens the file, and titles come from strangers. */
const csvCell = (value: unknown) => {
  let s = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** Takes back the mark csvCell() adds, so a file survives going out and coming in. */
const plainCell = (value: string | undefined) => value?.replace(/^'(?=[=+\-@])/, "");
export const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

const EXPECTED = "date, title, minutes, category, language, series, url, subtitles, notes, site";

/** Zuke's own format, which is also what the export writes. */
export function readZukeCsv(text: string, targets: string[], timezone: string): NewEntry[] {
  const rows = csvRows(text);
  const header = text.split(/\r?\n|\r/, 1)[0]!.toLowerCase();
  if (!/\btitle\b/.test(header) || !/\bminutes\b/.test(header)) throw new InvalidInput(`The first line must name the columns: ${EXPECTED}. Only title and minutes are required.`);
  const seen = new Map<string, number>();
  return rows.flatMap(({ line, cells: r }) => {
    // An export lists live streams, whose length nobody knew. They hold no time to bring in, and must not hold up the rest.
    const minutes = Number(r.minutes?.replace(/^(\d+),(\d{1,2})$/, "$1.$2"));
    if (r.minutes && minutes === 0 && !Number(r.units)) return [];
    try {
      const date = r.date ? readDate(r.date, timezone) : null;
      if (r.date && !date) throw new InvalidInput(`"${r.date.slice(0, 40)}" is not a date. Write it like 2026-12-31.`);
      // Noon can still be ahead of whoever imports today's row in the morning.
      const occurred = date && !date.hasTime && dayStart(date.at, timezone, 0) <= new Date() ? new Date(Math.min(date.at.getTime(), Date.now())) : date?.at;
      // Nobody typed a name that long. It is the address of a site, which the link has as well.
      const place = plainCell(r.site), site = place && place.length > LIMITS.site ? undefined : place;
      const entry = parseEntry(
        {
          title: plainCell(r.title), seconds: minutes * 60, category: (r.category || "watching").toLowerCase(), language: r.language, series: plainCell(r.series),
          url: r.url, notes: plainCell(r.notes), subtitle_language: r.subtitles, units: r.units, unit_name: plainCell(r.unit_name), site, source: "import", occurred_at: occurred,
        },
        targets,
      );
      // The same file twice is one import, but the same row twice in one file is two sessions.
      const row = `csv:${date ? date.at.toISOString() : "undated"}:${entry.title}:${entry.seconds}`.slice(0, 290);
      const times = seen.get(row) ?? 0;
      seen.set(row, times + 1);
      return { ...entry, external_id: times ? `${row}:${times + 1}` : row };
    } catch (err) {
      throw new InvalidInput(`Line ${line}: ${(err as Error).message}`);
    }
  });
}

/**
 * Netflix's "Download your personal information" file.
 *
 * It has real watch times but no audio language, so everything lands in review
 * grouped by show, where one answer settles the whole series.
 */
export function readNetflixCsv(text: string, profile: string | null, since: Date, targets: string[], rules: Rule[], subtitles: SubtitleRule[] = []): { entries: NewEntry[]; profiles: string[] } {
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
    const series = (parts.length > 1 ? parts[0]! : title).slice(0, LIMITS.series);
    const verdict = judge({ category: "watching", title, series, library: null, url: null, tracks: [], originalLanguage: languageOfScript(title), subtitleLanguage: null, mediaRef: {} }, { targets, rules, subtitles });
    if (verdict.status === "skipped") continue;
    entries.push({
      ...verdict, language_reason: verdict.status === "review" ? "Netflix does not say which audio language was played." : verdict.language_reason, category: "watching",
      title, series, source: "netflix", occurred_at: started, seconds: Math.min(seconds, LIMITS.maxSeconds),
      external_id: `netflix:${r["profile name"] ?? ""}:${r["start time"]}:${title}`,
    });
  }
  return { entries, profiles };
}

/** More than any history has. Even an empty one takes twenty times the memory of its letters, so a small zip could otherwise fill all of it. */
const MOST_OBJECTS = 5_000_000;

/** The files of one export. `otherwise` is said about what is not JSON. */
function readJson(texts: string[], otherwise: string): unknown[] {
  let objects = 0;
  for (const text of texts) for (let i = 0; i < text.length; i++) if (text[i] === "{" || text[i] === "[") objects++;
  if (objects > MOST_OBJECTS) throw new InvalidInput("That is too large.");
  try {
    return texts.map((text) => JSON.parse(text) as unknown);
  } catch {
    throw new InvalidInput(otherwise);
  }
}

type TakeoutItem = { title?: unknown; titleUrl?: unknown; time?: unknown; details?: unknown };

/** Google Takeout's watch-history.json, which covers phones and TVs but says nothing about length or language. */
export function readTakeout(text: string, since: Date): { url: string; title: string; occurred_at: Date }[] {
  const [items] = readJson([text], "That is not JSON. In Google Takeout, set the history format to JSON instead of HTML.") as [(TakeoutItem | null)[]];
  if (!Array.isArray(items) || (items.length > 0 && !items.some((i) => i?.time && (i.titleUrl || i.title)))) throw new InvalidInput("This needs watch-history.json from Google Takeout.");
  const out: { url: string; title: string; occurred_at: Date }[] = [];
  for (const item of items) {
    const id = typeof item?.titleUrl === "string" ? youtubeIds(item.titleUrl)?.video : null;
    const time = new Date(String(item?.time ?? ""));
    if (!item || !id || Number.isNaN(time.getTime()) || time < since) continue;
    if (JSON.stringify(item.details ?? "").includes("From Google Ads")) continue;
    out.push({ url: `https://www.youtube.com/watch?v=${id}`, title: String(item.title ?? "").replace(/^Watched /, "").slice(0, LIMITS.title), occurred_at: time });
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
export function readSpotify(texts: string[], { since, songs, targets, rules, timezone, dayStartHour }: { since: Date; songs: boolean; targets: string[]; rules: Rule[]; timezone: string; dayStartHour: number }): NewEntry[] {
  const plays = readJson(texts, "That is not JSON. Choose the zip file from Spotify, or the files inside it whose names start with Streaming.").flat(2) as SpotifyPlay[];
  if (!plays.some((p) => p && typeof p === "object" && ((p.ts && "ms_played" in p) || (p.endTime && "msPlayed" in p)))) throw new InvalidInput("This needs the streaming history from Spotify's data export.");

  const days = new Map<string, NewEntry>();
  const add = (key: string, entry: () => NewEntry, started: Date, seconds: number) => {
    const known = days.get(key);
    if (!known) return void days.set(key, { ...entry(), occurred_at: started, seconds, external_id: `spotify-history:${key}`.slice(0, 300) });
    known.seconds += seconds;
    if (started < known.occurred_at) known.occurred_at = started;
  };
  for (const play of plays) {
    const p = Object.fromEntries(Object.entries(play ?? {}).filter(([key, v]) => typeof v === (/^ms_?played$/i.test(key) ? "number" : "string"))) as SpotifyPlay;
    const seconds = Number(p.ms_played ?? p.msPlayed) / 1000;
    // Both formats give the moment it stopped, in UTC.
    const ended = new Date(p.ts ?? `${(p.endTime ?? "").replace(" ", "T")}Z`);
    const started = new Date(ended.getTime() - seconds * 1000);
    if (!(seconds > 0) || Number.isNaN(started.getTime()) || started < since) continue;
    // The person's own day. By the calendar, a song after midnight would take the whole next day's songs into the day before.
    const day = localDay(started, timezone, dayStartHour);
    const show = p.episode_show_name ?? p.podcastName, episode = p.episode_name ?? p.episodeName;
    if (show || episode) {
      const id = p.spotify_episode_uri?.split(":")[2];
      add(`${day}:${id ?? `${show}:${episode}`}`, () => {
        const title = episode || show!;
        const item = { category: "listening" as const, title, series: show ?? null, library: SPOTIFY_PODCASTS, url: id ? `https://open.spotify.com/episode/${id}` : null, tracks: [], originalLanguage: languageOfScript(title) ?? languageOfScript(show), subtitleLanguage: null, mediaRef: id ? { spotify: id } : ({} as Record<string, string>) };
        return { ...judge(item, { targets, rules }), category: item.category, title, source: "spotify", occurred_at: started, seconds: 0 };
      }, started, seconds);
    } else if (songs) {
      const language = [p.master_metadata_track_name ?? p.trackName, p.master_metadata_album_artist_name ?? p.artistName, p.master_metadata_album_album_name].map(languageOfScript).find(Boolean);
      if (!language || !targets.includes(language)) continue;
      add(`${day}:songs:${language}`, () => ({ category: "listening", title: "Songs", series: SPOTIFY_SONGS, library: SPOTIFY_MUSIC, language, language_reason: "The names of the songs are in this language.", source: "spotify", occurred_at: started, seconds: 0 }), started, seconds);
    }
  }
  return [...days.values()].filter((e) => e.seconds >= 60 && e.status !== "skipped").map((e) => ({ ...e, seconds: Math.min(e.seconds, LIMITS.maxSeconds) }));
}
