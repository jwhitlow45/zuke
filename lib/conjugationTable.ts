/**
 * Every everyday form of a Japanese word, for a table of them. Follows the same
 * rules as the explanation of a single form in lib/conjugation.ts. What nobody
 * says is left out, since a table is taken for a list of what can be said.
 */
import { follow, kindOf, type Kind, type Rule } from "./conjugation";
import { aboutOneForm, type Form, type Irregular } from "./conjugationForms";

export type Cell = {
  text: string;
  /** Where the ending begins, after what the word's forms have in common. */
  from: number;
  note?: Irregular;
  /** The names of the forms put on, one after another, to tell the form in the text by. */
  path: string;
  /** How the 来 in it is read, which is all that changes about it. */
  kuru?: "く" | "き" | "こ";
};
export type Row = { name: string; plain: Cell[]; negative: Cell[] };
export type Table = { kind: "verb" | "する" | "な" | "い"; rows: Row[]; notes: Irregular[] };

/** A row's name and the ways to its two sides. Two ways to one side are shown one under the other. */
type Plan = [name: string, plain: Form[][], negative: Form[][]];

const VERB: Plan[] = [
  ["present", [[]], [["negative"]]],
  ["polite", [["polite"]], [["polite", "negative"]]],
  ["past", [["past"]], [["negative", "past"]]],
  ["polite past", [["polite", "past"]], [["polite", "negative", "past"]]],
  ["te form", [["te"]], [["negative", "te"], ["negative", "naide"]]],
  ["ongoing", [["te", "ongoing"]], [["te", "ongoing", "negative"]]],
  ["want to", [["want-to"]], [["want-to", "negative"]]],
  ["potential", [["potential"]], [["potential", "negative"]]],
  ["passive", [["passive"]], [["passive", "negative"]]],
  ["causative", [["causative"]], [["causative", "negative"]]],
  ["causative passive", [["causative-short", "passive"], ["causative", "passive"]], [["causative-short", "passive", "negative"], ["causative", "passive", "negative"]]],
  ["volitional", [["volitional"]], []],
  ["command", [["command"]], [["prohibition"]]],
  ["if", [["if"]], [["negative", "if"]]],
  ["if, when", [["tara"]], [["negative", "tara"]]],
  ["tari form", [["tari"]], [["negative", "tari"]]],
];
const I_ADJECTIVE: Plan[] = [
  ["present", [[]], [["negative"]]],
  ["polite", [["polite"]], [["negative", "polite"]]],
  ["past", [["past"]], [["negative", "past"]]],
  ["polite past", [["past", "polite"]], [["negative", "past", "polite"]]],
  ["te form", [["te"]], [["negative", "te"]]],
  ["adverb form", [["adverb"]], []],
  ["if", [["if"]], [["negative", "if"]]],
  ["if, when", [["tara"]], [["negative", "tara"]]],
  ["tari form", [["tari"]], [["negative", "tari"]]],
  ["noun form", [["noun"]], []],
  ["looks", [["looks-adj"]], [["negative", "looks-adj"]]],
  ["too much", [["too-much"]], []],
];
const NA_ADJECTIVE: Plan[] = [
  ["present", [["copula"]], [["copula", "negative"]]],
  ["polite", [["copula", "polite"]], [["copula", "negative", "polite"]]],
  ["past", [["copula", "past"]], [["copula", "negative", "past"]]],
  ["polite past", [["copula", "polite", "past"]], [["copula", "negative", "past", "polite"]]],
  ["te form", [["copula", "te"]], [["copula", "negative", "te"]]],
  ["before a noun", [["before-noun"]], [["copula", "negative"]]],
  ["adverb form", [["adverb"]], []],
  ["if", [["copula", "if"]], [["copula", "negative", "if"]]],
  ["if, when", [["copula", "tara"]], [["copula", "negative", "tara"]]],
  ["tari form", [["copula", "tari"]], [["copula", "negative", "tari"]]],
  ["looks", [["looks-adj"]], []],
];

/** Forms of a word nobody makes, though the rules would. */
const NEVER: [words: string, rows: string[]][] = [
  // Already mean being able to, or happen without anyone wanting them to.
  ["できる 出来る 見える 聞こえる 聞える", ["want to", "potential", "passive", "causative", "causative passive", "volitional", "command"]],
  ["わかる 分かる 解る 判る", ["potential", "passive", "causative passive"]],
  ["いる 居る", ["ongoing"]],
  ["ある 有る 在る", ["ongoing", "volitional", "command"]],
  ["要る", ["ongoing", "want to", "potential", "passive", "causative", "causative passive", "volitional", "command"]],
  // For others, never for the one who speaks.
  ["くれる 呉れる", ["want to", "potential", "passive", "causative", "causative passive", "volitional"]],
  // かわいそう is pitiful, a word of its own.
  ["かわいい 可愛い", ["looks"]],
];
const ABLE = NEVER[0]![1];
/** Respectful verbs, which no one uses of what they want or can do themselves. */
const RESPECTFUL = ["want to", "potential", "passive", "causative", "causative passive", "volitional"];

/** As good a way to say it as the one beside it here, only quicker. */
const CASUAL: Irregular[] = ["ra-dropped", "n"];

const PLANS: Record<Table["kind"], Plan[]> = { verb: VERB, する: VERB, な: NA_ADJECTIVE, い: I_ADJECTIVE };
const kindOfTable = (pos: string, kind: Kind): Table["kind"] | null =>
  kind === "noun" ? (pos === "vs" ? "する" : null) : kind === "na" || kind === "da" ? "な" : ["adj-i", "ii", "nai", "tai"].includes(kind) ? "い" : kind.startsWith("v") ? "verb" : null;

/** The tables of an entry. Two for a word such as 心配, both a verb with する and an adjective with な. */
export function conjugationTables(term: string, reading: string | null, partsOfSpeech: string[], meaning: string): Table[] {
  const tables: Table[] = [];
  for (const pos of partsOfSpeech) {
    const kind = kindOf(pos, term);
    const table = kind && kindOfTable(pos, kind);
    if (!table || tables.some((t) => t.kind === table)) continue;
    // する in kanji, which nobody writes.
    if (term.endsWith("為る")) continue;
    const word = table === "する" ? `${term}する` : term;
    const rows = rowsOf(word, table === "する" ? "vs" : kind, PLANS[table], neverSaid(term, kind, meaning), (reading ?? term).split("、")[0]!);
    if (rows.length > 1) tables.push({ kind: table, rows, notes: notesOf(rows) });
  }
  return tables;
}

function neverSaid(term: string, kind: Kind, meaning: string): string[] {
  if (kind === "v5aru") return RESPECTFUL;
  // 要る in kana, not the 居る written the same.
  if (kind === "v5r" && term === "いる") return neverSaid("要る", kind, meaning);
  // 書ける and the like have entries of their own.
  if (kind === "v1" && /^(to be able to|can) /.test(meaning)) return ABLE;
  if (term === "たい" || term === "らしい") return ["noun form", "looks", "too much"];
  return NEVER.find(([words]) => words.split(" ").includes(term))?.[1] ?? [];
}

function rowsOf(term: string, kind: Kind, plans: Plan[], never: string[], reading: string): Row[] {
  const fits = (r: Rule, at: Kind, word: string) => {
    if (r.note && CASUAL.includes(r.note)) return false;
    if (at === "ii" && word.endsWith("いい") && r.cut) return r.cut === "いい";
    if (at === "v1-s" && r.form === "command") return r.note === "kureru";
    if (at === "nai" && r.form === "looks-adj") return r.add === "さそう";
    if (at !== "vs-s") return true;
    // 達しない and 要しない, but 愛さない and 訳せる, which go the way of 愛す.
    const like = /[っんう]する$/.test(reading) ? "する" : "す";
    if (r.form === "negative") return r.sound === (like === "する" ? "し" : "さ");
    if (r.form === "potential") return like === "す" && r.add === "せる";
    if (r.form === "passive") return r.sound === (/っする$/.test(reading) || /[課科]する$/.test(word) ? "せ" : "さ");
    return true;
  };
  const cell = (forms: Form[]): Cell | null => {
    // だ comes with its endings already.
    const path = kind === "da" && forms[0] === "copula" ? forms.slice(1) : forms;
    // What する cannot do itself, できる does for it.
    if (kind === "vs" && path[0] === "potential") {
      const rest = follow("できる", "potential", path.slice(1), fits);
      return rest && { text: term.replace(/を?する$/, (own) => (own.length > 2 ? "が" : "")) + (rest.at(-1)?.text ?? "できる"), from: 0, path: path.join(" "), note: "dekiru" };
    }
    // For ある, なくて alone.
    if (kind === "v5r-i" && path[1] === "naide") return null;
    // 話さす and 食べさす have no passive that anyone uses.
    if (path[0] === "causative-short" && (!kind.startsWith("v5") || kind === "v5s")) return null;
    const steps = follow(term, kind, path, fits) ?? follow(term, kind, path.map((f, i) => (i === 0 && (f === "potential" || f === "passive") ? "passive-potential" : f)), fits);
    if (!steps) return null;
    const note = steps.find((s) => s.note)?.note;
    return { text: steps.at(-1)?.text ?? term, from: 0, path: steps.map((s) => s.form).join(" "), ...(note && { note }), ...(kind === "vk" && term.endsWith("来る") && { kuru: note === "kuru-ko" ? "こ" : note === "kuru-ki" ? "き" : "く" }) };
  };
  const cells = (ways: Form[][]) => ways.map(cell).filter((c) => c !== null);
  // なくない is a question, not a negative.
  const noNegative = kind === "nai" && /(^|[がもはのにで])(ない|無い)$/.test(term);
  // つまらなそう, but 申し訳なさそう. Which of the two it is depends on the word.
  const unsure = kind === "nai" && !noNegative ? ["looks", "too much"] : [];
  const rows = plans.filter(([name]) => !never.includes(name) && !unsure.includes(name))
    .map(([name, plain, negative]): Row => ({ name, plain: cells(plain), negative: noNegative ? [] : cells(negative) }))
    .filter((r) => r.plain.length > 0);
  // Without the odd ones out. The ない of ある has nothing in common with the others.
  const usual = rows.flatMap((r) => [...r.plain, ...r.negative]).filter((c) => !c.note || !aboutOneForm(c.note));
  const stem = usual.reduce((a, c) => a.slice(0, shared(a, c.text)), term);
  for (const c of rows.flatMap((r) => [...r.plain, ...r.negative])) c.from = shared(stem, c.text);
  return rows;
}

function shared(a: string, b: string): number {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return n;
}

function notesOf(rows: Row[]): Irregular[] {
  const notes = [...new Set(rows.flatMap((r) => [...r.plain, ...r.negative].flatMap((c) => c.note ?? [])))];
  // What each 来 is read as stands above it.
  return [...new Set(notes.map((n) => (n === "kuru-ko" || n === "kuru-ki" ? "suru" : n)))];
}
