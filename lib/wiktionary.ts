import { query, transaction } from "./db";
import type { LookupResult, Sense } from "./dictionary";
import { writtenWithoutSpaces } from "./languages";
import { readZip } from "./zip";

/**
 * Lookup for every language except Japanese, from English Wiktionary.
 *
 * The wty project turns Wiktionary into one compact file per language every
 * week. Each file also lists conjugated and declined forms with the word they
 * belong to, so no grammar rules are needed here. The text is under CC BY-SA
 * 4.0, which requires crediting Wiktionary wherever it is shown.
 */

const BASE = "https://huggingface.co/datasets/daxida/wty-release/resolve/main/latest";

/** Codes the files use where they differ. Wiktionary treats Serbian and Croatian as one language. */
const FILE_CODE: Record<string, string> = { sr: "sh", hr: "sh", no: "nb" };
const fileCode = (language: string) => FILE_CODE[language] ?? language;

export type Node = string | Node[] | { tag?: string; data?: { content?: string }; title?: string; content?: Node };
/** term, reading, tags, part of speech, score, meanings, sequence, term tags */
export type Row = [string, string, string, string, number, (Node | [string, string[]])[], number, string];

export type Word = { word: string; reading: string | null; senses: Sense[] };
export type Form = { form: string; word: string; note: string };

const kind = (n: Node) => (typeof n === "object" && !Array.isArray(n) ? n.data?.content : undefined);
const children = (n: Node): Node[] => (typeof n === "string" ? [] : Array.isArray(n) ? n : n.content === undefined ? [] : Array.isArray(n.content) ? n.content : [n.content]);

function* find(n: Node, wanted: (n: Exclude<Node, string | Node[]>) => boolean): Generator<Exclude<Node, string | Node[]>> {
  if (typeof n === "object" && !Array.isArray(n) && wanted(n)) yield n;
  else for (const child of children(n)) yield* find(child, wanted);
}

/** The words of a definition, without its examples, usage labels, or nested definitions. */
function plain(n: Node): string {
  if (typeof n === "string") return n;
  if (typeof n === "object" && !Array.isArray(n) && (n.tag === "details" || n.tag === "ol" || n.tag === "ul" || kind(n) === "tags" || kind(n) === "extra-info")) return "";
  return children(n).map(plain).join("");
}

const MAX_GLOSS = 300;

/** Turns one row of the file into either a word with meanings, or forms that point at one. */
export function readRow(row: Row): Word | Form[] {
  const [term, reading, tags, , , meanings] = row;
  if (Array.isArray(meanings[0])) {
    return (meanings as [string, string[]][]).filter(([word]) => word && word !== term).map(([word, notes]) => ({ form: term, word, note: notes.join(", ").slice(0, 200) }));
  }
  const pos = tags.split(" ").filter(Boolean);
  const senses: Sense[] = [];
  let spelled = reading;
  for (const meaning of meanings as Node[]) {
    if (typeof meaning === "string") {
      senses.push({ pos, notes: [], glosses: [meaning.slice(0, MAX_GLOSS)] });
      continue;
    }
    for (const list of find(meaning, (n) => kind(n) === "glosses")) {
      for (const item of find(children(list), (n) => n.tag === "li")) {
        // Nested lists refine the meaning above them, so each line stands alone.
        for (const line of [item, ...find(children(item), (n) => n.tag === "li")]) {
          const gloss = plain(line).replace(/\s+/g, " ").trim();
          if (!gloss) continue;
          const notes = [...find(line, (n) => kind(n) === "tag")].map((n) => n.title ?? plain(n));
          senses.push({ pos, notes, glosses: [gloss.slice(0, MAX_GLOSS)] });
        }
      }
    }
    // Pronunciation in Latin letters, for scripts that need it: "먹다 • (meokda) ...".
    if (!spelled) {
      for (const grammar of find(meaning, (n) => kind(n) === "Grammar-content")) spelled ||= /^[^()]*•\s*\(([^()]+)\)/.exec(plain(grammar))?.[1] ?? "";
    }
  }
  return { word: term, reading: spelled || null, senses };
}

/** Marks that dictionaries print and everyday writing leaves out, such as Russian stress, Arabic vowels, and Croatian tone. */
const LEARNERS_MARKS: Record<string, RegExp> = {
  ru: /[\u0300\u0301]/g, uk: /[\u0300\u0301]/g, bg: /[\u0300\u0301]/g, mn: /\u0301/g,
  ar: /[\u064B-\u0652\u0670]/g, fa: /[\u064B-\u0652\u0670]/g, ur: /[\u064B-\u0652\u0670]/g, he: /[\u0591-\u05C7]/g,
  hr: /(?<=[aeiour])[\u0300\u0301\u0304\u030F\u0311]+/gi, sr: /(?<=[aeiourаеиоур])[\u0300\u0301\u0304\u030F\u0311]+/gi, sl: /(?<=[aeiour])[\u0300-\u0302\u030F\u0311\u0323]+/gi,
  la: /[\u0304\u0306]/g, lt: /[\u0300\u0301\u0303]/g,
};

/** The form of a spelling that is compared when looking something up. */
export function lookupKey(text: string, language: string): string {
  const marks = LEARNERS_MARKS[language];
  // Taken apart only to remove marks, so that é stays one letter everywhere else.
  const bare = marks ? text.normalize("NFD").replace(marks, "") : text;
  // Turkish has two letters i, and lowercasing them the English way mixes them up.
  return bare.normalize("NFC").toLocaleLowerCase(language).replace(/[’ʼ]/g, "'").trim();
}

/** Helping verbs of Serbian and Croatian in both alphabets, and "se". */
const HELPERS = new Set(
  "sam si je smo ste su bih bi bismo biste ću ćeš će ćemo ćete budem budeš bude budemo budete budu bio bila bilo bili bile se сам си је смо сте су бих би бисмо бисте ћу ћеш ће ћемо ћете будем будеш буде будемо будете буду био била било били биле се".split(" "),
);

/**
 * Serbian and Croatian participles appear in the file only inside whole tenses,
 * as in "bio sam govorio". In a sentence the words sit apart, so the participle
 * has to be found by itself.
 */
export function participle(f: Form): Form | null {
  const words = lookupKey(f.form, "hr").split(" ");
  const rest = words.filter((w) => !HELPERS.has(w));
  return words.length > 1 && rest.length === 1 ? { form: rest[0]!, word: f.word, note: /future-i\b(?!i)/.test(f.note) ? "future" : "past participle" } : null;
}

export async function loadWiktionary(language: string, log: (message: string) => void): Promise<void> {
  const code = fileCode(language);
  const url = `${BASE}/dict/${code}/en/wty-${code}-en.zip`;
  log(`downloading ${language} dictionary`);
  const res = await fetch(url, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new Error(`The ${language} dictionary download failed with status ${res.status}.`);
  const zip = Buffer.from(await res.arrayBuffer());

  // One transaction, so a load that dies halfway leaves nothing behind.
  const total = await transaction(async (db) => {
    await db.query("DELETE FROM wiktionary_words WHERE language = $1", [language]);
    await db.query("DELETE FROM wiktionary_forms WHERE language = $1", [language]);
    let version = "unknown";
    let id = 0;
    for (const file of readZip(zip)) {
      if (file.name === "index.json") version = String((JSON.parse(file.data().toString("utf8")) as { revision?: string }).revision ?? version);
      if (!/^term_bank_\d+\.json$/.test(file.name)) continue;
      const words: (Word & { id: number })[] = [];
      const forms: Form[] = [];
      for (const row of JSON.parse(file.data().toString("utf8")) as Row[]) {
        const read = readRow(row);
        if (Array.isArray(read)) forms.push(...read, ...(code === "sh" ? read.flatMap((f) => participle(f) ?? []) : []));
        else if (read.senses.length) words.push({ ...read, id: id++ });
      }
      await db.query(
        `INSERT INTO wiktionary_words (language, id, key, word, reading, data)
         SELECT $1, * FROM unnest($2::int[], $3::text[], $4::text[], $5::text[], $6::jsonb[])`,
        [language, words.map((w) => w.id), words.map((w) => lookupKey(w.word, language)), words.map((w) => w.word), words.map((w) => w.reading), words.map((w) => JSON.stringify(w.senses))],
      );
      await db.query(
        "INSERT INTO wiktionary_forms (language, key, word, word_key, note) SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) ON CONFLICT DO NOTHING",
        [language, forms.map((f) => lookupKey(f.form, language)), forms.map((f) => f.word), forms.map((f) => lookupKey(f.word, language)), forms.map((f) => f.note)],
      );
    }
    if (id < 500) throw new Error(`The ${language} dictionary looks incomplete: only ${id} words.`);
    await db.query(
      `INSERT INTO dictionary_versions (language, version) VALUES ($1, $2)
       ON CONFLICT (language) DO UPDATE SET version = EXCLUDED.version, loaded_at = now()`,
      [language, version],
    );
    return id;
  });
  await query("ANALYZE wiktionary_words, wiktionary_forms");
  log(`${language} dictionary ready: ${total} words`);
}

/** Small words written onto the front of the next one. Tried only when nothing else matches. */
const ATTACHED: Record<string, RegExp> = {
  ar: /^(?:[وف])?(?:[بكل])?(?:ال)?(?=.{2})/u,
  he: /^[והבלמשכ]{1,2}(?=.{2})/u,
};

/**
 * Where a word may end before the next space. Korean has spaces, but writes
 * particles onto the end of the word before them.
 */
const unspaced = (language: string) => writtenWithoutSpaces(language) || language === "ko";

const LONGEST_RUN = 12;
const LONGEST_PHRASE = 5;

/** The spellings to try at the start of `text`, longest first. */
export function candidates(text: string, language: string): string[] {
  const start = text.normalize("NFC").trimStart();
  if (unspaced(language)) {
    const run = [...(/^[\p{L}\p{M}\p{N}]+/u.exec(start)?.[0] ?? "")].slice(0, LONGEST_RUN);
    return run.map((_, i) => run.slice(0, run.length - i).join(""));
  }
  const words = start.split(/\s+/).slice(0, LONGEST_PHRASE).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, ""));
  // Punctuation ends a phrase: "casa. El" is not one expression.
  const stop = start.split(/\s+/).findIndex((w) => /[^\p{L}\p{M}\p{N}'’-]$/u.test(w));
  const usable = words.slice(0, stop < 0 ? undefined : stop + 1);
  const found = usable.map((_, i) => usable.slice(0, usable.length - i).join(" "));
  const first = usable[0] ?? "";
  // French and Italian join small words with an apostrophe: l'homme, dell'acqua.
  const parts = first.split(/['’]/);
  if (parts.length > 1) found.push(parts.at(-1)!, `${parts[0]}'`);
  const attached = ATTACHED[language];
  if (attached) found.push(first.replace(attached, ""));
  return [...new Set(found.filter(Boolean))];
}

type Found = { key: string; word: string; reading: string | null; data: Sense[]; id: number; note: string | null };

export async function lookupWiktionary(text: string, language: string): Promise<LookupResult[]> {
  // The first text for each key is the longest, and the one as it was written.
  const tried = new Map<string, string>();
  for (const c of candidates(text, language)) if (!tried.has(lookupKey(c, language))) tried.set(lookupKey(c, language), c);
  if (tried.size === 0) return [];
  const keys = [...tried.keys()];
  const rows = await query<Found>(
    `SELECT key, id, word, reading, data, NULL AS note FROM wiktionary_words WHERE language = $1 AND key = ANY($2::text[])
     UNION ALL
     SELECT f.key, w.id, w.word, w.reading, w.data, f.note FROM wiktionary_forms f
     JOIN wiktionary_words w ON w.language = f.language AND w.key = f.word_key AND w.word = f.word WHERE f.language = $1 AND f.key = ANY($2::text[])`,
    [language, keys],
  );
  const longest = Math.max(...rows.map((r) => [...r.key].length));
  const score = (r: Found) => {
    const otherCase = !r.note && r.word !== tried.get(r.key);
    const pos = r.data.flatMap((s) => s.pos);
    return [
      // A surname that only matches when capitals are ignored is never what was meant.
      Number(otherCase && pos.includes("name")),
      keys.indexOf(r.key),
      Number(otherCase),
      Number(r.data.every((s) => s.pos.some((p) => ["name", "char", "suf", "pref"].includes(p)) || s.notes.some((n) => /obsolete|archaic|dated|historical/.test(n)))),
      Number(r.note !== null),
      r.id,
    ];
  };
  const seen = new Set<number>();
  return rows
    // One Korean or Thai letter at the start of a longer word says nothing about it. A Chinese character does.
    .filter((r) => language === "zh" || longest < 2 || [...r.key].length > 1 || !unspaced(language))
    .map((r) => ({ r, order: score(r) }))
    .sort((a, b) => a.order.map((n, i) => n - b.order[i]!).find((d) => d !== 0) ?? 0)
    .map(({ r }) => r)
    .filter((r) => !seen.has(r.id) && seen.add(r.id))
    .slice(0, 10)
    .map((r) => {
      const matched = tried.get(r.key)!;
      // Someone reading simplified Chinese wants to see that spelling first.
      const simplified = r.note?.includes("Simplified-Chinese") ?? false;
      return {
        id: r.id,
        word: simplified ? matched : r.word,
        reading: [simplified ? r.word : null, r.reading].filter(Boolean).join(" ") || null,
        matched,
        steps: r.note && !simplified ? [r.note.replace(/^alt-of$/, "another spelling")] : [],
        common: false,
        senses: r.data,
      };
    });
}
