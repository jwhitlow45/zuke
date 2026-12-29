import { closest } from "../anilist";
import { requestBytes, requestJson } from "../net";
import { readableSubtitles, type Connection, type LibraryVideo, type Source, type SubtitleFile } from "./types";

/** SubDL, a collection of subtitle files in many languages that people share. */

const SEARCH = "https://api.subdl.com/api/v1/subtitles";
const FILES = "https://dl.subdl.com";

/** Its own codes, where they are not simply ours in capitals. */
const CODES: Record<string, string> = { zh: "ZH,ZH_BG", pt: "PT,BR_PT" };
const MISSING = new Set(["la", "yue"]);

type Part = { name: string; season?: number | null; episode?: number | null; url: string; md5?: string };
type Entry = { name: string; season?: number | null; episode?: number | null; language: string; ai_translated?: unknown; unpack_files?: Part[] | null };
type Title = { name: string; year?: number | null };
export type Answer = { status: boolean; error?: string; results?: Title[]; subtitles?: Entry[] };

async function ask(c: Connection, asked: Record<string, string>): Promise<Answer | null> {
  const answer = await requestJson<Answer>(`${SEARCH}?${new URLSearchParams({ ...asked, unpack: "1", subs_per_page: "30", api_key: c.secret })}`, { allowPrivate: false, headers: { Accept: "application/json" } });
  if (answer.status) return answer;
  if (/can't find/i.test(answer.error ?? "")) return null;
  // Never with what it said, which can repeat the key.
  throw new Error("SubDL could not answer that.");
}

/** Only what is said in another language, or signs. A handful of lines, which would pass for the whole. */
const FORCED = /[\s._-]forced(?=[\s._-]|$)/i;

const NUMBERED = [/S(\d{1,2})[\s._-]*E(\d{1,4})/gi, /()(?:\bE(?:P(?:ISODE)?)?[\s._-]*|第\s*)(\d{1,4})/gi, /()(?:(?:^|[\s_-])(?=\d{1,3}(?!\d))|\.(?=\d\d(?!\d)))(\d+)(?:v\d)?(?=$|[\s_.-])/gi];
/** The season and episode in the name of a file, for those that were put there without. The last number, since titles have some too. */
export function numbersIn(name: string): { season: number | null; episode: number | null } {
  const bare = name.normalize("NFKC").replace(/\.\w{2,4}$/, "").replace(/\[[^\]]*\]|\([^)]*\)/g, " ");
  const found = NUMBERED.map((pattern) => [...bare.matchAll(pattern)].at(-1)).find(Boolean);
  return { season: found?.[1] ? Number(found[1]) : null, episode: found ? Number(found[2]) : null };
}

/** The files for one episode or film among what was found, which may be whole seasons. */
export function chooseParts(entries: Entry[], about: LibraryVideo["about"], languages: string[]): SubtitleFile[] {
  const found = new Map<string, SubtitleFile>();
  for (const entry of entries) {
    if (entry.ai_translated || !languages.includes(entry.language.toUpperCase())) continue;
    const parts = (entry.unpack_files ?? []).filter((p) => readableSubtitles(p.name) && !FORCED.test(p.name));
    for (const part of parts) {
      const named = numbersIn(part.name);
      // Zero is how it says that it does not know.
      const season = part.season || named.season || entry.season || 1, episode = part.episode || named.episode || (parts.length === 1 ? entry.episode : null);
      if (about.episode !== null && (episode !== about.episode || season !== (about.season ?? 1))) continue;
      // The address it gives repeats the key, which is nobody's business in a browser.
      const url = new URL(part.url, FILES);
      // The same file is often there twice.
      if (!found.has(part.md5 ?? url.pathname)) found.set(part.md5 ?? url.pathname, { url: url.origin + url.pathname, name: part.name });
    }
  }
  return [...found.values()].slice(0, 30);
}

const isIt = (title: Title | undefined, { names, episode, aired }: LibraryVideo["about"]) =>
  title !== undefined && closest([title.name], names) > 0.6 && (episode !== null || !aired || !title.year || Math.abs(Number(aired.slice(0, 4)) - title.year) <= 1);

async function find(c: Connection, about: LibraryVideo["about"], language: string): Promise<SubtitleFile[]> {
  const languages = CODES[language] ?? language.toUpperCase();
  const { imdb, tmdb } = about.ids ?? {};
  const series = about.episode !== null, kind = { type: series ? "tv" : "movie", languages };
  const episode: Record<string, string>[] = series ? [{ season_number: String(about.season ?? 1), episode_number: String(about.episode) }, {}] : [{}];
  // One id at a time, because it refuses two that lead to different titles there.
  const ways: Record<string, string>[] = [
    ...(imdb ? [{ imdb_id: imdb }] : tmdb ? [{ tmdb_id: tmdb }] : []),
    // It refuses some signs in a name, and a space finds the same.
    ...about.names.slice(0, 2).map((name) => ({ film_name: name.replace(/[<>{}[\]'"`´’;\\/]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100), ...(!series && about.aired ? { year: about.aired.slice(0, 4) } : null) })),
  ];
  for (const way of ways) {
    // An episode inside a pack without numbers only shows among everything there is for a show.
    for (const which of episode) {
      const answer = await ask(c, { ...kind, ...way, ...which });
      // Names are only compared loosely there.
      if (!answer || ("film_name" in way && !isIt(answer.results?.[0], about))) break;
      const files = chooseParts(answer.subtitles ?? [], about, languages.split(","));
      if (files.length > 0) return files;
      // It knows the title, so another way to ask leads to the same.
      if (which === episode.at(-1)) return [];
    }
  }
  return [];
}

const check = (c: Connection) => ask(c, { type: "movie", imdb_id: "tt0126029", languages: "EN" });

export const subdl: Source = {
  // Only says whether the key still works. Everything else happens when a video is opened.
  intervalSeconds: 21_600,
  async test(c) {
    await check(c);
    return { message: "Connected. Subtitles are looked up when you open something that has none." };
  },
  async poll(c) {
    await check(c);
    return {};
  },
  collection: {
    has: (language) => !MISSING.has(language),
    find,
    origin: FILES,
    async download(c, url) {
      const { pathname } = new URL(url);
      if (!/^\/subtitle\/[\w-]+\/[\w-]+$/.test(pathname)) throw new Error("That file is not from SubDL.");
      const reply = await requestBytes(`${FILES}${pathname}?${new URLSearchParams({ api_key: c.secret })}`, { allowPrivate: false, maxBytes: 5 * 1024 * 1024 });
      if (reply.status === 429) throw new Error("SubDL allows no more downloads for\u00a0now.");
      if (reply.status !== 200) throw new Error(`SubDL answered with status ${reply.status}.`);
      return reply.bytes;
    },
  },
};
