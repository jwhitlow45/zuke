/**
 * Makes db/pitch.tsv, the pitch accents that Zuke shows. The file is in the repository, so this only has to run again
 * for newer sources. It needs two big downloads, which nobody who runs Zuke has to make:
 *
 *   1. UniDic for written Japanese, about 700 MB: https://clrd.ninjal.ac.jp/unidic/download.html
 *   2. English Wiktionary, enwiktionary-latest-pages-articles.xml.bz2, about 1.7 GB: https://dumps.wikimedia.org/enwiktionary/latest/
 *
 *   npx tsx scripts/pitch.mts unidic-cwj-202512.zip enwiktionary-latest-pages-articles.xml.bz2
 *
 * It takes a few minutes, fetches the current JMdict by itself, and needs bunzip2. Afterwards, raise
 * JAPANESE_LOADER in lib/dictionary.ts, or nobody gets the new file.
 *
 * A wrong accent is worse than none. So a word gets one only when both sources have it under the same spelling and
 * reading, agree on which accent is the most usual, and neither they nor JMdict have another word that looks and
 * sounds the same but could be accented differently.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { toHiragana } from "../lib/japanese";
import { downloadLatest, entriesIn } from "../lib/jmdictRelease";
import { sounds } from "../lib/pitch";
import { readZip } from "../lib/zip";

/** Parts of speech, as far as they keep words apart that look and sound the same. */
type Kind = "verb" | "adjective" | "other";
type Entry = { id: string; kanji: { text: string; tags: string[] }[]; kana: { text: string; tags: string[]; appliesToKanji: string[] }[]; sense: { partOfSpeech: string[] }[] };

const key = (...parts: string[]) => parts.join("\t");
const only = <T,>(all: Iterable<T>): T | undefined => { const set = new Set(all); return set.size === 1 ? [...set][0] : undefined; };
const collect = <K, V>(map: Map<K, V[]>, at: K, value: V) => { const list = map.get(at); if (list) list.push(value); else map.set(at, [value]); };

// -------------------------------------------------------------------- UniDic

type Heard = { lemma: string; name: boolean; fall: number };

/**
 * Every word with an accent, by spelling, reading, and kind. The package has no list of words any more, only the file
 * MeCab reads: a header of 72 bytes that says how long its three parts are, of which the last has a line for each form.
 */
function readUnidic(zip: Buffer): Map<string, Heard[]> {
  const file = [...readZip(zip)].find((f) => f.name.endsWith("sys.dic"))?.data();
  if (!file) throw new Error("There is no sys.dic in that zip file.");
  const [trie, tokens, lines] = [24, 28, 32].map((at) => file.readUInt32LE(at)) as [number, number, number];
  const all = file.subarray(72 + trie + tokens, 72 + trie + tokens + lines);
  const words = new Map<string, Heard[]>();
  for (let at = 0, end; at < all.length; at = end + 1) {
    end = all.indexOf(0, at);
    const fields = all.toString("utf8", at, end).match(/"[^"]*"|[^,]+/g) ?? [];
    const [pos, detail] = fields as [string, string];
    // The most usual comes first: "0,2".
    const accent = /\d+/.exec(fields[24] ?? "")?.[0];
    if (accent === undefined || ["助詞", "助動詞", "記号", "補助記号", "空白"].includes(pos)) continue;
    const kind: Kind = pos === "動詞" ? "verb" : pos === "形容詞" ? "adjective" : "other";
    collect(words, key(fields[10]!, toHiragana(fields[21]!), kind), { lemma: fields.at(-1)!, name: detail === "固有名詞", fall: Number(accent) });
  }
  return words;
}

// ---------------------------------------------------------------- Wiktionary

type Said = { reading: string; fall: number };

/** An accent as Wiktionary writes it: the number, or h, a, and o for the patterns that have a name. NaN for that of several words, which no other accent equals. */
const fallOf = (accent: string, reading: string) =>
  /^\d+$/.test(accent) ? Number(accent) : accent === "h" ? 0 : accent === "a" ? 1 : accent === "o" ? sounds(reading).length : NaN;

/** What {{ja-pron|はし|acc=2|acc_ref=NHK}} and the like say in the Japanese part of a page: the first accent of each reading. */
function saidOn(title: string, text: string): Said[] {
  let plain = text.replace(/&lt;ref\b.*?(?:\/&gt;|&lt;\/ref&gt;)/gs, "");
  // Templates inside others would hide where the outer one ends.
  for (let before = ""; before !== plain;) { before = plain; plain = plain.replace(/\{\{(?!ja-pron\|)[^{}]*\}\}/g, ""); }
  return [...plain.matchAll(/\{\{ja-pron\|([^{}]*)\}\}/g)].flatMap(([, inside]) => {
    const fields = inside!.split("|").map((f) => f.trim());
    const named = new Map(fields.filter((f) => f.includes("=")).map((f) => f.split(/\s*=\s*/, 2) as [string, string]));
    const readings = fields.filter((f) => !f.includes("=")).map((f) => toHiragana(f.replace(/[^\p{L}ー]/gu, ""))).filter(Boolean);
    return (readings.length ? readings : [toHiragana(title)]).flatMap((reading, i) => {
      const names = i ? [`acc${i + 1}`, `accent${i + 1}`] : ["acc", "accent", "acc1", "accent1"];
      const name = names.find((n) => named.get(n));
      // Those with a place are of Kyoto, Kagoshima, and others.
      return !name || [...named.keys()].some((n) => new RegExp(`^${name}_(region|reg|loc)$`).test(n)) ? [] : [{ reading, fall: fallOf(named.get(name)!, reading) }];
    });
  });
}

/** The accents on the page of each word that is asked for. */
async function readWiktionary(dump: string, wanted: Set<string>): Promise<Map<string, Said[]>> {
  const pages = new Map<string, Said[]>();
  const unpacked = spawn("bunzip2", ["-c", dump], { stdio: ["ignore", "pipe", "inherit"] });
  let title = "", japanese: string[] | null = null, rest = "";
  const finish = () => {
    const said = japanese ? saidOn(title, japanese.join("\n")) : [];
    if (said.length) pages.set(title, said);
    japanese = null;
  };
  const read = (line: string) => {
    const next = /<title>(.*)<\/title>/.exec(line)?.[1];
    if (next !== undefined) { finish(); title = next; }
    if (!wanted.has(title)) return;
    const language = /(?:^|>)==([^=].*?)==\s*$/.exec(line)?.[1]?.trim();
    if (language === "Japanese") japanese = [];
    else if (language) finish();
    japanese?.push(line);
  };
  for await (const text of unpacked.stdout.setEncoding("utf8") as AsyncIterable<string>) {
    const lines = (rest + text).split("\n");
    rest = lines.pop()!;
    lines.forEach(read);
  }
  finish();
  if ((unpacked.exitCode ?? (await once(unpacked, "exit"))[0]) !== 0) throw new Error("The Wiktionary dump is damaged or cut short.");
  return pages;
}

// ------------------------------------------------------------------ Together

/** Said with whatever stands before them, so they have no accent of their own. */
const GRAMMAR = new Set(["prt", "aux", "aux-v", "aux-adj", "cop"]);
const kindOf = (pos: string): Kind | null => (/^v(?![it]$|s$)/.test(pos) ? "verb" : /^adj-ix?$/.test(pos) ? "adjective" : /^(vi|vt|suf|pref|ctr|unc)$/.test(pos) ? null : "other");

const [unidicPath, wiktionaryPath] = process.argv.slice(2);
if (!unidicPath || !wiktionaryPath) throw new Error("Usage: npx tsx scripts/pitch.mts <unidic zip> <wiktionary dump>");
const unidic = readUnidic(await readFile(unidicPath));
console.log(`UniDic: ${unidic.size} words with an accent`);

const { version, file } = await downloadLatest("jmdict-eng", console.log);
const entries: Entry[] = [];
for await (const { id, kanji, kana, sense } of entriesIn<Entry>(file)) entries.push({ id, kanji, kana, sense });

/** Each reading of each word, with the spellings that go with it. A word in kana is its own spelling. */
const words = entries.flatMap(({ id, kanji, kana, sense }) => {
  const pos = sense.flatMap((s) => s.partOfSpeech);
  const kinds = [...new Set(pos.map(kindOf).filter((k) => k !== null))];
  if (pos.some((p) => GRAMMAR.has(p))) return [];
  return kana.map(({ text, appliesToKanji: of }) => ({ id, text, reading: toHiragana(text), kinds, spellings: kanji.length ? kanji.map((k) => k.text).filter((k) => of.includes("*") || of.includes(k)) : [text] }));
});
const alike = new Map<string, Set<string>>();
for (const { id, reading, kinds, spellings } of words) for (const s of spellings) for (const k of kinds) alike.set(key(s, reading, k), (alike.get(key(s, reading, k)) ?? new Set()).add(id));

const heard = words.flatMap((word) => {
  const found = word.spellings.flatMap((s) => {
    const all = word.kinds.flatMap((k) => unidic.get(key(s, word.reading, k)) ?? []);
    // 花 is a name with an accent of its own. As a word it is not that one.
    return all.some((h) => !h.name) ? all.filter((h) => !h.name) : all;
  });
  const fall = only(found.map((h) => h.fall));
  const length = sounds(word.text).length;
  if (fall === undefined || fall > length || word.text.includes("・")) return [];
  // A sound such as え is said as one feels. And a line cannot show that 日 is low and only what follows is high.
  if (length === 1 && (fall === 0 || word.spellings[0] === word.text)) return [];
  const another = word.spellings.some((s) => word.kinds.some((k) => (alike.get(key(s, word.reading, k))?.size ?? 0) > 1));
  return another && new Set(found.map((h) => h.lemma)).size < 2 ? [] : [{ ...word, fall }];
});
console.log(`JMdict: ${heard.length} of ${words.length} readings have one accent in UniDic`);

const wiktionary = await readWiktionary(wiktionaryPath, new Set(heard.flatMap((w) => [...w.spellings, w.text])));
console.log(`Wiktionary: accents on ${wiktionary.size} of their pages`);
let differ = 0;
const agreed = heard.filter(({ spellings, reading, text, fall }) => {
  const spelled = spellings.flatMap((s) => wiktionary.get(s) ?? []).filter((w) => w.reading === reading);
  // The page of the kana can be about other words that sound the same, so all of them have to agree.
  const falls = (spelled.length ? spelled : wiktionary.get(text) ?? []).map((w) => w.fall);
  if (falls.length && only(falls) !== fall) differ++;
  return falls.length > 0 && only(falls) === fall;
});
console.log(`Both agree on ${agreed.length} and not on ${differ}`);

const lines = [...new Set(agreed.map((w) => `${w.id}\t${w.text}\t${w.fall}`))].sort();
await writeFile("db/pitch.tsv", `# Pitch accents of Japanese words: JMdict's number for the word, its reading, and after which sound the voice falls (0 when it does not).
# Made by scripts/pitch.mts, not by hand, from UniDic (${/[\d.]+(?=\.zip$)/.exec(unidicPath)?.[0] ?? "version unknown"}) and JMdict (${version}).
# Only where English Wiktionary (CC BY-SA 4.0, https://en.wiktionary.org) says the same.
# UniDic is Copyright (c) 2023 National Institute for Japanese Language and Linguistics. It is used under the BSD license, in pitch-license.txt.
# JMdict is the property of the Electronic Dictionary Research and Development Group: https://www.edrdg.org/edrdg/licence.html
${lines.join("\n")}\n`);
console.log(`db/pitch.tsv: ${lines.length} accents`);
