import { requestJson } from "../net";
import { join, str, type Connection } from "./types";

/** Asking Anki, through the AnkiConnect add-on, and how it searches. */

export async function call<T>(c: Connection, action: string, params: Record<string, unknown> = {}): Promise<T> {
  const reply = await requestJson<{ result: T; error: string | null }>(str(c.config, "url"), {
    allowPrivate: c.allow_private,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, version: 6, params, ...(c.secret ? { key: c.secret } : {}) }),
    timeoutMs: 30_000,
  });
  if (reply.error) throw new Error(`Anki: ${reply.error}`);
  return reply.result;
}

/** Only newer versions of the add-on can rename a deck, through a second, stricter way of asking. */
export async function renameDeck(c: Connection, from: string, to: string): Promise<void> {
  const reply = await requestJson<{ jsonrpc?: string; error?: { message: string } | null }>(join(str(c.config, "url"), "/api/v1"), {
    allowPrivate: c.allow_private,
    method: "POST",
    headers: { "Content-Type": "application/json", ...(c.secret ? { Authorization: `Bearer ${c.secret}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "decks.update", params: { deck: { name: from }, name: to } }),
  });
  // An older one ignores the address and answers in its usual way.
  if (!reply.jsonrpc) throw new Error("This version of AnkiConnect cannot rename decks. Update the add-on, or rename it in Anki.");
  if (reply.error) throw new Error(`Anki: ${reply.error.message}`);
}

/** The same question about many decks at once. */
export const ofEach = <T>(c: Connection, action: string, decks: string[]) =>
  call<({ result?: T | null; error?: string | null } | null)[]>(c, "multi", { actions: decks.map((deck) => ({ action, version: 6, params: { deck }, ...(c.secret ? { key: c.secret } : {}) })) });

/** Text in the way Anki searches for it, letter by letter. */
export const exactly = (text: string) => text.replace(/([\\"*_:])/g, "\\$1");
/** The colons between a deck and the one inside it stay as they are. */
export const inDeck = (deck: string) => `"deck:${deck.replace(/([\\"*_])/g, "\\$1")}"`;
/** Without the decks inside it. */
export const onlyInDeck = (deck: string) => `${inDeck(deck)} -${inDeck(deck).slice(0, -1)}::*"`;
export const ofNoteType = (noteType: string) => `"note:${exactly(noteType)}"`;

export const findNotes = async (c: Connection, query: string): Promise<string[]> => [...new Set(await call<number[]>(c, "findNotes", { query }))].map(String);

export type Note = { noteId: number; modelName: string; fields: Record<string, { value: string; order: number }>; tags?: string[]; cards?: number[] };
const NOTES_AT_ONCE = 250;

/** What is on these notes. Those that were deleted come back empty, and are left out. */
export async function notesOf(c: Connection, ids: (string | number)[]): Promise<Note[]> {
  const found: Note[] = [];
  for (let i = 0; i < ids.length; i += NOTES_AT_ONCE) found.push(...(await call<(Partial<Note> | null)[]>(c, "notesInfo", { notes: ids.slice(i, i + NOTES_AT_ONCE).map(Number) })).filter((n): n is Note => Boolean(n?.noteId)));
  return found;
}

/** The two sides of each card a note type makes. */
export type Templates = Record<string, { Front: string; Back: string }>;
export const templatesNow = (c: Connection, noteType: string) => call<Templates>(c, "modelTemplates", { modelName: noteType });

const KEPT_MS = 3600_000;
const kept = new Map<string, { until: number; asked: Promise<Templates> }>();

/** The same for every card of a deck, so they are asked for once in a sitting. Whoever is about to change a note asks for them as they are now. */
export function templatesOf(c: Connection, noteType: string): Promise<Templates> {
  const key = JSON.stringify([c.id, noteType]), had = kept.get(key);
  if (had && had.until > Date.now()) return had.asked;
  const asked = templatesNow(c, noteType);
  kept.set(key, { until: Date.now() + KEPT_MS, asked });
  asked.catch(() => kept.delete(key));
  return asked;
}

/** The note type of cards for saved words, where nobody chose one of their own. */
export const NOTE_TYPE = "Zuke";
