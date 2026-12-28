import { requestJson } from "./net";
import type { LibraryVideo } from "./sources/types";

/** AniList, asked which anime an episode is from. Media servers keep all seasons under one name, often the English one, while collections of subtitles have an entry for each. */

type Day = { year: number | null; month: number | null; day: number | null };
export type Anime = {
  id: number; format: string | null; episodes: number | null; startDate: Day; endDate: Day;
  title: { romaji: string | null; english: string | null; native: string | null }; synonyms: string[];
};
export type Match = { id: number; /** Counted from the first week of this season, for files that number it on its own. */ episode: number | null };

const plain = (name: string) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** From 0 to 1: how many pairs of neighboring letters two names share. Forgives romanization and punctuation. */
export function likeness(a: string, b: string): number {
  const pairs = (name: string) => { const s = plain(name).replaceAll(" ", ""); return s.length < 2 ? [s] : Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2)); };
  const left = pairs(a), right = pairs(b), rest = [...right];
  const shared = left.filter((p) => { const at = rest.indexOf(p); if (at < 0) return false; rest.splice(at, 1); return true; }).length;
  return (2 * shared) / (left.length + right.length);
}

const SEASON = /\b(?:season|part|cour)\s*(\d+)|\b(\d+)(?:st|nd|rd|th)\s+season|第\s*(\d+)\s*期|[\s!?]([2-9])$/i;
export const seasonIn = (name: string) => Number(SEASON.exec(name.normalize("NFKC"))?.slice(1).find(Boolean) ?? 1);
/** Without what says which season it is, since a media server has that in a field of its own. */
export const seriesIn = (name: string) => name.normalize("NFKC").replace(SEASON, "");
export const closest = (names: (string | null | undefined)[], wanted: string[]) =>
  Math.max(0, ...names.filter((n) => n != null).flatMap((n) => wanted.map((w) => likeness(seriesIn(n), seriesIn(w)))));

const DAY = 86_400_000;
/** A year or month alone counts from its beginning, or to its end. */
const from = ({ year, month, day }: Day) => (year ? Date.UTC(year, (month ?? 1) - 1, day ?? 1) : null);
const until = ({ year, month, day }: Day) => (!year ? null : day && month ? Date.UTC(year, month - 1, day) : Date.UTC(month ? year : year + 1, month ?? 0, 0));
/** Late at night belongs to the day before in some lists, and a last episode can come a week late. */
const EARLY = 3 * DAY, LATE = 10 * DAY;
const CLOSE = 0.6;

/** The one whose name fits and that was running on the day the episode was shown. Without that day it cannot be told apart from its other seasons. */
export function chooseAnime(found: Anime[], about: LibraryVideo["about"]): Match | null {
  const aired = about.aired ? Date.parse(about.aired) : NaN;
  if (Number.isNaN(aired)) return null;
  const best = found
    .map((anime) => ({ anime, close: closest([anime.title.romaji, anime.title.english, anime.title.native, ...anime.synonyms], about.names), start: from(anime.startDate), end: until(anime.endDate) }))
    .filter(({ anime, close, start, end }) => close >= CLOSE && start !== null && aired >= start - EARLY && aired <= (end ?? Infinity) + LATE && (about.episode === null ? anime.format === "MOVIE" || anime.episodes === 1 : anime.format !== "MOVIE"))
    // Little extras run in the same weeks under almost the same name.
    .sort((a, b) => b.close - a.close || Number(b.anime.format === "TV") - Number(a.anime.format === "TV"))[0];
  if (!best) return null;
  const { anime, start } = best, week = Math.round((aired - start!) / (7 * DAY)) + 1;
  return { id: anime.id, episode: about.episode !== null && anime.episodes && about.episode > anime.episodes && week <= anime.episodes ? week : null };
}

const QUERY = "query($name:String){Page(perPage:50){media(search:$name,type:ANIME){id format episodes startDate{year month day} endDate{year month day} title{romaji english native} synonyms}}}";

/** Null when AniList does not know it, as with dramas and films with actors. */
export async function findAnime(about: LibraryVideo["about"]): Promise<Match | null> {
  if (!about.aired) return null;
  for (const name of about.names.slice(0, 2)) {
    const reply = await requestJson<{ data?: { Page?: { media?: Anime[] } } }>("https://graphql.anilist.co", {
      allowPrivate: false, method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, timeoutMs: 8000,
      body: JSON.stringify({ query: QUERY, variables: { name: seriesIn(name).slice(0, 100) } }),
    });
    const match = chooseAnime(reply.data?.Page?.media ?? [], about);
    if (match) return match;
  }
  return null;
}
