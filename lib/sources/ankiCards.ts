import { escapeHtml } from "../cards";
import { cut, withoutTags } from "../cut";
import { filledIn, inOrder, type Call, type Note, type Templates } from "./ankiVoices";
import type { Connection, DeckCard, DeckCards } from "./types";

/**
 * Every card of an Anki deck, through AnkiConnect alone, so that it works with
 * an Anki that has no Zuke add-on too. AnkiConnect draws a card the way Anki
 * does, except that it leaves out which sounds are on it.
 */

type Info = Note & { cardId?: number; note: number; ord: number; deckName: string; question: string; answer: string; queue: number; reps: number };

const PLAY = /\[anki:play:([qa]):(\d+)\]/g;
const SUSPENDED = -1;

/** The text of a field, with each of its sounds told about on the way. */
const silent = (field: string, heard: (name: string) => void = () => {}) => cut(field, /\[sound:/, /\]/, (name) => { heard(name); return ""; });

type Sound = { name: string } | { say: string; lang: string };

/** The sounds of one side in the order Anki numbers them: wherever its template puts in a field, those in that field. */
function soundsIn(template: string, values: Map<string, string>): Sound[] {
  const found: Sound[] = [];
  for (const field of filledIn(cut(template, /<!--/, /-->/), values)) {
    const filters = field.split(":"), value = values.get(filters.pop()!.trim()) ?? "", read = filters.map((f) => /^tts\s+([\w-]+)/.exec(f.trim())).find(Boolean);
    if (read) found.push({ say: withoutTags(silent(value)).trim(), lang: read[1]!.replace("_", "-") });
    // A field to type into shows as text only.
    else if (!filters.includes("type")) silent(value, (name) => found.push({ name }));
  }
  return found;
}

const played = (sound: Sound | undefined, front: boolean) =>
  !sound ? "" : `<zuke-sound ${"name" in sound ? `name="${escapeHtml(sound.name)}"` : `say="${escapeHtml(sound.say)}" lang="${escapeHtml(sound.lang)}"`}${front ? " front" : ""}></zuke-sound>`;

function drawn(info: Info, templates: Templates): DeckCard {
  const values = new Map(inOrder(info).map((f) => [f.name, f.value])), sides = Object.values(templates);
  // Cards with gaps in a text all have the same template.
  const template = sides[info.ord] ?? sides[0], sounds = { q: soundsIn(template?.Front ?? "", values), a: soundsIn(template?.Back ?? "", values) };
  // Zuke has no field to type into, so the answer shows what belongs there.
  const side = (html: string, answer: boolean) => cut(html, /\[\[type:/, /\]\]/, (field) => (answer ? `<span id="typeans">${silent(values.get(field.split(":").at(-1)!) ?? "")}</span>` : ""))
    .replace(PLAY, (_, of: "q" | "a", number: string) => played(sounds[of][Number(number)], answer && of === "q"));
  return {
    id: String(info.cardId), note: String(info.note), deck: info.deckName, number: info.ord + 1, suspended: info.queue === SUSPENDED, reviews: info.reps,
    // The styles of its deck are in there.
    css: "", front: side(info.question, false), back: side(info.answer, true),
  };
}

export function ankiCards(call: Call, templatesOf: (c: Connection, kind: string) => Promise<Templates>, inDeck: (deck: string) => string, exactly: (text: string) => string): DeckCards {
  return {
    async find(c, deck, { words, show, order }) {
      const name = Object.entries(await call<Record<string, number>>(c, "deckNamesAndIds")).find(([, id]) => String(id) === deck)?.[0];
      if (name === undefined) return null;
      const found = await call<number[]>(c, "findCards", { query: [inDeck(name), ...words.map((word) => `"${exactly(word)}"`), ...(show ? [`is:${show}`] : [])].join(" ") });
      // The number of a card is the moment it was made.
      return { name, cards: found.sort((a, b) => (order === "newest" ? b - a : a - b)).map(String) };
    },
    async read(c, cards) {
      const found = (await call<Info[]>(c, "cardsInfo", { cards: cards.map(Number) })).filter((info) => info?.cardId);
      return Promise.all(found.map(async (info) => drawn(info, await templatesOf(c, info.modelName))));
    },
    async together(c, { id, note }) {
      const [found] = await call<Note[]>(c, "notesInfo", { notes: [Number(note)] });
      return found?.cards?.map(String) ?? [id];
    },
    remove: (c, { note }) => call(c, "deleteNotes", { notes: [Number(note)] }),
    suspend: (c, card, on) => call(c, on ? "suspend" : "unsuspend", { cards: [Number(card)] }),
  };
}
