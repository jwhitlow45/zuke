import { HAS_MARKS, UNDER } from "./accents";
import { query } from "./db";
import type { LookupResult, Sense } from "./dictionary";
import { replaceDictionary } from "./dictionaryStore";
import { hasIpaStress, stressedLetters } from "./ipa";
import { candidates, lookupKey, unspaced, verbsWithin, withoutLearnersMarks } from "./spelling";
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

/** Goes up when more is kept of the files of these languages, so that a dictionary stored before that is loaded again. */
const LOADER = 2;
export const wiktionaryLoader = (language: string) => (HAS_MARKS.has(language) || hasIpaStress(language) ? LOADER : 1);

/** Codes the files use where they differ. Wiktionary treats Serbian and Croatian as one language. */
const FILE_CODE: Record<string, string> = { sr: "sh", hr: "sh", no: "nb" };
const fileCode = (language: string) => FILE_CODE[language] ?? language;

export type Node = string | Node[] | { tag?: string; data?: { content?: string }; title?: string; content?: Node };
/** term, reading, tags, part of speech, score, meanings, sequence, term tags */
export type Row = [string, string, string, string, number, (Node | [string, string[]])[], number, string];

/** `said` is the word with what shows how it is said: its marks where dictionaries print some, as in сло́во. See lib/accents.ts. */
export type Word = { word: string; reading: string | null; said?: string; senses: Sense[] };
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
const MAX_NOTE = 200;

/**
 * What a form is called. One spelling often stands for several forms, listed by
 * the alphabet, which puts the command "like!" before "he likes" for "gusta".
 * What is said most comes first here, and the rest is left off.
 */
function formNote(notes: string[]): string {
  const spelling = notes.filter((n) => n !== "alt-of" && n !== "alternative");
  if (spelling.length < notes.length) return ["alt-of", ...spelling].join(", ").slice(0, MAX_NOTE);
  const ordinary = notes.filter((n) => /indicative|nominative/.test(n));
  return (ordinary.length ? ordinary : notes).slice(0, 2).join(" or ").slice(0, MAX_NOTE);
}

/** The rows of a file, which is one list of them without line breaks. One at a time, since the largest would take hundreds of megabytes as objects. */
export function* rowsIn(file: Buffer): Generator<Row> {
  let depth = 0, from = 0, quoted = false;
  for (let i = 0; i < file.length; i++) {
    const c = file[i];
    if (quoted) {
      if (c === 0x5c /* \ */) i++;
      else if (c === 0x22 /* " */) quoted = false;
    } else if (c === 0x22) quoted = true;
    else if (c === 0x5b /* [ */ || c === 0x7b /* { */) { if (++depth === 2) from = i; }
    else if (c === 0x5d /* ] */ || c === 0x7d /* } */) { if (depth-- === 2) yield JSON.parse(file.toString("utf8", from, i + 1)) as Row; }
  }
  if (depth !== 0 || quoted) throw new Error("The dictionary was cut short.");
}

const ROWS_AT_ONCE = 2000;

/** The word at the head of its entry, with its marks: "ка́звам • (kázvam) impf". Nothing where there are two ways to say it, as in "за́вжди or завжди́". */
function headOf(grammar: string, word: string, language: string): string | null {
  const is = (text: string) => lookupKey(text, language) === lookupKey(word, language), words = grammar.trim().split(/\s+/), length = word.split(" ").length;
  const [head, or, other] = [words.slice(0, length).join(" "), words[length], words.slice(length + 1, 2 * length + 1).join(" ")];
  if (!is(head) || (or === "or" && is(other) && other !== head)) return null;
  // Lithuanian keeps the dot of an i under its mark in these files, where the letter then looks like none that exists.
  const said = head.normalize("NFD").replace(/i\u0307(?=[\u0300\u0301\u0303])/g, "i").normalize("NFC");
  return said === word.normalize("NFC") ? null : said;
}

/** Turns one row of the file into either a word with meanings, or forms that point at one. */
export function readRow(row: Row, language = ""): Word | Form[] {
  const [term, reading, tags, , , meanings] = row;
  if (Array.isArray(meanings[0])) {
    const byWord = Map.groupBy((meanings as [string, string[]][]).filter(([word]) => word && word !== term), ([word]) => word);
    return [...byWord].map(([word, notes]) => ({ form: term, word, note: formNote(notes.map(([, n]) => n.join(", "))) }));
  }
  const pos = tags.split(" ").filter(Boolean);
  const senses: Sense[] = [];
  let spelled = reading, said: string | null = null;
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
    if (HAS_MARKS.has(language)) for (const grammar of find(meaning, (n) => kind(n) === "Grammar-content")) said ??= headOf(plain(grammar), term, language);
    // Pronunciation in Latin letters, for scripts that need it: "먹다 • (meokda) ...".
    if (!spelled) {
      for (const grammar of find(meaning, (n) => kind(n) === "Grammar-content")) spelled ||= /^[^()]*•\s*\(([^()]+)\)/.exec(plain(grammar))?.[1] ?? "";
    }
  }
  return { word: term, reading: spelled || null, ...(said && { said }), senses };
}

/**
 * Where words are stressed, for languages whose spelling does not say and that
 * have no marks for it either. It is in the transcriptions, which come in files
 * of their own. The Wiktionary written in the language itself has some too, and
 * a word that the two do not agree on is left out.
 */
async function stresses(language: string, words: Set<string>, log: (message: string) => void): Promise<Map<string, string>> {
  const spoken = new Map<string, string[]>(), found = new Map<string, string>();
  for (const edition of ["en", ...(OWN_EDITION.has(language) ? [language] : [])]) {
    const res = await fetch(`${BASE}/dict/${language}/${edition}/wty-${language}-${edition}-ipa.zip`, { signal: AbortSignal.timeout(600_000) }).catch(() => null);
    // The words are worth having without it.
    if (!res?.ok) { log(`no transcriptions for ${language} from the ${edition} Wiktionary`); continue; }
    for (const file of readZip(Buffer.from(await res.arrayBuffer()))) {
      if (!/^term_meta_bank_\d+\.json$/.test(file.name)) continue;
      for (const [word, , { transcriptions = [] }] of rowsIn(file.data()) as Iterable<unknown> as Iterable<[string, string, { transcriptions?: { ipa: string }[] }]>) {
        if (words.has(word)) spoken.set(word, [...(spoken.get(word) ?? []), ...transcriptions.map((t) => t.ipa)]);
      }
    }
  }
  for (const [word, transcriptions] of spoken) {
    const [from, to] = stressedLetters(word, transcriptions, language) ?? [];
    if (from !== undefined && to !== undefined) found.set(word, `${word.slice(0, from)}${[...word.slice(from, to)].map((letter) => letter + UNDER).join("")}${word.slice(to)}`);
  }
  return found;
}
const OWN_EDITION = new Set(["it", "de", "nl"]);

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

const SIMPLIFIED = "Simplified-Chinese";
const LESS_OFTEN = `${SIMPLIFIED}, less often`;

/**
 * The file has both spellings of Chinese words, but for single characters only
 * the traditional one, so 贵 would not be found at all. The words say which
 * characters belong together: 贵 stands where 貴 does in 昂贵 and 昂貴.
 */
export function simplifiedCharacters(words: Form[]): Form[] {
  const seen = new Map<string, Map<string, number>>();
  for (const { form, word, note } of words) {
    const [simplified, traditional] = [[...form], [...word]];
    if (note !== SIMPLIFIED || simplified.length < 2 || simplified.length !== traditional.length) continue;
    simplified.forEach((c, i) => {
      const stands = seen.get(c) ?? new Map<string, number>();
      seen.set(c, stands.set(traditional[i]!, (stands.get(traditional[i]!) ?? 0) + 1));
    });
  }
  return [...seen].flatMap(([c, stands]) => {
    const all = [...stands.values()].reduce((a, b) => a + b);
    const most = Math.max(...stands.values());
    return [...stands]
      // Some pairs of words are not the same word in two spellings, and pair up the wrong characters.
      .filter(([t, n]) => t !== c && n / all > 0.03)
      // 后 is nearly always 後, "after", and hardly ever itself, "empress". 里 is as often itself.
      .map(([t, n]) => ({ form: c, word: t, note: n === most && n >= 3 * (stands.get(c) ?? 0) ? SIMPLIFIED : LESS_OFTEN }));
  });
}

/** The version that `loadWiktionary` would load. */
export async function latestWiktionary(language: string): Promise<string | undefined> {
  const res = await fetch(`${BASE}/index/wty-${fileCode(language)}-en-index.json`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Looking for the latest ${language} dictionary failed with status ${res.status}.`);
  return ((await res.json()) as { revision?: string }).revision;
}

export async function loadWiktionary(language: string, log: (message: string) => void): Promise<void> {
  const code = fileCode(language);
  const url = `${BASE}/dict/${code}/en/wty-${code}-en.zip`;
  log(`downloading ${language} dictionary`);
  const res = await fetch(url, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new Error(`The ${language} dictionary download failed with status ${res.status}.`);
  const zip = Buffer.from(await res.arrayBuffer());

  const total = await replaceDictionary({
    language, loader: wiktionaryLoader(language), least: 500, count: "SELECT count(*), (SELECT count(*) FROM wiktionary_forms WHERE language = $1) AS forms FROM wiktionary_words WHERE language = $1", countParams: [language],
  }, async (db) => {
    await db.query("DELETE FROM wiktionary_words WHERE language = $1", [language]);
    await db.query("DELETE FROM wiktionary_forms WHERE language = $1", [language]);
    let version = "unknown";
    let id = 0;
    const keepForms = (forms: Form[], ifThere: string) => db.query(
      `INSERT INTO wiktionary_forms (language, key, word, word_key, note) SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) ON CONFLICT ${ifThere}`,
      [language, forms.map((f) => lookupKey(f.form, language)), forms.map((f) => f.word), forms.map((f) => lookupKey(f.word, language)), forms.map((f) => f.note)],
    );
    const simplified: Form[] = [], all = new Set<string>();
    for (const file of readZip(zip)) {
      if (file.name === "index.json") version = String((JSON.parse(file.data().toString("utf8")) as { revision?: string }).revision ?? version);
      if (!/^term_bank_\d+\.json$/.test(file.name)) continue;
      let words: (Word & { id: number })[] = [], forms: Form[] = [];
      const flush = async () => {
        await db.query(
          `INSERT INTO wiktionary_words (language, id, key, word, reading, data, said)
           SELECT $1, * FROM unnest($2::int[], $3::text[], $4::text[], $5::text[], $6::jsonb[], $7::text[])`,
          [language, words.map((w) => w.id), words.map((w) => lookupKey(w.word, language)), words.map((w) => w.word), words.map((w) => w.reading), words.map((w) => JSON.stringify(w.senses)), words.map((w) => w.said ?? null)],
        );
        await keepForms(forms, "DO NOTHING");
        simplified.push(...forms.filter((f) => f.note === SIMPLIFIED));
        words = [];
        forms = [];
      };
      let read = 0;
      for (const row of rowsIn(file.data())) {
        const found = readRow(row, language);
        if (Array.isArray(found)) forms.push(...found, ...(code === "sh" ? found.flatMap((f) => participle(f) ?? []) : []));
        else if (found.senses.length) { words.push({ ...found, id: id++ }); if (hasIpaStress(language)) all.add(found.word); }
        if (++read % ROWS_AT_ONCE === 0) await flush();
      }
      await flush();
    }
    await keepForms(simplifiedCharacters(simplified), "(language, key, word) DO UPDATE SET note = EXCLUDED.note");
    const stressed = all.size ? [...(await stresses(language, all, log))] : [];
    for (let i = 0; i < stressed.length; i += ROWS_AT_ONCE) {
      const some = stressed.slice(i, i + ROWS_AT_ONCE);
      await db.query("UPDATE wiktionary_words w SET said = s.said FROM unnest($2::text[], $3::text[], $4::text[]) s (key, word, said) WHERE w.language = $1 AND w.key = s.key AND w.word = s.word",
        [language, some.map(([word]) => lookupKey(word, language)), some.map(([word]) => word), some.map(([, said]) => said)]);
    }
    return version;
  });
  await query("ANALYZE wiktionary_words, wiktionary_forms");
  log(`${language} dictionary ready: ${total} words`);
}

type Found = { key: string; word: string; reading: string | null; said: string | null; data: Sense[]; id: number; note: string | null };

/** Said so often that a noun spelled the same is rarely meant: 안 is "not" before it is "inside". */
const SMALL_WORDS = new Set(["pron", "det", "artic", "conj", "prep", "postp", "ptcl", "adv"]);

/** Verbs of which the same is true in all their forms: "est" is "is" before it is "east". */
const EVERYDAY_VERBS: Record<string, Set<string>> = {
  es: new Set("ser estar haber tener hacer poder decir ir ver dar saber querer".split(" ")),
  fr: new Set("être avoir faire pouvoir dire aller voir savoir vouloir devoir".split(" ")),
  de: new Set("sein haben werden können müssen wollen wissen".split(" ")),
  ko: new Set("하다 가다 오다 되다 보다 주다 있다 없다".split(" ")),
};

const RARE = /obsolete|archaic|dated|historical/;
const KOREAN_DIALECT = /Gyeongsang|Jeolla|Jeju|Hamgyong|Pyongan|Chungcheong|Gangwon|Yukjin/;
/** An entry that says no more than which form of another word it is, as "infinitive of ayudar combined with me". */
const DESCRIBES = /\b(form|infinitive|gerund|participle|imperative|indicative|subjunctive|preterite|declarative|singular|plural|degree|comparative|superlative)\b.* of /;
const isRare = (r: Found) =>
  r.data.every((s) => s.pos.length === 0 || s.pos.some((p) => ["name", "char", "suf", "pref"].includes(p)) || s.notes.some((n) => RARE.test(n))) ||
  (r.note !== null && (RARE.test(r.note) || /^alt|hangeul/.test(r.note)));

const isCapital = (s: string) => /^\p{Lu}/u.test(s);
const is = (r: Found, ...pos: string[]) => r.data.some((s) => s.pos.some((p) => pos.includes(p)));

function sharedStart(a: string, b: string): number {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return n;
}

export async function lookupWiktionary(text: string, language: string, before = ""): Promise<LookupResult[]> {
  // The first text for each key is the longest, and the one as it was written.
  const tried = new Map<string, string>();
  const attempt = (spelling: string, written = spelling) => {
    const key = lookupKey(spelling, language);
    if (!tried.has(key)) tried.set(key, written);
  };
  const verbs = verbsWithin(text, language);
  for (const c of candidates(text, language)) {
    // In Korean the ending says for certain that a verb stands before it.
    if (language === "ko") for (const [verb, written] of verbs) if (written === c) attempt(verb, written);
    attempt(c);
  }
  if (tried.size === 0) return [];
  const read = () => query<Found>(
    `SELECT key, id, word, reading, said, data, NULL AS note FROM wiktionary_words WHERE language = $1 AND key = ANY($2::text[])
     UNION ALL
     SELECT f.key, w.id, w.word, w.reading, w.said, w.data, f.note FROM wiktionary_forms f
     JOIN wiktionary_words w ON w.language = f.language AND w.key = f.word_key AND w.word = f.word WHERE f.language = $1 AND f.key = ANY($2::text[])`,
    [language, [...tried.keys()]],
  );
  let rows = await read();
  const hidden = rows.length === 0 && verbs.length > 0;
  if (hidden) {
    for (const [verb, written] of verbs) attempt(verb, written);
    rows = await read();
    if (rows.some((r) => is(r, "v"))) rows = rows.filter((r) => is(r, "v"));
  }
  const keys = [...tried.keys()];
  const written = (r: Found) => tried.get(r.key)!;
  const longest = Math.max(...rows.map((r) => [...written(r)].length));
  // The first word of a sentence has a capital whichever word it is.
  const starts = /(^|[.!?…:;"“”„«»¿¡\n\u2014\u2013-])\s*$/.test(before);
  const byKey = Map.groupBy(rows, (r) => r.key);

  /** The dictionary's own words before the forms of others, except where the form is what is nearly always meant. */
  const kindOf = (r: Found): number => {
    const rivals = byKey.get(r.key)!.filter((o) => (o.note === null) !== (r.note === null));
    const describes = (own: Found, other: Found) => own.data.every((s) => s.glosses.every((g) => DESCRIBES.test(g) && g.includes(other.word)));
    if (EVERYDAY_VERBS[language]?.has(r.word) && is(r, "v", "adj")) return 0;
    if (r.note === null) return rivals.some((o) => describes(r, o)) ? 2 : 1;
    if (rivals.some((o) => describes(o, r))) return 1;
    // "Fría" is "cold" before it is "a cold beer".
    const feminine = /feminine/.test(r.note) && is(r, "adj") && rivals.every((o) => !is(o, "adj") && o.data.length < r.data.length);
    return r.note === SIMPLIFIED || feminine ? 0 : 3;
  };
  const score = (r: Found) => {
    const form = r.note !== null;
    const text = written(r).normalize("NFC");
    const plain = withoutLearnersMarks(text, language);
    const asWritten = withoutLearnersMarks(r.word, language) === plain;
    const maybeStart = starts && isCapital(written(r));
    const otherCase = !maybeStart && (form
      // German nouns have a capital wherever they stand, and nothing else does.
      ? language === "de" && isCapital(r.word) !== isCapital(written(r))
      : !asWritten);
    return [
      // A surname that only matches when capitals are ignored is never what was meant.
      Number(form ? KOREAN_DIALECT.test(r.note!) : !asWritten && is(r, "name")),
      keys.indexOf(r.key),
      // Text that prints the stress says which of two words it is: за́мок is a castle and замо́к is a lock.
      Number(plain !== text && (form || r.said?.normalize("NFC") !== text.toLocaleLowerCase(language))),
      Number(otherCase),
      Number(isRare(r)),
      kindOf(r),
      Number(language !== "zh" && !is(r, ...(form ? ["det"] : SMALL_WORDS))),
      // Commands are listed for many verbs that hardly anybody gives them with. A pronoun is only written onto a command.
      Number(form && /imperative/.test(r.note!) !== hidden),
      form ? -sharedStart(r.key, lookupKey(r.word, language)) : 0,
      form || language === "zh" ? -r.data.length : 0,
      r.id,
    ];
  };
  const seen = new Set<number>();
  return rows
    // One Korean or Thai letter at the start of a longer word says nothing about it. A Chinese character does.
    .filter((r) => language === "zh" || longest < 2 || [...written(r)].length > 1 || !unspaced(language) || r.key !== lookupKey(written(r), language))
    .map((r) => ({ r, order: score(r) }))
    .sort((a, b) => a.order.map((n, i) => n - b.order[i]!).find((d) => d !== 0) ?? 0)
    .map(({ r }) => r)
    .filter((r) => !seen.has(r.id) && seen.add(r.id))
    .slice(0, 10)
    .map((r) => {
      const matched = written(r);
      // Someone reading simplified Chinese wants to see that spelling first.
      const simplified = r.note?.startsWith(SIMPLIFIED) ?? false;
      return {
        id: r.id,
        word: simplified ? matched : r.word,
        reading: [simplified ? r.word : null, r.reading].filter(Boolean).join(" ") || null,
        ...(r.said && { said: r.said }),
        matched,
        steps: r.note && !simplified ? [r.note.replace(/^alt-of\b.*|^alternative (Simplified|Traditional)-Chinese$/, "another spelling")] : [],
        common: false,
        senses: r.data,
      };
    });
}
