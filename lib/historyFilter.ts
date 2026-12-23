import { CATEGORIES, CATEGORY_LABELS, type Category } from "./categories";
import { dayLabel } from "./format";
import { languageName } from "./languages";
import { WAYS, type Way } from "./places";

/**
 * What History is narrowed to. It lives in the address, so a link from the
 * dashboard opens History already narrowed, and Back returns to all of it.
 *
 * No server code, so the browser can import it.
 */
export type HistoryFilter = {
  /** Words in the title or series. */
  q?: string;
  /** Days by the clock of the person, both included. */
  from?: string;
  to?: string;
  kind?: Category;
  /** A place as the dashboard names it. */
  place?: string;
  /** One way of using the place, such as YouTube on a TV. Means nothing without a place. */
  way?: Way;
  /** Watching only: a language code, "none", or "unknown" for what never said. */
  subs?: string;
  language?: string;
  counted?: "yes" | "no";
  /** A series, or a title without one, as the dashboard lists them. */
  title?: string;
};

/** The parts of a filter that are shown and removed as one. The search has a box of its own. */
export type FilterPart = "days" | "kind" | "place" | "subs" | "language" | "counted" | "title";

/** Postgres has no year 0. */
export const isDay = (value: string | undefined): value is string =>
  !!value && value >= "0001" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
const isCode = (value: string | undefined): value is string => !!value && value.length <= 20 && /^[a-z]{2,3}(-[a-z0-9]{1,8})*$/i.test(value);
const text = (value: string | undefined, most: number) => value?.trim().slice(0, most) || undefined;
const one = <T extends string>(value: string | undefined, allowed: readonly T[]) => (allowed as readonly string[]).includes(value ?? "") ? (value as T) : undefined;

/** Anything in the address that makes no sense is left out rather than refused, so an old or mistyped link still opens. */
export function readFilter(params: Record<string, string | undefined>): HistoryFilter {
  const day = isDay(params.day) ? params.day : undefined;
  let from = day ?? (isDay(params.from) ? params.from : undefined);
  let to = day ?? (isDay(params.to) ? params.to : undefined);
  if (from && to && from > to) [from, to] = [to, from];
  const place = text(params.place, 200);
  const subs = params.subs === "none" || params.subs === "unknown" || isCode(params.subs) ? params.subs : undefined;
  const filter: HistoryFilter = {
    q: text(params.q, 100), from, to, kind: one(params.kind, CATEGORIES), place, way: place ? one(params.way, Object.keys(WAYS) as Way[]) : undefined,
    subs, language: isCode(params.language) ? params.language : undefined, counted: one(params.counted, ["yes", "no"] as const), title: text(params.title, 300),
  };
  return Object.fromEntries(Object.entries(filter).filter(([, value]) => value !== undefined));
}

/** The address of History narrowed this way. One day is written as one day. */
export function historyHref(filter: HistoryFilter, page = 1): string {
  const params = new URLSearchParams();
  if (filter.q) params.set("q", filter.q);
  if (filter.from && filter.from === filter.to) params.set("day", filter.from);
  else {
    if (filter.from) params.set("from", filter.from);
    if (filter.to) params.set("to", filter.to);
  }
  for (const key of ["kind", "place", "way", "subs", "language", "counted", "title"] as const) {
    const value = filter[key];
    if (value && (key !== "way" || filter.place)) params.set(key, value);
  }
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/history?${query}` : "/history";
}

export function without(filter: HistoryFilter, part: FilterPart): HistoryFilter {
  const keys: Record<FilterPart, (keyof HistoryFilter)[]> = { days: ["from", "to"], kind: ["kind"], place: ["place", "way"], subs: ["subs"], language: ["language"], counted: ["counted"], title: ["title"] };
  return Object.fromEntries(Object.entries(filter).filter(([key]) => !keys[part].includes(key as keyof HistoryFilter)));
}

/** Only the search is left. */
export const searchOnly = (filter: HistoryFilter): HistoryFilter => (filter.q ? { q: filter.q } : {});

export const subtitlesName = (subs: string) => (subs === "none" ? "No subtitles" : subs === "unknown" ? "Subtitles not known" : `${languageName(subs)} subtitles`);
export const wayName = (place: string, way: Way) => `${place}\u00a0(${WAYS[way].label.replace(" ", "\u00a0")})`;

/** Without a year, unless the days fall in different ones. */
function daysName(from: string | undefined, to: string | undefined): string {
  const year = from && to && from.slice(0, 4) !== to.slice(0, 4) ? { year: "numeric" as const } : {};
  const day = (d: string) => dayLabel(d, { month: "short", day: "numeric", ...year });
  if (from && from === to) return dayLabel(from, { weekday: "short", month: "short", day: "numeric" });
  if (from && to) return `${day(from)} to ${day(to)}`;
  return from ? `Since ${day(from)}` : `Until ${day(to!)}`;
}

/** What the filter narrows to, in words, one part at a time. */
export function filterParts(filter: HistoryFilter): { part: FilterPart; label: string }[] {
  const parts: { part: FilterPart; label: string }[] = [];
  if (filter.from || filter.to) parts.push({ part: "days", label: daysName(filter.from, filter.to) });
  if (filter.kind) parts.push({ part: "kind", label: CATEGORY_LABELS[filter.kind] });
  if (filter.place) parts.push({ part: "place", label: filter.way ? wayName(filter.place, filter.way) : filter.place });
  if (filter.subs) parts.push({ part: "subs", label: subtitlesName(filter.subs) });
  if (filter.language) parts.push({ part: "language", label: languageName(filter.language) });
  if (filter.counted) parts.push({ part: "counted", label: filter.counted === "yes" ? "Counted" : "Not counted" });
  if (filter.title) parts.push({ part: "title", label: filter.title });
  return parts;
}

/** No subtitles first, then the languages being learned, the rest by name, and what never said last. */
export function subtitleOrder(values: string[], learning: string[]): string[] {
  const rank = (v: string) => (v === "none" ? 0 : v === "unknown" ? 3 : learning.includes(v) ? 1 : 2);
  return [...values].sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? learning.indexOf(a) - learning.indexOf(b) : languageName(a).localeCompare(languageName(b))));
}
