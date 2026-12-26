import { InvalidInput } from "./entries";
import { languageName, usesLatinScript } from "./languages";
import { request } from "./net";
import { likeness } from "./sources/jimaku";
import { isTimed, plainText } from "./subtitles";
import type { Line } from "./transcripts";

/**
 * The words of songs, from LRCLIB, where people share them with the time each
 * line begins, or pasted by somebody.
 *
 * What it has first for a song is often of no use here: a transcription in
 * Latin letters, a translation, or the words of a live version, which begin at
 * other times. So the text has to be in the language of the song, and the song
 * about as long as the one that plays.
 */

const SITE = "https://lrclib.net";
/** How lyrics name where they came from, among the sources of subtitles. */
export const LYRICS = "LRCLIB";
/** The same for lyrics that somebody pasted. */
export const PASTED = "Pasted";

export type Named = { title: string; artists: string[]; seconds: number };
export type Shared = { trackName: string; artistName: string; duration: number; plainLyrics: string | null; syncedLyrics: string | null };

/** The same recording differs by no more than this from one service to another, in seconds. Where one of the names is no proof, its length has to be. */
const NEAR = { 2: 2, 1: 1 };
/** A line that nothing follows for long is over by then, in seconds. */
const LONGEST = 12;

// ---------------------------------------------------------------------- names

const name = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const BRACKETED = /[([{【「『<〈《](.*?)[)\]}】」』>〉》]/gu;

/** Without what only says which version it is: "(feat. somebody)", "- Remastered 2015", and "[TV size]". */
export function bareTitle(title: string): string {
  const bare = title.normalize("NFKC").replace(/\s[-–\u2014~〜]\s.*$/u, "").replace(BRACKETED, " ").replace(/\s(?:feat|ft|featuring|with)\b.*$/iu, "").replace(/\s+/g, " ").trim();
  return bare || title.trim();
}
/** More than any song or artist is called, and more than any song has. Anybody can share a record. */
const LONGEST_NAME = 500, MOST_LETTERS = 50_000;

/** What stands in brackets, which can be the title in another language. */
const inBrackets = (title: string) => [...title.normalize("NFKC").matchAll(BRACKETED)].map((m) => m[1]!);

const holds = (whole: string, part: string) => part.length > 1 && ` ${whole} `.includes(` ${part} `);
const alike = (a: string, b: string) => a === b || holds(a, b) || holds(b, a) || likeness(a, b) >= 0.6;
const inLatin = (text: string) => !/[^\p{Script=Latin}\p{N}\s]/u.test(text);

/**
 * Whether two names are the same: yes, no, or null when nothing tells. One
 * place writes a name in Latin letters and another in its own, so those two
 * having nothing in common says nothing.
 */
function same(ours: string[], theirs: string[]): boolean | null {
  const pairs = ours.flatMap((a) => theirs.map((b) => [name(a), name(b)] as const)).filter(([a, b]) => a && b);
  if (pairs.some(([a, b]) => alike(a, b))) return true;
  return pairs.some(([a, b]) => inLatin(a) !== inLatin(b)) ? null : false;
}

/** How sure it is that a record is of this song: 2 when both names say so, 1 when nothing tells for one of them, and 0 when it is another. */
function sureness(song: Named, found: Shared): 0 | 1 | 2 {
  if (Math.max(found.trackName.length, found.artistName.length) > LONGEST_NAME) return 0;
  const [a, b] = [bareTitle(song.title), bareTitle(found.trackName)];
  const title = same([a], [b, ...inBrackets(found.trackName)]) || same(inBrackets(song.title), [b]) || same([a], [b]);
  const artist = same(song.artists.flatMap((n) => [n, bareTitle(n), ...inBrackets(n)]), [found.artistName]);
  return title === false || artist === false || !(title || artist) ? 0 : title && artist ? 2 : 1;
}

// ------------------------------------------------------------------- language

const SCRIPTS: Record<string, string[]> = { Kore: ["Hangul"], Jpan: ["Hiragana", "Katakana"], Hans: ["Han"], Hant: ["Han"] };
/** Words that stand in any few lines of English, and in hardly any of another language. */
const ENGLISH = new Set(["the", "and", "you", "your", "my", "of", "that", "it", "with", "what", "i'm", "i'll", "don't", "it's", "we", "for", "all", "this", "just", "when", "never", "know"]);
/** How much of a text has to be in the script of its language. A song can have a chorus in English. */
const ENOUGH = 0.1;

/** How much of a text is written the way its language is, from 0 to 1. Zero for a transcription, and for a translation into English. */
export function writtenIn(language: string, text: string): number {
  if (!usesLatinScript(language)) {
    const script = new Intl.Locale(language).maximize().script ?? "Latn";
    const own = new RegExp(`[${(SCRIPTS[script] ?? [script]).map((s) => `\\p{Script=${s}}`).join("")}]`, "gu");
    // Kana in it makes it Japanese.
    if (own.source.includes("Han}") && /\p{Script=Hiragana}/u.test(text)) return 0;
    const letters = text.match(/\p{L}/gu)?.length ?? 0;
    return letters ? (text.match(own)?.length ?? 0) / letters : 0;
  }
  const words = text.toLowerCase().replaceAll("’", "'").match(/[\p{L}']+/gu) ?? [];
  const latin = words.filter((w) => /^[\p{Script=Latin}']+$/u.test(w));
  if (latin.length < words.length * 0.8) return 0;
  const english = latin.filter((w) => ENGLISH.has(w)).length / latin.length > 0.12;
  return english === (language === "en") ? 1 : 0;
}

// ---------------------------------------------------------------------- lines

/** Who wrote and played it, which some put before the first line. */
const CREDIT = /^(?:作[詞词曲]|[編编]曲|[歌演]唱|歌手|歌[詞词]|原唱|制作人?|製作人?|監製|监制|混音|作詞・作曲|詞|曲|词|작사|작곡|편곡|노래|lyrics?|lyricist|music|composer|arranger|producer|singer|artist|title|vocals?|(?:written|composed|arranged|produced|sung|lyrics|music) by)(?:\s*[/・&,]\s*\S+)?\s*[:：]/iu;
const WORDLESS = /^\W{0,50}(?:instrumental|interlude|intro|outro|間奏|前奏|後奏|伴奏|간주)\W{0,50}$/iu;

/** What is sung in a row, or nothing for a gap, notes of music, or who wrote it. */
function sung(row: string): string {
  const text = plainText(row.replace(/\[[^[\]]*\]|<[\d:.]+>/g, "").replace(/[♪♫♬♩🎵🎶]/gu, " "));
  return /[\p{L}\p{N}]/u.test(text) && !CREDIT.test(text) && !WORDLESS.test(text) ? text : "";
}

/** The rows of an LRC file as lines. A row without words says when the one before it is over. */
export function readLrc(file: string, seconds: number): Line[] {
  const rows = file.split(/\r?\n/).flatMap((row) => {
    const text = sung(row);
    return [...row.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)].map(([, m, s]) => ({ start: Number(m) * 60 + Number(s!.replace(":", ".")), text }));
  });
  const starts = [...new Set(rows.map((r) => r.start))].sort((a, b) => a - b), next = new Map(starts.map((start, i) => [start, starts[i + 1]]));
  rows.sort((a, b) => a.start - b.start);
  return rows.flatMap(({ start, text }) => (text ? [{ start, end: Math.min(next.get(start) ?? Math.max(seconds, start + 1), start + LONGEST), text }] : []));
}

/** As `isTimed` knows them. */
const readPlain = (text: string): Line[] => text.split(/\r?\n/).flatMap((row) => { const text = sung(row); return text ? [{ start: 0, end: 0, text }] : []; });

/** Some files have each line twice, the second time in Latin letters or as a translation. */
function ownLines(lines: Line[], language: string): Line[] {
  if (usesLatinScript(language)) return lines;
  return Object.values(Object.groupBy(lines, (l) => l.start)).flatMap((at) => {
    const own = at!.length > 1 ? at!.filter((l) => writtenIn(language, l.text) >= ENOUGH) : at!;
    return own.length ? own : at!.slice(0, 1);
  }).sort((a, b) => a.start - b.start);
}

/** With times where there are any. A file that has all its lines at zero has none. */
function readLines(synced: string, plain: string, seconds: number, language: string): Line[] {
  const timed = readLrc(synced, seconds);
  return timed.length > 1 && timed.at(-1)!.start > 0 ? ownLines(timed, language) : readPlain(plain);
}

const shareIn = (language: string, lines: Line[]) => writtenIn(language, lines.map((l) => l.text).join("\n"));

// --------------------------------------------------------------------- choice

/** The lines of the record that fits a song best, or null when none does. With times where there are any. */
export function chooseLyrics(found: Shared[], song: Named, language: string): Line[] | null {
  const fitting = found.flatMap((f) => {
    const apart = Math.abs(f.duration - song.seconds), sure = sureness(song, f);
    if (!sure || !(apart <= NEAR[sure]) || Math.max(f.syncedLyrics?.length ?? 0, f.plainLyrics?.length ?? 0) > MOST_LETTERS) return [];
    const lines = readLines(f.syncedLyrics ?? "", f.plainLyrics ?? "", song.seconds, language);
    const share = shareIn(language, lines);
    return lines.length > 1 && share >= ENOUGH ? [{ lines, score: (isTimed(lines) ? 10 : 0) + sure * 2 + share - apart / 4 }] : [];
  });
  return fitting.sort((a, b) => b.score - a.score)[0]?.lines ?? null;
}

// --------------------------------------------------------------------- pasted

/** What has more is not a song, but something else that was copied. */
const MOST_LINES = 1000;
/** What no word of Japanese in Latin letters has in it. */
const NOT_ROMAJI = /[lqvx]|c(?!h)|r(?![aiueoyāīūēō])|[^aiueoāīūēōn]$/;

/** Whether this is a transcription of Japanese, which passes for any other language that is written in Latin letters. */
function inRomaji(lines: Line[]): boolean {
  const words = lines.flatMap((l) => l.text.toLowerCase().match(/[\p{L}']+/gu) ?? []);
  return words.filter((w) => !NOT_ROMAJI.test(w)).length > words.length * 0.8;
}

/** Lyrics that somebody pasted, in the first of these languages they are written in. The text itself is in none of the answers, since it can be anything that was copied. */
export function readPasted(text: string, languages: string[]): Found {
  if (text.length > MOST_LETTERS) throw new InvalidInput("That is too long for a song.");
  // Some apps end a row in their own way, and Postgres takes no half of a letter.
  const rows = text.toWellFormed().replace(/\r\n?|[\u2028\u2029]/g, "\n");
  for (const language of languages) {
    const lines = readLines(rows, rows, Infinity, language);
    if (shareIn(language, lines) < ENOUGH || (usesLatinScript(language) && languages.includes("ja") && inRomaji(lines))) continue;
    if (lines.length < 2) throw new InvalidInput("That is only one line. Copy all of the\u00a0lyrics.");
    if (lines.length > MOST_LINES) throw new InvalidInput("That is too long for a song.");
    return { language, lines };
  }
  throw new InvalidInput(`That text is not written in ${new Intl.ListFormat("en", { type: "disjunction" }).format(languages.map(languageName))}.`);
}

// --------------------------------------------------------------------- asking

const BETWEEN_MS = 300;
let last: Promise<unknown> = Promise.resolve();
let quietUntil = 0;

/** One request at a time with a pause after each, as LRCLIB asks for. Null when it has nothing. */
function ask<T>(path: string, search: Record<string, string>): Promise<T | null> {
  const answer = last.then(async () => {
    if (Date.now() < quietUntil) throw new InvalidInput("LRCLIB gets too many requests right now. Try again in a few minutes.");
    const reply = await request(`${SITE}/api/${path}?${new URLSearchParams(search)}`, { allowPrivate: false, headers: { Accept: "application/json" } });
    if (reply.status === 429 || reply.status === 503) quietUntil = Date.now() + Math.min(3600, Number(reply.headers["retry-after"]) || 60) * 1000;
    if (reply.status === 404 || reply.status === 400) return null;
    if (reply.status !== 200) throw new InvalidInput(`LRCLIB, where lyrics come from, answered with status ${reply.status}. Try again later.`);
    return JSON.parse(reply.text) as T;
  });
  last = answer.catch(() => {}).then(() => new Promise((done) => setTimeout(done, BETWEEN_MS)));
  return answer;
}

export type Found = { language: string; lines: Line[] };

/** The first of these languages that something fits in. */
const firstFit = (found: Shared[] | null, song: Named, languages: string[]): Found | null => {
  for (const language of languages) {
    const lines = chooseLyrics(found ?? [], song, language);
    if (lines) return { language, lines };
  }
  return null;
};

/** Looks for a song by its names, then more widely, until something with times fits. */
export async function findLyrics(song: Named, languages: string[]): Promise<Found | null> {
  const track_name = bareTitle(song.title), artist_name = song.artists[0] ?? "";
  const search = (by: Record<string, string>) => ask<Shared[]>("search", by);
  const tries = [
    () => search({ track_name, artist_name }),
    // A search gives 20 at most, and a short version made for television can be further down.
    () => ask<Shared>("get", { track_name, artist_name, duration: String(Math.round(song.seconds)) }).then((one) => one && [one]),
    // The artist may go by another spelling there.
    () => search({ track_name }),
    // This also finds other songs on an album of that name.
    () => search({ q: `${track_name} ${artist_name}` }).then((all) => all?.filter((f) => sureness(song, f) === 2) ?? null),
  ];
  let untimed: Found | null = null;
  for (const look of tries) {
    const found = firstFit(await look(), song, languages);
    if (found && isTimed(found.lines)) return found;
    untimed ??= found;
  }
  return untimed;
}

// --------------------------------------------------------------- music videos

/** What stands in the title of a music video beside the song and who sings it. */
const VIDEO_WORDS = /(?:official|lyrics?|music|performance|animated|full|short|hd|4k)?[\s-]*(?:music\s*video|lyrics?\s*video|video\s*clip|clip\s*officiel|v[i\u00ed]deo\s*oficial|videoclip|official\s*(?:video|audio|mv|m\/v)|\bm\/?v\b|\bpv\b|\baudio\b|remaster(?:ed)?(?:\s*\d{4})?)|\bofficial\b/giu;
const QUOTED = /[\u300c\u300e\u201c"\u2018']([^\u300d\u300f\u201d"\u2019']+)[\u300d\u300f\u201d"\u2019']/u;

/** A name that is written twice in a row, in its own script and in Latin letters, as the two it is. */
const spellings = (text: string) => text.split(/(?<=[^\p{Script=Latin}\p{N}\s])\s+(?=\p{Script=Latin})|(?<=\p{Script=Latin})\s+(?=[^\p{Script=Latin}\p{N}\p{P}\s])/u).map((part) => part.trim()).filter(Boolean);

/** The song and singer a video's title may mean, most likely first. Nothing says which half is which. */
export function songsNamed(title: string, channel: string): Pick<Named, "title" | "artists">[] {
  const by = channel.normalize("NFKC").replace(/\s*-\s*Topic$|VEVO$|\bofficial\b|\bchannel\b|公式|チャンネル/giu, " ").trim();
  const words = title.normalize("NFKC").replace(/[([{\u3010<][^)\]}\u3011>]*[)\]}\u3011>]/gu, (part) => (part.replace(VIDEO_WORDS, "").replace(/[^\p{L}\p{N}]/gu, "") ? part : " ")).replace(VIDEO_WORDS, " ").replace(/\s+/g, " ").trim();
  const quoted = QUOTED.exec(words);
  if (quoted) return [{ title: quoted[1]!, artists: [...spellings(words.slice(0, quoted.index)), ...spellings(by)] }];
  const [first, second] = words.split(/\s*[-\u2013\u2014|]\s+|\s+[/\uff0f|]\s*|\uff0f/u).map((part) => part.trim()).filter(Boolean);
  if (!first) return [];
  if (!second) return [{ title: first, artists: spellings(by) }];
  return [{ title: second, artists: [...spellings(first), ...spellings(by)] }, { title: first, artists: [...spellings(second), ...spellings(by)] }];
}

/** The words of the song in a music video. Only as sure as its title, so it looks less far than for a song. */
export async function findVideoLyrics(video: { title: string; channel: string; seconds: number }, language: string): Promise<Found | null> {
  for (const named of songsNamed(video.title, video.channel)) {
    const song = { ...named, seconds: video.seconds }, track_name = bareTitle(song.title);
    const found = firstFit((await ask<Shared[]>("search", { q: `${track_name} ${song.artists[0]}` }))?.filter((f) => sureness(song, f) === 2) ?? null, song, [language]) ?? firstFit(await ask<Shared[]>("search", { track_name }), song, [language]);
    if (found && isTimed(found.lines)) return found;
  }
  return null;
}
