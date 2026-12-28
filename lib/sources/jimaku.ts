import { closest, findAnime, seasonIn } from "../anilist";
import { requestBytes, requestJson } from "../net";
import type { Connection, LibraryVideo, Source } from "./types";

/** Jimaku, a collection of Japanese subtitle files that people share. */

const SITE = "https://jimaku.cc/";

type Entry = { id: number; name: string; english_name?: string | null; japanese_name?: string | null; anilist_id?: number | null };
export type SubtitleFile = { url: string; name: string };

const get = <T>(c: Connection, path: string) => requestJson<T>(`${SITE}api/${path}`, { allowPrivate: false, headers: { Authorization: c.secret, Accept: "application/json" } });

/** Each season is its own entry there, while a media server keeps them under one name. */
export function chooseEntries(entries: Entry[], about: LibraryVideo["about"]): Entry[] {
  const season = about.season || 1;
  return entries
    .map((entry) => {
      const names = [entry.name, entry.english_name, entry.japanese_name].filter((n) => n != null);
      const close = closest(names, about.names);
      const right = names.some((n) => seasonIn(n) === season);
      return { entry, score: close - (right ? 0 : 0.3) };
    })
    .filter((e) => e.score > 0.45)
    .sort((a, b) => b.score - a.score)
    .map((e) => e.entry);
}

const READABLE = /\.(srt|ass|ssa|vtt)$/i;
/** Made for people who read Chinese or English, and only sitting beside the Japanese ones. */
const OTHER_LANGUAGE = /[.\s[_-](chs|cht|sc|tc|zh|eng?)(?=[.\s\]_&-])/i;

const filesOf = async (c: Connection, entry: Entry, episode: number | null) =>
  (await get<SubtitleFile[]>(c, `entries/${entry.id}/files${episode === null ? "" : `?episode=${episode}`}`)).filter((f) => READABLE.test(f.name)).sort((a, b) => Number(OTHER_LANGUAGE.test(a.name)) - Number(OTHER_LANGUAGE.test(b.name)));
const shown = (files: SubtitleFile[]) => files.slice(0, 30).map(({ url, name }) => ({ url, name }));

export async function findFiles(c: Connection, about: LibraryVideo["about"]): Promise<SubtitleFile[]> {
  // Names alone mix up seasons such as WORKING!! and WORKING!!!. Without an answer they are still better than nothing.
  const anime = await findAnime(about).catch(() => null);
  if (anime) {
    const [entry] = await get<Entry[]>(c, `entries/search?${new URLSearchParams({ anilist_id: String(anime.id) })}`);
    for (const episode of entry ? [about.episode, ...(anime.episode ? [anime.episode] : [])] : []) {
      const files = await filesOf(c, entry!, episode);
      if (files.length > 0) return shown(files);
    }
  }
  const found = new Map<number, Entry>();
  for (const name of about.names.slice(0, 2)) {
    for (const drawn of [true, false]) for (const e of await get<Entry[]>(c, `entries/search?${new URLSearchParams({ query: name.slice(0, 100), anime: String(drawn) })}`)) {
      // Another season or show, for certain.
      if (!anime || !e.anilist_id) found.set(e.id, e);
    }
    if (chooseEntries([...found.values()], about).length > 0) break;
  }
  const files: SubtitleFile[] = [];
  for (const entry of chooseEntries([...found.values()], about).slice(0, 2)) files.push(...(await filesOf(c, entry, about.episode)));
  return shown(files);
}

export async function download(url: string): Promise<Buffer> {
  // Chosen in the browser, so it could be anything.
  if (!URL.canParse(url) || new URL(url).origin !== new URL(SITE).origin) throw new Error("That file is not from Jimaku.");
  const reply = await requestBytes(url, { allowPrivate: false, maxBytes: 5 * 1024 * 1024 });
  if (reply.status !== 200) throw new Error(`Jimaku answered with status ${reply.status}.`);
  return reply.bytes;
}

export const jimaku: Source = {
  // Only says whether the key still works. Everything else happens when a video is opened.
  intervalSeconds: 21_600,
  async test(c) {
    await get(c, "entries/search?query=shirokuma");
    return { message: "Connected. Japanese subtitles are looked up when you open something that has none." };
  },
  async poll(c) {
    await get(c, "entries/search?query=shirokuma");
    return {};
  },
};
