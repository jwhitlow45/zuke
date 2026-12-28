import { isLearnersMark } from "./spelling";

/**
 * What the spelling of a word leaves out about how it is said, by language: how
 * the voice moves through a word, which vowel is stressed, or the tone of each
 * syllable. Languages that spell it, such as Spanish, or that stress the same
 * syllable of every word, such as Finnish, need none of it. Swedish, Norwegian,
 * and Slovenian would, but Wiktionary has it for one word in ten.
 */
export type AccentKind = "pitch" | "stress" | "tones";

const KINDS: Record<string, AccentKind> = {
  ja: "pitch", hr: "pitch", sr: "pitch",
  ru: "stress", uk: "stress", bg: "stress", lt: "stress", it: "stress", de: "stress", nl: "stress", ro: "stress", tl: "stress",
  zh: "tones", th: "tones", vi: "tones",
};
export const accentKind = (language: string | null | undefined): AccentKind | null => (language && Object.hasOwn(KINDS, language) ? KINDS[language]! : null);
export const ACCENT_LABELS: Record<AccentKind, string> = { pitch: "Pitch accent", stress: "Stress", tones: "Tones" };

/** Where dictionaries print marks that everyday writing leaves out: сло́во, vòda, vanduõ. */
export const HAS_MARKS = new Set(["ru", "uk", "bg", "lt", "hr", "sr"]);

/** Put after a letter that is stressed, in languages without marks of their own. It is drawn as a line and never shown as a letter. */
export const UNDER = "\u0331";

/** `mark` for a letter that carries a mark, `under` for one that gets a line. */
export type Letter = { text: string; mark?: true; under?: true };

/** Every letter of a word as `said` has it. */
export const eachLetter = (said: string, language: string): Letter[] =>
  [...said.normalize("NFC").matchAll(/\P{M}\p{M}*/gu)].map(([cluster]) => {
    const text = cluster.replace(UNDER, "");
    return cluster.includes(UNDER) ? { text, under: true } : isLearnersMark(text, language) ? { text, mark: true } : { text };
  });

/** The same in pieces that are drawn alike. */
export function lettersOf(said: string, language: string): Letter[] {
  const pieces: Letter[] = [];
  for (const letter of eachLetter(said, language)) {
    const last = pieces.at(-1);
    if (last && last.under === letter.under && last.mark === letter.mark) last.text += letter.text;
    else pieces.push(letter);
  }
  return pieces;
}
