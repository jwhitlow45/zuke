import { writtenWithoutSpaces } from "./languages";

/** How words of every language except Japanese are compared. No server code, so the browser can find them too. */

/** Marks that dictionaries print and everyday writing leaves out, such as Russian stress, Arabic vowels, and Croatian tone. */
const LEARNERS_MARKS: Record<string, RegExp> = {
  ru: /[\u0300\u0301]/g, uk: /[\u0300\u0301]/g, bg: /[\u0300\u0301]/g, mn: /\u0301/g,
  ar: /[\u064B-\u0652\u0670]/g, fa: /[\u064B-\u0652\u0670]/g, ur: /[\u064B-\u0652\u0670]/g, he: /[\u0591-\u05C7]/g,
  hr: /(?<=[aeiour])[\u0300\u0301\u0304\u030F\u0311]+/gi, sr: /(?<=[aeiourаеиоур])[\u0300\u0301\u0304\u030F\u0311]+/gi, sl: /(?<=[aeiour])[\u0300-\u0302\u030F\u0311\u0323]+/gi,
  la: /[\u0304\u0306]/g, lt: /[\u0300\u0301\u0303]/g,
};

/** A spelling as everyday writing has it. */
export function withoutLearnersMarks(text: string, language: string): string {
  const marks = LEARNERS_MARKS[language];
  // Taken apart only to remove marks, so that é stays one letter everywhere else.
  return (marks ? text.normalize("NFD").replace(marks, "") : text).normalize("NFC");
}

/** The form of a spelling that is compared when looking something up. */
export const lookupKey = (text: string, language: string): string =>
  // Turkish has two letters i, and lowercasing them the English way mixes them up.
  withoutLearnersMarks(text, language).toLocaleLowerCase(language).replace(/[’ʼ]/g, "'").trim();

/** Whether a letter has one of them. */
export const isLearnersMark = (letter: string, language: string) => language in LEARNERS_MARKS && lookupKey(letter, language) !== letter.normalize("NFC").toLocaleLowerCase(language);

/** Small words written onto the front of the next one. Tried only when nothing else matches. */
const ATTACHED: Record<string, RegExp> = {
  ar: /^(?:[وف])?(?:[بكل])?(?:ال)?(?=.{2})/u,
  he: /^[והבלמשכ]{1,2}(?=.{2})/u,
};

/**
 * Where a word may end before the next space. Korean has spaces, but writes
 * particles onto the end of the word before them.
 */
export const unspaced = (language: string) => writtenWithoutSpaces(language) || language === "ko";

const LONGEST_RUN = 12;
const LONGEST_PHRASE = 5;

/** Spanish verbs with two pronouns written onto the end. With one, they are in the dictionary as they are. */
const TWO_PRONOUNS = /^(.{2,}?)((?:me|te|se|nos|os)l[aeo]s?)$/iu;
const withoutAccent = (s: string) => s.replace(/[áéíóú]/g, (c) => c.normalize("NFD")[0]!);

/** How Korean verb endings begin that the dictionary leaves out, and that nothing but a verb takes. */
const KOREAN_ENDING = /^[네지잖겠거러려냐니자더던게기든습세시셨]/u;

/**
 * Verbs hidden by what is written onto their end, each with the part of the text
 * that is looked at: dímelo is decir, dis-moi is dire, and 오네요 is 오다.
 */
export function verbsWithin(text: string, language: string): [verb: string, written: string][] {
  const start = text.normalize("NFC").trimStart();
  if (language === "ko") return candidates(start, language).filter((c) => KOREAN_ENDING.test(start.slice(c.length))).map((c) => [`${c}다`, c]);
  const first = /^[\p{L}\p{M}\p{N}'’-]+/u.exec(start)?.[0] ?? "";
  const [, beforeHyphen] = /^([^-]+)-/.exec(first) ?? [];
  if (beforeHyphen) return [[beforeHyphen, beforeHyphen]];
  const [, verb, pronouns] = (language === "es" && TWO_PRONOUNS.exec(first)) || [];
  if (!verb) return [];
  // The accent is only there because the word got longer: di, dímelo.
  const withOne = verb + pronouns!.replace(/l[aeo]s?$/, "");
  return [withOne, withoutAccent(withOne), verb, withoutAccent(verb)].map((c) => [c, first]);
}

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
  // Nothing is left of a mark that stands alone, as in French: "Tu as faim ?"
  const usable = words.slice(0, stop < 0 ? undefined : stop + 1).filter(Boolean);
  const found = usable.map((_, i) => usable.slice(0, usable.length - i).join(" "));
  const first = usable[0] ?? "";
  // French and Italian join small words with an apostrophe: l'homme, dell'acqua.
  const parts = first.split(/['’]/);
  if (parts.length > 1) found.push(parts.at(-1)!, `${parts[0]}'`);
  const attached = ATTACHED[language];
  if (attached) found.push(first.replace(attached, ""));
  return [...new Set(found.filter(Boolean))];
}
