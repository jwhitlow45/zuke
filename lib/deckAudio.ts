import { loadConnection } from "./connections";
import { query, transaction } from "./db";
import { InvalidInput } from "./entries";
import { SOURCES } from "./sources";
import { NESTED } from "./sources/catalog";
import { isInside } from "./sources/deckLanguages";
import type { Connection, Deck } from "./sources/types";
import { isWanted } from "./voiceCounts";

/** Which decks get cards that play the sentence out of its video. */

type Actor = { id: string; is_admin: boolean };
type Choices = Record<string, boolean>;

/** The apps whose cards can play something Zuke gives them. */
export const WITH_AUDIO = Object.entries(SOURCES).filter(([, s]) => s.changeAudio).map(([type]) => type);

const keyed = (d: Pick<Deck, "id" | "name" | "key">) => ({ name: d.name, key: d.key ?? d.id });
const isNested = (c: Pick<Connection, "type">) => NESTED.includes(c.type);

const choicesOf = async (connectionId: string): Promise<Choices> =>
  Object.fromEntries((await query<{ deck: string; wanted: boolean }>("SELECT deck, wanted FROM audio_decks WHERE connection_id = $1", [connectionId])).map((r) => [r.deck, r.wanted]));

/** Where nobody chose anything, only the decks Zuke makes for saved words have it. */
const isOurs = (name: string) => name === "Zuke" || isInside(name, "Zuke");

/** Answers for any deck of an app, by its id, or by its name while it is not there yet. Null for an app whose cards play nothing. `list` spares asking the app again. */
export async function audioIn(connection: Connection, list?: Deck[]): Promise<(deck: string) => boolean | null> {
  if (!WITH_AUDIO.includes(connection.type)) return () => null;
  const choices = await choicesOf(connection.id);
  // In Anki the name is the id, so there is nothing to ask it.
  if (!Object.keys(choices).length && connection.type === "anki") return isOurs;
  // The name says what one will be inside of.
  const there = list ?? (await SOURCES[connection.type]!.decks!.list(connection)), decks = there.map(keyed);
  return (deck) => { const at = there.find((d) => d.id === deck) ?? there.find((d) => d.name === deck); return isWanted(at ? keyed(at) : { name: deck, key: deck }, decks, choices, isNested(connection), isOurs(at?.name ?? deck)); };
}

/** Turns a deck on or off, together with everything inside it. Cards that are there already stay as they are. */
export async function setDeckAudio(actor: Actor, id: string, input: { deck?: unknown; on?: unknown }): Promise<void> {
  const connection = await loadConnection(actor, id);
  if (!WITH_AUDIO.includes(connection.type)) throw new InvalidInput("This app takes no audio.");
  const list = await SOURCES[connection.type]!.decks!.list(connection), deck = list.find((d) => d.id === input.deck);
  if (!deck) throw new InvalidInput("That deck is no longer there.");
  const own = keyed(deck), on = input.on === true, all = [deck, ...(isNested(connection) ? list.filter((d) => isInside(d.name, deck.name)) : [])].map((d) => keyed(d).key);
  const others = Object.fromEntries(Object.entries(await choicesOf(connection.id)).filter(([key]) => !all.includes(key)));
  // Nothing to keep where it would be the same anyway.
  const follows = isWanted(own, list.map(keyed), others, isNested(connection), isOurs(deck.name)) === on;
  await transaction(async (db) => {
    await db.query("DELETE FROM audio_decks WHERE connection_id = $1 AND deck = ANY($2::text[])", [connection.id, all]);
    if (!follows) await db.query("INSERT INTO audio_decks (connection_id, deck, wanted) VALUES ($1, $2, $3)", [connection.id, own.key, on]);
  });
}
