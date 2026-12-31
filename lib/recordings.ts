import { gunzipSync } from "node:zlib";
import { inKana, oneSound, plainReading, readingsOf, SIMPLIFIED, usualEntries, waysToRead, wordsLike, type OtherWord, type Say } from "./cardWords";
import { aboutSpeaker, commonsSearch, fitting, isNative, MOST_FILES, onCommons, readCommons, type CommonsFile, type CommonsReply, type SpeakerReply } from "./commons";
import { query } from "./db";
import { evenOut, Unusable } from "./evenOut";
import { toHiragana } from "./japanese";
import { entriesById, entriesOf, type JapaneseEntry } from "./jmdict";
import { requestBytes } from "./net";
import { chooseOjad, inflects, isInflected, OJAD, ojadPage, ojadSound, readOjad } from "./ojad";
import { lookupKey } from "./spelling";

/**
 * Finds recordings of people saying single words, for flashcards. Each word is
 * looked for once for everybody on this server, slowly, since both places are
 * run for the good of all. What is not found is looked for again much later.
 */

/** One thing to say, as a key that everything about it is kept under. */
export const sayKey = (language: string, { word, reading, form, entry }: Say) => JSON.stringify([language, word, reading, form, entry]);
export type Wanted = Say & { key: string; language: string };
export function readKey(key: string): Wanted {
  const [language, word, reading, form, entry] = JSON.parse(key) as [string, string, string, Say["form"], number];
  return { key, language, word, reading, form, entry };
}

const AGAIN_DAYS = 30;
/** A word nobody has looked for, or not for a long time. For a query that has the row of `recordings` as r. */
export const UNASKED = `(r.say IS NULL OR (r.audio IS NULL AND r.asked_at < now() - interval '${AGAIN_DAYS} days'))`;

// --------------------------------------------------------- asking politely

const MINUTE = 60_000, FIRST_PAUSE = 15 * MINUTE, LONGEST_PAUSE = 6 * 60 * MINUTE;
type Host = { gap: number; slowGap: number; next: number; refusals: number; pausedUntil: number };
/** `slowGap` follows an answer that took more than a second, which was a lot of work for them. */
const host = (gap: number, slowGap: number): Host => ({ gap, slowGap, next: 0, refusals: 0, pausedUntil: 0 });
/** One question after the other, with a pause between them, and a much longer one after a refusal. In milliseconds. */
export const HOSTS = { ojad: host(2000, 2000), commons: host(2000, 7000) };
const LARGEST = 4 * 1024 * 1024;

/** Wikimedia wants to know where a program that asks for its files comes from, and can turn others away. */
const PAGE = "https://github.com/jwhitlow45/zuke";

/** Null for something that is not there. */
async function ask(from: Host, address: string): Promise<Buffer | null> {
  await new Promise((r) => setTimeout(r, Math.max(0, from.next - Date.now())));
  const start = Date.now();
  try {
    const reply = await requestBytes(address, {
      allowPrivate: false, headers: { "User-Agent": `Zuke/1 (${from === HOSTS.commons ? `${PAGE}; ` : ""}self-hosted language tracker)`, "Accept-Encoding": "gzip" }, timeoutMs: 30_000, maxBytes: LARGEST,
    });
    if (reply.status === 404) return null;
    if (reply.status !== 200) {
      from.pausedUntil = Date.now() + Math.min(LONGEST_PAUSE, (Number(reply.headers["retry-after"]) || 0) * 1000);
      throw new Error(`${new URL(address).host} answered with status ${reply.status}.`);
    }
    return reply.headers["content-encoding"] === "gzip" ? gunzipSync(reply.bytes, { maxOutputLength: LARGEST }) : reply.bytes;
  } finally {
    from.next = Date.now() + (Date.now() - start > 1000 ? from.slowGap : from.gap);
  }
}
/** Whatever went wrong, the same questions would come again within seconds, so nothing more is asked there for a while. */
async function patiently(from: Host, look: () => Promise<void>): Promise<void> {
  try {
    await look();
    from.refusals = 0;
  } catch (err) {
    from.pausedUntil = Math.max(from.pausedUntil, Date.now() + Math.min(LONGEST_PAUSE, FIRST_PAUSE * 2 ** from.refusals++));
    throw err;
  }
}
const askJson = async <T>(from: Host, address: string) => JSON.parse((await ask(from, address))?.toString("utf8") ?? "{}") as T;

const save = (key: string, found: { audio: Buffer; page: string; credit: string } | null) => query(
  `INSERT INTO recordings (say, audio, page, credit) VALUES ($1, $2, $3, $4)
   ON CONFLICT (say) DO UPDATE SET audio = EXCLUDED.audio, page = EXCLUDED.page, credit = EXCLUDED.credit, asked_at = now()`,
  [key, found?.audio ?? null, found?.page ?? null, found?.credit ?? null],
);

/** Named in the file itself, which goes wherever the card goes. */
async function keep({ key, word }: Wanted, sound: Buffer, page: string, by: string, license: string): Promise<void> {
  const credit = [by, license].filter(Boolean).join(", ");
  const audio = await evenOut(sound, { title: word, artist: by, copyright: license, comment: `${credit}. ${page} (silence cut and volume changed)` });
  await save(key, { audio, page, credit });
}

// -------------------------------------------------------------------- OJAD

/** Looked for there without success, so that Commons is next. Forgotten with a restart, which costs one more look. */
const notInOjad = new Set<string>();

async function askOjad(reading: string, words: Wanted[]): Promise<void> {
  const rows = readOjad((await ask(HOSTS.ojad, ojadPage(reading)))?.toString("utf8") ?? "");
  const [entries, spelledInKana] = await Promise.all([entriesById(words.map((w) => w.entry)), entriesOf([reading])]);
  // Its rows in kana are of words that people write in kana, such as する. That is one word at most, or nobody could tell.
  const alike = usualEntries([...spelledInKana.values()].flat().filter(inflects)), usual = alike.length > 1 ? alike.filter(inKana) : alike;
  for (const w of words) {
    const entry = entries.get(w.entry);
    const id = entry && chooseOjad(rows, w, entry, usual.length === 1 && usual[0]!.id === w.entry);
    const address = id && ojadSound(id, w.form), sound = address && (await ask(HOSTS.ojad, address));
    if (sound) {
      try {
        await keep(w, sound, `${OJAD}/`, "OJAD, the University of Tokyo", "for research and education");
        continue;
      } catch (err) { if (!(err instanceof Unusable)) throw err; }
    }
    // Nobody records the polite forms by themselves.
    if (w.form === "masu") await save(w.key, null);
    else notInOjad.add(w.key);
  }
}

// ----------------------------------------------------------------- Commons

/** Spellings that a recording can be filed under, and whether each can only be read in this one way. Where it cannot, the file has to say how it is read. */
type Names = Map<string, boolean>;

function japaneseNames(w: Wanted, entry: JapaneseEntry | undefined, entries: Map<string, JapaneseEntry[]>): Names {
  const names: Names = new Map(), end = entry && w.word.endsWith("する") && !entries.has(w.word) ? "する" : "";
  if (!entry) return names;
  const own = toHiragana(w.reading.slice(0, w.reading.length - end.length));
  for (const term of variants(w, entry, end)) {
    const usual = usualEntries(entries.get(term) ?? []), ways = usual.flatMap((e) => readingsOf(e, term)).map(toHiragana);
    if (readingsOf(entry, term).some((r) => toHiragana(r) === own)) names.set(term + end, usual.some((e) => e.id === entry.id) && ways.every((r) => r === own) && oneSound(usual, term));
  }
  return names;
}
const variants = (w: Wanted, { data }: JapaneseEntry, end: string) =>
  [...new Set([w.word.slice(0, w.word.length - end.length), ...data.kanji.slice(0, 3), w.reading.slice(0, w.reading.length - end.length)])];

/** Chinese words can be filed in the other letters. */
const otherLetters = (words: string[]) => query<{ word: string; other: string }>(
  `SELECT word, key AS other FROM wiktionary_forms WHERE language = 'zh' AND note = $2 AND word_key = ANY($1::text[])
   UNION SELECT key, word FROM wiktionary_forms WHERE language = 'zh' AND note = $2 AND key = ANY($1::text[])`, [words, SIMPLIFIED],
);

export async function namesOf(words: Wanted[], language: string): Promise<Map<string, Names>> {
  if (language === "ja") {
    const own = await entriesById(words.map((w) => w.entry));
    const entries = await entriesOf([...new Set(words.flatMap((w) => { const e = own.get(w.entry); return e ? [w.word, ...variants(w, e, ""), ...variants(w, e, w.word.endsWith("する") ? "する" : "")] : []; }))]);
    return new Map(words.map((w) => [w.key, japaneseNames(w, own.get(w.entry), entries)]));
  }
  const others = language === "zh" ? Map.groupBy(await otherLetters(words.map((w) => w.word)), (o) => o.word) : new Map<string, { other: string }[]>();
  const spelled = (w: Wanted) => [...new Set([w.word, ...(others.get(w.word) ?? []).map((o) => o.other)])];
  const like = Map.groupBy(await wordsLike([...new Set(words.flatMap(spelled).map((s) => lookupKey(s, language)))], language), (o: OtherWord) => o.key);
  return new Map(words.map((w) => [w.key, new Map(spelled(w).map((s) => [s, waysToRead(like.get(lookupKey(s, language)) ?? [], language).every((r) => r === w.reading)]))]));
}

/** The files that say this word and no other, a man's voice first. */
export const filesFor = (w: Wanted, names: Names, files: CommonsFile[]) => files.filter((f) => {
  const settled = names.get(f.word);
  if (settled === undefined) return false;
  if (!f.note) return settled;
  return w.language === "ja" ? toHiragana(f.note) === toHiragana(w.reading) : plainReading(f.note) === w.reading;
}).sort((a, b) => Number(b.man) - Number(a.man));

const natives = new Map<string, boolean>();
async function speaksIt({ account }: CommonsFile, language: string): Promise<boolean> {
  if (!account) return true;
  const key = `${language} ${account}`;
  if (!natives.has(key)) natives.set(key, isNative(await askJson<SpeakerReply>(HOSTS.commons, aboutSpeaker(account)), language));
  return natives.get(key)!;
}

/** How many words go into one search. In some languages a word has dozens of recordings, and an answer has room for fifty. */
const atOnce = new Map<string, number>();
const MOST_WORDS = 40, FEWEST_WORDS = 8;

async function askCommons(all: Wanted[], language: string): Promise<void> {
  const some = all.slice(0, atOnce.get(language) ?? FEWEST_WORDS), names = await namesOf(some, language);
  const nowhere = some.filter((w) => !names.get(w.key)?.size), looked = some.filter((w) => names.get(w.key)?.size);
  for (const w of nowhere) await save(w.key, null);
  if (!looked.length) return;
  const lists = looked.map((w) => [...names.get(w.key)!.keys()]);
  const words = looked.slice(0, fitting(lists, language));
  const found = readCommons(await askJson<CommonsReply>(HOSTS.commons, commonsSearch([...new Set(lists.slice(0, words.length).flat())], language)), language);
  if (found.pages >= MOST_FILES && words.length > 1) return void atOnce.set(language, Math.ceil(words.length / 2));
  if (found.pages < MOST_FILES / 3 && words.length === some.length) atOnce.set(language, Math.min(MOST_WORDS, some.length * 2));
  words: for (const w of words) {
    for (const file of filesFor(w, names.get(w.key)!, found.files)) {
      const sound = (await speaksIt(file, language)) && (await ask(HOSTS.commons, file.url));
      if (!sound) continue;
      try {
        await keep(w, sound, file.page, file.credit, file.license);
        continue words;
      } catch (err) { if (!(err instanceof Unusable)) throw err; }
    }
    await save(w.key, null);
  }
}

// ------------------------------------------------------------------- queue

/** For the worker: looks for the words that have waited the longest, with one search. Says whether there was anything to look for. */
export async function findNextRecording(): Promise<boolean> {
  const rows = await query<{ say: string }>(
    `SELECT s.say FROM card_recordings c CROSS JOIN LATERAL unnest(c.says) s(say) LEFT JOIN recordings r ON r.say = s.say
     WHERE c.state = 'waiting' AND c.since <= now() AND ${UNASKED} GROUP BY s.say ORDER BY min(c.since), s.say LIMIT 200`,
  );
  const wanted = rows.map((r) => readKey(r.say)), now = Date.now();
  const entries = await entriesById(wanted.filter((w) => w.language === "ja" && !notInOjad.has(w.key)).map((w) => w.entry));
  const first = wanted.filter((w) => entries.has(w.entry) && !notInOjad.has(w.key) && isInflected(w, entries.get(w.entry)!));
  if (first.length && now >= HOSTS.ojad.pausedUntil) {
    const { reading } = first[0]!;
    await patiently(HOSTS.ojad, () => askOjad(reading, first.filter((w) => w.reading === reading)));
    return true;
  }
  const rest = wanted.filter((w) => !first.includes(w)), can = (w: Wanted) => onCommons(w.language);
  for (const w of rest) if (!can(w)) await save(w.key, null);
  const language = rest.find(can)?.language;
  if (!language || now < HOSTS.commons.pausedUntil) return false;
  await patiently(HOSTS.commons, () => askCommons(rest.filter((w) => w.language === language), language));
  return true;
}
