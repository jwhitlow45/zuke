import { call, findNotes, notesOf, onlyInDeck, templatesNow, type Note } from "./ankiApi";
import { inOrder, placeFor, textOf } from "./ankiTemplates";
import type { CardText, Voices } from "./types";

/**
 * Recordings of words on Anki notes that are there already. Only the text of
 * one field changes. A new field or another template would make Anki give up the
 * changes of every other device at the next sync, so a note without a good
 * place for sound is left as it is.
 */

const OURS = /\[sound:zuke-said-[0-9a-f]+\.mp3\]/;
/** With the space that was put before it. */
const OURS_ALL = /(?: |&nbsp;)?\[sound:(zuke-said-[0-9a-f]+\.mp3)\]/g;
/** A sentence that was saved with a word. */
const SENTENCE_FILE = /\[sound:zuke-[0-9a-f]{8}-[0-9a-f-]{27}\.mp3\]/g;
const SENTENCE_FIELD = /sentence|context|example/i;

function readNote(note: Note): CardText {
  const fields = inOrder(note);
  const ours = fields.some((f) => OURS.test(f.value));
  return {
    ...textOf(note), ours, count: note.cards?.length ?? 1,
    spoken: ours || fields.some((f) => !SENTENCE_FIELD.test(f.name) && /\[sound:|<audio\b/i.test(f.value.replace(SENTENCE_FILE, ""))),
  };
}

export const ankiVoices: Voices = {
  minutes: 10,
  cards: async (c, deck) => (await findNotes(c, onlyInDeck(deck.name))).map((card) => ({ card })),
  edited: (c, deck) => findNotes(c, `${onlyInDeck(deck.name)} edited:2`),
  read: async (c, cards) => (await notesOf(c, cards)).map(readNote),

  async whereabouts(c, cards, decks) {
    const there = new Map((await notesOf(c, cards)).flatMap((n) => (n.cards?.length ? [[n.cards[0]!, String(n.noteId)] as const] : [])));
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
      const [note] = await notesOf(c, [card]);
      if (!note) return "gone";
      const text = readNote(note), fields = inOrder(note);
      if (text.ours) return "added";
      if (text.spoken) return "spoken";
      if (!fits(text)) return "other";
      const place = placeFor(await templatesNow(c, note.modelName), fields);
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
    const [note] = await notesOf(c, [card]);
    const changed = note ? inOrder(note).filter((f) => OURS.test(f.value)) : [];
    if (!changed.length) return;
    await call(c, "updateNoteFields", { note: { id: Number(card), fields: Object.fromEntries(changed.map((f) => [f.name, f.value.replace(OURS_ALL, "")])) } });
    for (const file of new Set(changed.flatMap((f) => [...f.value.matchAll(OURS_ALL)].map((m) => m[1]!)))) {
      // Another card can have the same word.
      if (!(await findNotes(c, `"${file}"`)).length) await call(c, "deleteMediaFile", { filename: file });
    }
  },
};
