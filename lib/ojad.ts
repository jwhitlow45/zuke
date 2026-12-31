import type { Say } from "./cardWords";
import { toHiragana } from "./japanese";
import type { JapaneseEntry } from "./jmdict";

/**
 * The University of Tokyo's accent dictionary, OJAD, where two professional
 * speakers say every form of a few thousand verbs and adjectives. It is there
 * for learning and research, and not for anything commercial.
 */

export const OJAD = "https://www.gavo.t.u-tokyo.ac.jp/ojad";
/** Looked for by its reading, which finds that reading and nothing longer. */
export const ojadPage = (reading: string) => `${OJAD}/search/index/word:${encodeURIComponent(reading)}/limit:100`;

type Said = { kana: string; id: string; fall: number };
export type OjadRow = { word: string; forms: Record<Say["form"], Said[]> };

const CELLS: Record<Say["form"], string> = { "": "katsuyo_jisho_js", masu: "katsuyo_masu_js" };

/** Each way of saying one form, with its number and after which sound the voice falls. */
function readCell(row: string, name: string): Said[] {
  const cell = new RegExp(`<td class="[^"]*\\b${name}\\b[^"]*">(.*?)</td>`, "s").exec(row)?.[1] ?? "";
  return cell.split('<div class="katsuyo_proc">').slice(1).flatMap((way) => {
    const id = /id="(\d+_\d+_\d+)_(?:fe)?male"/.exec(way)?.[1];
    const sounds = [...way.matchAll(/<span class="([^"]*\bmola_[^"]*)">(.*?)(?=<span class="[^"]*\bmola_|$)/gs)];
    const kana = [...way.matchAll(/class="char">([^<]*)</g)].map((m) => m[1]).join("");
    return id ? [{ kana, id, fall: sounds.findIndex((s) => s[1]!.includes("accent_top")) + 1 }] : [];
  });
}

/** The rows of a page of results. Throws for any other page, such as one about maintenance, which says nothing about what is there. */
export function readOjad(page: string): OjadRow[] {
  if (!page.includes('id="search_wrapper"')) throw new Error("OJAD did not answer with a page of results.");
  return [...page.matchAll(/<tr id="word_\d+">(.*?)<\/tr>/gs)].map(([, row]) => ({
    word: (/class="midashi_word">(.*?)</s.exec(row!)?.[1] ?? "").split("・")[0]!.trim(),
    forms: { "": readCell(row!, CELLS[""]), masu: readCell(row!, CELLS.masu) },
  }));
}

const partsOf = ({ data }: JapaneseEntry) => data.senses.flatMap((s) => s.pos);
export const inflects = (entry: JapaneseEntry) => partsOf(entry).some((p) => /^(v\d|vk|vs-|adj-i)/.test(p));
/** Whether to look there at all. Nouns are listed too, but only with their accent. */
export const isInflected = (say: Say, entry: JapaneseEntry) => inflects(entry) || (say.word.endsWith("する") && partsOf(entry).includes("vs"));

/**
 * The recording that says this, or null. Both the spelling and the reading have
 * to be those of the word. `alone` says that a row in kana can only be this word.
 */
export function chooseOjad(rows: OjadRow[], say: Say, { data }: JapaneseEntry, alone: boolean): string | null {
  const suru = say.word.endsWith("する") && !data.kanji.includes(say.word) && !data.kana.includes(say.word) ? "する" : "";
  const spelled = new Set([...data.kanji.map((k) => k + suru), ...(alone || !data.kanji.length ? data.kana.map((k) => k + suru) : [])]);
  const plain = toHiragana(say.reading);
  const read = rows.filter((r) => r.forms[""].some((s) => toHiragana(s.kana) === plain));
  // 読む and 詠む are one entry of the dictionary and two rows there. The one spelled as on the card goes first.
  const row = [say.word, ...spelled].flatMap((s) => (spelled.has(s) ? read.filter((r) => r.word === s) : []))[0];
  if (!row) return null;
  const ways = row.forms[say.form].filter((s) => (say.form ? toHiragana(s.kana).endsWith("ます") : toHiragana(s.kana) === plain));
  // Some words are said with either of two melodies. The one shown in the dictionary goes first, where it is known.
  const fall = data.pitch?.[suru ? "" : say.reading];
  return ((say.form ? undefined : ways.find((s) => s.fall === fall)) ?? ways[0])?.id ?? null;
}

/** The dictionary form by the man and the polite one by the woman, since his ます is said with a full u, which nobody does in speech. */
export const ojadSound = (id: string, form: Say["form"]) => {
  const voice = form === "masu" ? "female" : "male";
  return `${OJAD}/sound4/mp3/${voice}/${String(Math.floor(Number(id.split("_")[0]) / 100)).padStart(3, "0")}/${id}_${voice}.mp3`;
};
