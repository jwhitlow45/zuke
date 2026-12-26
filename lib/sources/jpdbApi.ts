import { Busy, requestJson } from "../net";
import type { Connection, Deck } from "./types";

/** Asking jpdb, through its official API. It has no list of reviews. What it says of a word is how well it is known and when it is due. */

const GAP_MS = 200, WAIT_MS = 1500, TIMES = 4;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function call<T>(c: Connection, path: string, body: unknown = {}): Promise<T> {
  for (let time = 1; ; time++) {
    try {
      return await requestJson<T>(`https://jpdb.io/api/v1/${path}`, {
        allowPrivate: false,
        method: "POST",
        headers: { Authorization: `Bearer ${c.secret}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      // Refused before it did anything, so asking again is safe for changes too.
      if (!(err instanceof Busy) || time === TIMES) throw err;
      await wait(WAIT_MS * time);
    }
  }
}

export async function listDecks(c: Connection): Promise<(Deck & { cards: number; builtIn: boolean })[]> {
  const { decks } = await call<{ decks: [number, string, number, boolean][] }>(c, "list-user-decks", { fields: ["id", "name", "vocabulary_count", "is_built_in"] });
  return decks.map(([id, name, cards, builtIn]) => ({ id: String(id), name, cards, builtIn }));
}

type Pair = [vid: number, sid: number];
export const pairOf = (key: string) => key.split("/").map(Number) as Pair;

const WORDS_AT_ONCE = 2000;

/** Looks words up by their numbers. One jpdb no longer has is left out. */
export async function lookUp<T extends unknown[]>(c: Connection, keys: string[], fields: string[]): Promise<Map<string, T>> {
  const found = new Map<string, T>();
  for (let i = 0; i < keys.length; i += WORDS_AT_ONCE) {
    const { vocabulary_info } = await call<{ vocabulary_info: ([number, number, ...T] | null)[] }>(c, "lookup-vocabulary", { list: keys.slice(i, i + WORDS_AT_ONCE).map(pairOf), fields: ["vid", "sid", ...fields] });
    for (const info of vocabulary_info) if (info) { const [vid, sid, ...rest] = info; found.set(`${vid}/${sid}`, rest as unknown as T); }
    await wait(GAP_MS);
  }
  return found;
}

/** `due` is in milliseconds. Null for a word that was never learned, or is not asked about anymore. */
export type Standing = { states: string[]; due: number | null };

/** jpdb writes seconds. Milliseconds would be a number a thousand times as large. */
const inMs = (at: number | null) => (typeof at !== "number" ? null : at > 1e11 ? at : at * 1000);
export const standings = async (c: Connection, keys: string[]): Promise<Map<string, Standing>> =>
  new Map([...(await lookUp<[string[] | null, number | null]>(c, keys, ["card_state", "due_at"]))].map(([key, [states, due]]) => [key, { states: states ?? [], due: inMs(due) }]));

export type Shelf = { decks: { deck: Deck; words: string[] }[]; words: Map<string, Standing> };

/** Every word in every deck, and how each stands. That is a question for each deck and a few more, one after another. */
export async function readShelf(c: Connection): Promise<Shelf> {
  const decks: Shelf["decks"] = [];
  for (const deck of await listDecks(c)) {
    if (!deck.cards) continue;
    const { vocabulary } = await call<{ vocabulary: Pair[] }>(c, "deck/list-vocabulary", { id: Number(deck.id), fetch_occurences: false });
    decks.push({ deck, words: vocabulary.map((pair) => pair.join("/")) });
    await wait(GAP_MS);
  }
  return { decks, words: await standings(c, [...new Set(decks.flatMap((d) => d.words))]) };
}

/** Never asked about, whatever its date says. */
const LEFT_OUT = ["redundant", "locked", "suspended", "blacklisted", "never-forget"];
const isLeftOut = ({ states }: Standing) => states.some((s) => LEFT_OUT.includes(s));
export const isNew = (word: Standing) => word.states.includes("new") && !isLeftOut(word);
/** Comes up in reviews, today or some day. */
export const isAsked = (word: Standing) => word.states.length > 0 && !word.states.includes("new") && !isLeftOut(word);
/** New ones are left to jpdb, which knows how many somebody wants each day. */
export const isDue = (word: Standing, now: number) =>
  isAsked(word) && (word.due === null ? word.states.includes("due") || word.states.includes("failed") : word.due <= now);
