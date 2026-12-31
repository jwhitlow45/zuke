import { call, findNotes, inDeck, NOTE_TYPE, notesOf, ofNoteType, templatesOf, type Note, type Templates } from "./ankiApi";
import { inOrder, shown, textOf } from "./ankiTemplates";
import { deckMap, isInside } from "./deckLanguages";
import type { Connection, LearnedCard, StudyNotes } from "./types";

/** The notes behind Anki cards that are being studied, read while the card is on the screen, so with as few questions as can be. */

/** Evenly out of all of them, since a deck can begin with words of one sort. */
const SAMPLE = 60;

const PITCH_FIELD = /pitch|accent/i;
/** Comments and conditions decide what a template shows. Kaishi 1.5k has an accent on every note, and its template leaves it out. */
function isPitched(note: Note, templates: Templates): boolean {
  const fields = inOrder(note), values = new Map(fields.map((f) => [f.name, f.value]));
  return fields.some((f) => PITCH_FIELD.test(f.name) && f.value.trim() && Object.values(templates).some((t) => shown(t.Back, values, f.name).has(f.name) || shown(t.Front, values, f.name).has(f.name)));
}

/** Only decks of that language, and with `rest` those nobody has chosen one for. The note type Basic is in decks of every language, and each fills it in differently. */
function amongDecksOf(c: Connection, language: string, rest: boolean): string {
  const decks = Object.entries(deckMap(c.config)), of = (is: boolean) => decks.filter(([, l]) => (l === language) === is).map(([deck]) => deck), own = of(true), others = of(false);
  const without = (some: string[]) => some.map((d) => `-${inDeck(d)}`).join(" ");
  if (!rest) return own.length ? ` (${own.map(inDeck).join(" OR ")}) ${without(others.filter((d) => own.some((o) => isInside(d, o))))}`.trimEnd() : "";
  return others.length ? ` (${[without(others), ...own.filter((d) => others.some((o) => isInside(d, o))).map(inDeck)].join(" OR ")})` : "";
}

export const ankiNotes: StudyNotes = {
  async read(c, cards) {
    const notes = await call<number[]>(c, "cardsToNotes", { cards: cards.map(Number) });
    const read = await Promise.all((await notesOf(c, notes)).map(async (n) => ({ ...textOf(n), of: n.cards ?? [], made: n.modelName === NOTE_TYPE || Boolean(n.tags?.includes("zuke")), pitched: inOrder(n).some((f) => PITCH_FIELD.test(f.name)) && isPitched(n, await templatesOf(c, n.modelName)) })));
    return new Map(cards.flatMap((card) => { const note = read.find((n) => n.of.includes(Number(card))); if (!note) return []; const { of: _, ...rest } = note; return [[card, rest] as const]; }));
  },
};

export async function alikeInAnki(c: Connection, kinds: string[], language: string, rest: boolean): Promise<LearnedCard[]> {
  const some: string[] = [];
  for (const kind of kinds) {
    const all = await findNotes(c, `${ofNoteType(kind)}${amongDecksOf(c, language, rest)}`), step = Math.max(1, all.length / SAMPLE);
    some.push(...Array.from({ length: Math.min(SAMPLE, all.length) }, (_, i) => all[Math.floor(i * step)]!));
  }
  return (await notesOf(c, some)).map(textOf);
}
