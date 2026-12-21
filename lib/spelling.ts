import { writtenWithoutSpaces } from "./languages";

/** How words of every language except Japanese are compared. No server code, so the browser can find them too. */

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
