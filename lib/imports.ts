import { InvalidInput, LIMITS, parseEntry, type NewEntry } from "./entries";
import { languageOfScript } from "./languages";
import { zonedTime } from "./time";
import { youtubeIds } from "./youtube";

/** Readers for files exported from other services. Pure functions: the route decides what to store. */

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
