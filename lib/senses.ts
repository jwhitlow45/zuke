import type { Sense } from "./dictionary";

/** Names for the codes dictionaries use, wherever a meaning is shown. */

const POS: Record<string, string> = {
  // JMdict, for Japanese.
  n: "noun", pn: "pronoun", "adj-i": "い\u00a0adjective", "adj-na": "な\u00a0adjective", "adj-no": "の\u00a0adjective", adv: "adverb", prt: "particle", conj: "conjunction", int: "interjection", exp: "expression", vs: "す\u2060る\u00a0verb", ctr: "counter", aux: "auxiliary", "aux-v": "auxiliary verb", pref: "prefix", suf: "suffix", num: "number", vt: "transitive", vi: "intransitive", vk: "irregular verb", cop: "copula",
  // Wiktionary, for the rest.
  v: "verb", vr: "reflexive", vdt: "takes two objects", adj: "adjective", name: "name", pron: "pronoun", det: "determiner", artic: "article", prep: "preposition", postp: "postposition", intj: "interjection", counter: "counter",
  phrase: "phrase", idio: "idiom", prov: "proverb", char: "character", masc: "masculine", fem: "feminine", neut: "neuter", common: "common gender", pl: "plural", animate: "animate", inanim: "inanimate", impf: "imperfective", pf: "perfective", contr: "contraction", abbv: "abbreviation",
};
const posName = (p: string) => POS[p] ?? (p.startsWith("v1") ? "ichidan verb" : p.startsWith("v5") ? "godan verb" : p.startsWith("vs-") ? "irregular verb" : null);
const NOTES: Record<string, string> = { uk: "usually written in kana", col: "colloquial", sl: "slang", arch: "archaic", hon: "honorific", hum: "humble", pol: "polite", vulg: "vulgar", derog: "derogatory", abbr: "abbreviation", fam: "familiar", fem: "feminine", male: "masculine", dated: "dated", form: "formal", obs: "obsolete", rare: "rare", "on-mim": "onomatopoeia", id: "idiom", net: "internet slang", "net-sl": "internet slang", "m-sl": "manga slang", chn: "children's language", hist: "historical", poet: "poetic", joc: "humorous", euph: "euphemism", sens: "can offend" };

/** What to say about one meaning: the kind of word it is, and how it is used. A code nobody named is left out, and a longer note is words already. */
export const senseLabels = (sense: Pick<Sense, "pos" | "notes" | "limits">): string[] =>
  [...new Set([...sense.pos.map(posName), ...(sense.limits ?? []), ...sense.notes.map((n) => NOTES[n] ?? (n.length > 6 ? n.replace(/\S(?=[～〜])/g, "$&\u2060") : null))])].filter((label): label is string => Boolean(label));

/** What goes on a card: the first few meanings, one on each line. */
export const cardMeaning = (senses: Pick<Sense, "glosses" | "limits">[]): string =>
  senses.slice(0, 3).map((s) => s.glosses.join("; ") + (s.limits?.length ? ` (${s.limits.join(", ")})` : "")).join("\n");
