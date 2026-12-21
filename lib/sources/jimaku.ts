import { requestBytes, requestJson } from "../net";
import type { Connection, LibraryVideo, Source } from "./types";

/** Jimaku, a collection of Japanese subtitle files that people share. */

const SITE = "https://jimaku.cc/";

type Entry = { id: number; name: string; english_name?: string | null; japanese_name?: string | null };
export type SubtitleFile = { url: string; name: string };

const get = <T>(c: Connection, path: string) => requestJson<T>(`${SITE}api/${path}`, { allowPrivate: false, headers: { Authorization: c.secret, Accept: "application/json" } });

const plain = (name: string) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** From 0 to 1: how many pairs of neighboring letters two names share. Forgives romanization and punctuation. */
export function likeness(a: string, b: string): number {
  const pairs = (name: string) => { const s = plain(name).replaceAll(" ", ""); return s.length < 2 ? [s] : Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2)); };
  const left = pairs(a), right = pairs(b), rest = [...right];
  const shared = left.filter((p) => { const at = rest.indexOf(p); if (at < 0) return false; rest.splice(at, 1); return true; }).length;
  return (2 * shared) / (left.length + right.length);
}

const SEASON = /\b(?:season|part|cour)\s*(\d+)|\b(\d+)(?:st|nd|rd|th)\s+season|第\s*(\d+)\s*期|\s([2-9])$/i;
export const seasonIn = (name: string) => Number(SEASON.exec(name.normalize("NFKC"))?.slice(1).find(Boolean) ?? 1);

/** Each season is its own entry there, while a media server keeps them under one name. */
export function chooseEntries(entries: Entry[], about: LibraryVideo["about"]): Entry[] {
  const season = about.season || 1;
  return entries
    .map((entry) => {
      const names = [entry.name, entry.english_name, entry.japanese_name].filter((n) => n != null);
      const close = Math.max(...names.flatMap((n) => about.names.map((wanted) => likeness(n.replace(SEASON, ""), wanted.replace(SEASON, "")))));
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

export async function findFiles(c: Connection, about: LibraryVideo["about"]): Promise<SubtitleFile[]> {
  const found = new Map<number, Entry>();
  for (const name of about.names.slice(0, 2)) {
    for (const anime of [true, false]) for (const e of await get<Entry[]>(c, `entries/search?${new URLSearchParams({ query: name.slice(0, 100), anime: String(anime) })}`)) found.set(e.id, e);
    if (chooseEntries([...found.values()], about).length > 0) break;
  }
  const files: SubtitleFile[] = [];
  for (const entry of chooseEntries([...found.values()], about).slice(0, 2)) {
    const listed = await get<SubtitleFile[]>(c, `entries/${entry.id}/files${about.episode === null ? "" : `?episode=${about.episode}`}`);
    files.push(...listed.filter((f) => READABLE.test(f.name)).sort((a, b) => Number(OTHER_LANGUAGE.test(a.name)) - Number(OTHER_LANGUAGE.test(b.name))));
  }
  return files.slice(0, 30).map(({ url, name }) => ({ url, name }));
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
