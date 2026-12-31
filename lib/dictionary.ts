import type { Conjugation } from "./conjugationForms";
import { conjugationTables, type Table } from "./conjugationTable";
import { one } from "./db";
import { lookupJapanese } from "./japaneseLookup";
import { JAPANESE_LOADER, loadJapaneseDictionary } from "./jmdict";
import type { Read } from "./namesInText";
import { loadWiktionary, lookupWiktionary, wiktionaryLoader } from "./wiktionary";

/** `limits` say where the meaning holds, such as "Kansai dialect". They belong with it wherever it is written, unlike the notes. */
export type Sense = { pos: string[]; notes: string[]; glosses: string[]; limits?: string[] };

/** A word of a phrase as it is written there, its dictionary form, how it was made from that, and what it means there. */
export type Part = { text: string; word: string; steps: string[]; gloss: string; tapped: boolean };

/** What a lookup in any language answers with. */
export type LookupResult = {
  id: number;
  /** The dictionary form. */
  word: string;
  reading: string | null;
  /** After which sound of the reading the voice falls, or of the word when it is in kana, and 0 when it does not. Missing where that is not certain. See lib/pitch.ts. */
  pitch?: Record<string, number>;
  /** The word with its stress or its accent, in the languages whose dictionaries say so. See lib/accents.ts. */
  said?: string;
  /** Its spellings that are not shown because hardly anybody uses them. It may have been saved as one before. */
  unshown?: string[];
  /** The part of the text that matched. */
  matched: string;
  /** How many characters before the tapped point it begins, as the line is written. None when missing. */
  back?: number;
  /** How the matched form was made, such as ["causative", "past"]. */
  steps: string[];
  /** The same, explained piece by piece. Japanese only, and missing where it is not certain. */
  conjugation?: Conjugation | null;
  /** Its everyday forms, for a word that has any. Japanese only. */
  forms?: Table[];
  common: boolean;
  senses: Sense[];
  /** How many of the first senses are what the word means where it was tapped. Japanese particles only, and missing where the sentence does not settle it. */
  fitting?: number;
  /** What a phrase is made of. Japanese only, and missing where one of its words is not certain. */
  parts?: Part[];
};

export async function loadDictionary(language: string, log: (message: string) => void): Promise<void> {
  await (language === "ja" ? loadJapaneseDictionary(log) : loadWiktionary(language, log));
}

/** A name, as far as kuromoji can tell, and how it is read where that is known. */
export type Name = Pick<LookupResult, "matched" | "back"> & Partial<Read>;
/** `name` comes alone when the dictionary has nothing on it, and with results when they may be what was meant after all. */
export type Lookup = { results: LookupResult[]; name?: Name };

/**
 * Looks up the word at the start of `text`, whatever follows it. `before` is
 * the line up to there: in Japanese a tap can land in the middle of a word, on
 * the わ of 使わない, and the word is looked up from where it begins. In a
 * phrase, such as どうしたの, any tap finds the phrase first and then the word.
 */
export async function lookupAt(text: string, before: string, language: string): Promise<Lookup> {
  if (language !== "ja") return { results: await lookupWiktionary(text, language, before) };
  const { results, name } = await lookupJapanese(text, before);
  return { ...(name && { name }), results: results.map((r) => ({ ...r, forms: conjugationTables(r.word, r.reading, [...new Set(r.senses.flatMap((s) => s.pos))], r.senses[0]?.glosses[0] ?? "") })) };
}

export const lookup = async (text: string, language: string): Promise<LookupResult[]> => (await lookupAt(text, "", language)).results;

export async function dictionaryReady(language: string): Promise<boolean> {
  return (await one("SELECT 1 FROM dictionary_versions WHERE language = $1", [language])) !== null;
}

/** The dictionary was loaded by an older version of Zuke, which kept less of it. */
export async function dictionaryOutdated(language: string): Promise<boolean> {
  return (await one("SELECT 1 FROM dictionary_versions WHERE language = $1 AND loader < $2", [language, language === "ja" ? JAPANESE_LOADER : wiktionaryLoader(language)])) !== null;
}
