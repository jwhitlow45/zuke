import { cut, withoutTags } from "../cut";
import { withoutForm } from "../wordForm";
import type { Note, Templates } from "./ankiApi";
import type { LearnedCard } from "./types";

/** What is in the fields of an Anki note, what its templates show of that, and where something can be added to it. */

export type Field = { name: string; value: string };

/** The value of each field in order, and which has which name. */
export const inOrder = (note: Pick<Note, "fields">): Field[] => Object.entries(note.fields).sort((a, b) => a[1].order - b[1].order).map(([name, { value }]) => ({ name, value }));

export const textOf = (note: Note): LearnedCard => ({ card: String(note.noteId), kind: note.modelName, fields: inOrder(note).map((f) => withoutForm(f.value)) });

const FIELD = /\{\{([^{}]*)\}\}/g;

/** Every field a template mentions, also in a condition: filling one that decides whether there is a question would make a new card. */
const mentioned = (template: string) => new Set([...template.matchAll(FIELD)].map((m) => m[1]!.replace(/^[#^/]/, "").split(":").at(-1)!.trim()));

/** What a template puts in for each field it shows, in order, as it is written there: with its filters. `filled` counts as a field that has something in it. */
export function filledIn(text: string, values: Map<string, string>, filled?: string): string[] {
  const isFilled = (name: string) => name === filled || Boolean(withoutTags((values.get(name) ?? "").replaceAll("<img", "img")).replace(/&nbsp;/g, "").trim());
  // The conditions around a field, from the outside in, and how many of them do not hold.
  const around: { name: string; holds: boolean }[] = [], found: string[] = [];
  let hidden = 0;
  for (const [, inside] of text.matchAll(FIELD)) {
    const field = inside!.trim(), sign = field[0]!, name = field.slice(1).trim();
    if (sign === "#" || sign === "^") {
      const holds = (sign === "#") === isFilled(name);
      around.push({ name, holds });
      if (!holds) hidden++;
    } else if (sign === "/") {
      if (around.at(-1)?.name === name && !around.pop()!.holds) hidden--;
    } else if (!hidden && field) found.push(field);
  }
  return found;
}

/** The fields an answer shows as they are, once `filled` is no longer empty. */
export function shown(back: string, values: Map<string, string>, filled: string): Set<string> {
  // Text inside of a tag or a script is not text on the card.
  const text = withoutTags(cut(cut(cut(back, /<!--/, /-->/), /<script\b/, /<\/script>/), /<style\b/, /<\/style>/));
  return new Set(filledIn(text, values, filled).map((field) => field.replace(/^furigana:/, "").trim()).filter((field) => !field.includes(":")));
}

/** The name of a field in words: "WordReading" and "word_reading" are "Word Reading" and "word reading". */
export const plainName = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ").trim();
const WORD_AUDIO = /^(((target )?word|vocab(ulary)?|expression|term|kanji|hanzi|front|key) )?(audio|sound|pronunciation( audio)?|recording|voice)$/i;
const MEANING = /^(meaning|((main|primary) )?definitions?|glossary|english|translation|(word|vocab(ulary)?) (meaning|translation)|back|answer)$/i;
/** Good places, best first. Beside the reading, the recording comes before one of the sentence. */
const PLACES = [/^((word|expression|vocab(ulary)?) )?(reading|kana|furigana|pinyin|romanization|pronunciation)$/i, MEANING];
const NO_PLACE = /sentence|context|example|source|link|url|sort|index|frequency|tags?$|picture|image|photo|screenshot|video|audio|sound/i;

/** The fields that only an answer shows. */
function answers(templates: Templates, fields: Field[]): Field[] {
  const values = new Map(fields.map((f) => [f.name, f.value])), sides = Object.values(templates);
  const asked = new Set(sides.flatMap((t) => [...mentioned(t.Front)]));
  return fields.filter((f) => !asked.has(f.name) && sides.some((t) => shown(t.Back, values, f.name).has(f.name)));
}

/** Where more about the word can go without giving the answer away: with the meaning, or else with notes. */
export function placeForText(templates: Templates, fields: Field[]): string | null {
  const free = answers(templates, fields);
  return [MEANING, /^(notes?|extra|(additional|more|misc) ?info(rmation)?|info(rmation)?|comments?|explanation|grammar)$/i].map((p) => free.find((f) => p.test(plainName(f.name)))).find(Boolean)?.name ?? null;
}

/** Where a recording can go without anybody hearing it before the answer. Null when there is no such place. */
export function placeFor(templates: Templates, fields: Field[]): string | null {
  const free = answers(templates, fields);
  return (
    free.find((f) => WORD_AUDIO.test(plainName(f.name)) && !f.value.trim()) ??
    PLACES.map((p) => free.find((f) => p.test(plainName(f.name)))).find(Boolean) ??
    free.find((f) => !NO_PLACE.test(plainName(f.name)))
  )?.name ?? null;
}
