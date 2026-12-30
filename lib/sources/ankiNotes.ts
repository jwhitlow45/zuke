import { withoutForm } from "../wordForm";
import { inOrder, shown, type Call, type Note, type Templates } from "./ankiVoices";
import type { Connection, LearnedCard, StudyNotes } from "./types";

/** The notes behind Anki cards that are being studied, read while the card is on the screen, so with as few questions as can be. */

type Tagged = Note & { tags?: string[] };

/** Evenly out of all of them, since a deck can begin with words of one sort. */
const SAMPLE = 60;
const KEPT_MS = 3600_000;

const PITCH_FIELD = /pitch|accent/i;
/** Comments and conditions decide what a template shows. Kaishi 1.5k has an accent on every note, and its template leaves it out. */
function isPitched(note: Tagged, templates: Templates): boolean {
  const fields = inOrder(note), values = new Map(fields.map((f) => [f.name, f.value]));
  return fields.some((f) => PITCH_FIELD.test(f.name) && f.value.trim() && Object.values(templates).some((t) => shown(t.Back, values, f.name).has(f.name) || shown(t.Front, values, f.name).has(f.name)));
}

const textOf = (note: Tagged): LearnedCard => ({ card: String(note.noteId), kind: note.modelName, fields: inOrder(note).map((f) => withoutForm(f.value)) });

/** The same for every card of a deck, so they are asked for once in a sitting. */
export function templatesKept(call: Call): (c: Connection, kind: string) => Promise<Templates> {
  const templates = new Map<string, { until: number; asked: Promise<Templates> }>();
  return (c, kind) => {
    const key = JSON.stringify([c.id, kind]), had = templates.get(key);
    if (had && had.until > Date.now()) return had.asked;
    const asked = call<Templates>(c, "modelTemplates", { modelName: kind });
    templates.set(key, { until: Date.now() + KEPT_MS, asked });
    asked.catch(() => templates.delete(key));
    return asked;
  };
}

/** `among` narrows a search down to decks of a language. */
export function ankiNotes(call: Call, templatesOf: ReturnType<typeof templatesKept>, ofType: (noteType: string) => string, among: (c: Connection, language: string, rest: boolean) => string, own: string): StudyNotes {
  return {
    async read(c, cards) {
      const notes = await call<number[]>(c, "cardsToNotes", { cards: cards.map(Number) });
      const found = (await call<Tagged[]>(c, "notesInfo", { notes })).filter((n) => n?.noteId);
      const read = await Promise.all(found.map(async (n) => ({ ...textOf(n), of: n.cards ?? [], made: n.modelName === own || Boolean(n.tags?.includes("zuke")), pitched: inOrder(n).some((f) => PITCH_FIELD.test(f.name)) && isPitched(n, await templatesOf(c, n.modelName)) })));
      return new Map(cards.flatMap((card) => { const note = read.find((n) => n.of.includes(Number(card))); if (!note) return []; const { of: _, ...rest } = note; return [[card, rest] as const]; }));
    },
    async alike(c, kind, language, rest) {
      const all = await call<number[]>(c, "findNotes", { query: `${ofType(kind)}${among(c, language, rest)}` }), step = Math.max(1, all.length / SAMPLE);
      const some = Array.from({ length: Math.min(SAMPLE, all.length) }, (_, i) => all[Math.floor(i * step)]!);
      return (await call<Tagged[]>(c, "notesInfo", { notes: some })).filter((n) => n?.noteId).map(textOf);
    },
  };
}
