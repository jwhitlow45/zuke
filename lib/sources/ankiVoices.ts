import { cut, withoutTags } from "../cut";
import { withoutForm } from "../wordForm";
import type { CardText, Connection, Deck, Voices } from "./types";

/**
 * Recordings of words on Anki notes that are there already. Only the text of
 * one field changes. A new field or another template would make Anki give up the
 * changes of every other device at the next sync, so a note without a good
 * place for sound is left as it is.
 */

export type Note = { noteId?: number; modelName: string; fields: Record<string, { value: string; order: number }>; cards?: number[] };
export type Templates = Record<string, { Front: string; Back: string }>;
export type Call = <T>(c: Connection, action: string, params?: Record<string, unknown>) => Promise<T>;

const OURS = /\[sound:zuke-said-[0-9a-f]+\.mp3\]/;
/** With the space that was put before it. */
const OURS_ALL = /(?: |&nbsp;)?\[sound:(zuke-said-[0-9a-f]+\.mp3)\]/g;
/** A sentence that was saved with a word. */
const SENTENCE_FILE = /\[sound:zuke-[0-9a-f]{8}-[0-9a-f-]{27}\.mp3\]/g;
const SENTENCE_FIELD = /sentence|context|example/i;

/** The value of each field in order, and which has which name. */
export const inOrder = (note: Note) => Object.entries(note.fields).sort((a, b) => a[1].order - b[1].order).map(([name, { value }]) => ({ name, value }));

function readNote(note: Note): CardText {
  const fields = inOrder(note);
  const ours = fields.some((f) => OURS.test(f.value));
  return {
    card: String(note.noteId), kind: note.modelName, fields: fields.map((f) => withoutForm(f.value)), ours, count: note.cards?.length ?? 1,
    spoken: ours || fields.some((f) => !SENTENCE_FIELD.test(f.name) && /\[sound:|<audio\b/i.test(f.value.replace(SENTENCE_FILE, ""))),
  };
}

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

const plain = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ").trim();
const WORD_AUDIO = /^(((target )?word|vocab(ulary)?|expression|term|kanji|hanzi|front|key) )?(audio|sound|pronunciation( audio)?|recording|voice)$/i;
const MEANING = /^(meaning|((main|primary) )?definitions?|glossary|english|translation|(word|vocab(ulary)?) (meaning|translation)|back|answer)$/i;
/** Good places, best first. Beside the reading, the recording comes before one of the sentence. */
const PLACES = [/^((word|expression|vocab(ulary)?) )?(reading|kana|furigana|pinyin|romanization|pronunciation)$/i, MEANING];
const NO_PLACE = /sentence|context|example|source|link|url|sort|index|frequency|tags?$|picture|image|photo|screenshot|video|audio|sound/i;

type Field = { name: string; value: string };

/** The fields that only an answer shows. */
function answers(templates: Templates, fields: Field[]): Field[] {
  const values = new Map(fields.map((f) => [f.name, f.value])), sides = Object.values(templates);
  const asked = new Set(sides.flatMap((t) => [...mentioned(t.Front)]));
  return fields.filter((f) => !asked.has(f.name) && sides.some((t) => shown(t.Back, values, f.name).has(f.name)));
}

/** Where more about the word can go without giving the answer away: with the meaning, or else with notes. */
export function placeForText(templates: Templates, fields: Field[]): string | null {
  const free = answers(templates, fields);
  return [MEANING, /^(notes?|extra|(additional|more|misc) ?info(rmation)?|info(rmation)?|comments?|explanation|grammar)$/i].map((p) => free.find((f) => p.test(plain(f.name)))).find(Boolean)?.name ?? null;
}

/** Where a recording can go without anybody hearing it before the answer. Null when there is no such place. */
export function placeFor(templates: Templates, fields: Field[]): string | null {
  const free = answers(templates, fields);
  return (
    free.find((f) => WORD_AUDIO.test(plain(f.name)) && !f.value.trim()) ??
    PLACES.map((p) => free.find((f) => p.test(plain(f.name)))).find(Boolean) ??
    free.find((f) => !NO_PLACE.test(plain(f.name)))
  )?.name ?? null;
}

const AT_ONCE = 250;
const pages = <T>(list: T[]) => Array.from({ length: Math.ceil(list.length / AT_ONCE) }, (_, i) => list.slice(i * AT_ONCE, (i + 1) * AT_ONCE));

export function ankiVoices(call: Call, inDeck: (deck: string) => string): Voices {
  const notes = async (c: Connection, cards: string[]) => {
    const found: Note[] = [];
    // Those that were deleted come back empty.
    for (const page of pages(cards)) found.push(...(await call<Note[]>(c, "notesInfo", { notes: page.map(Number) })).filter((n) => n?.noteId));
    return found;
  };
  const inside = ({ name }: Deck) => `${inDeck(name)} -${inDeck(name).replace(/"$/, '::*"')}`;
  const find = async (c: Connection, query: string) => [...new Set(await call<number[]>(c, "findNotes", { query }))].map(String);

  return {
    minutes: 10,
    cards: async (c, deck) => (await find(c, inside(deck))).map((card) => ({ card })),
    edited: (c, deck) => find(c, `${inside(deck)} edited:2`),
    read: async (c, cards) => (await notes(c, cards)).map(readNote),

    async whereabouts(c, cards, decks) {
      const there = new Map((await notes(c, cards)).flatMap((n) => (n.cards?.length ? [[n.cards[0]!, String(n.noteId)] as const] : [])));
      if (!there.size) return new Map();
      const keys = new Map(decks.map((d) => [d.name, d.key ?? d.id]));
      const found = await call<Record<string, number[]>>(c, "getDecks", { cards: [...there.keys()] });
      return new Map(Object.entries(found).flatMap(([deck, ids]) => ids.flatMap((id) => (there.has(id) && keys.has(deck) ? [[there.get(id)!, keys.get(deck)!] as const] : []))));
    },

    async add(c, card, voices, fits) {
      const files = voices.map((v) => ({ filename: `zuke-said-${v.name}.mp3`, data: v.audio.toString("base64") }));
      let seen = "";
      // Read, prepared, and read again: only a note that is still the same is written to, and only its one field.
      for (let round = 0; round < 4; round++) {
        const [note] = await notes(c, [card]);
        if (!note) return "gone";
        const text = readNote(note), fields = inOrder(note);
        if (text.ours) return "added";
        if (text.spoken) return "spoken";
        if (!fits(text)) return "other";
        const place = placeFor(await call<Templates>(c, "modelTemplates", { modelName: note.modelName }), fields);
        if (!place) return "none";
        const same = seen === JSON.stringify(fields);
        seen = JSON.stringify(fields);
        if (!same) {
          for (const file of files) await call(c, "storeMediaFile", file);
          continue;
        }
        const had = note.fields[place]!.value;
        await call(c, "updateNoteFields", { note: { id: Number(card), fields: { [place]: `${had}${had ? " " : ""}${files.map((f) => `[sound:${f.filename}]`).join(" ")}` } } });
        return "added";
      }
      throw new Error("The card is being changed right now.");
    },

    async remove(c, card) {
      const [note] = await notes(c, [card]);
      const changed = note ? inOrder(note).filter((f) => OURS.test(f.value)) : [];
      if (!changed.length) return;
      await call(c, "updateNoteFields", { note: { id: Number(card), fields: Object.fromEntries(changed.map((f) => [f.name, f.value.replace(OURS_ALL, "")])) } });
      for (const file of new Set(changed.flatMap((f) => [...f.value.matchAll(OURS_ALL)].map((m) => m[1]!)))) {
        // Another card can have the same word.
        if (!(await find(c, `"${file}"`)).length) await call(c, "deleteMediaFile", { filename: file });
      }
    },
  };
}
