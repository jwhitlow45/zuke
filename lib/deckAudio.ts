import { loadConnection } from "./connections";
import { query, transaction } from "./db";
import { isPitch, pitchIn, pitchMap } from "./deckPitch";
import { isPlay, playMap, playOf, playsWhen } from "./deckPlay";
import { InvalidInput } from "./entries";
import { SOURCES } from "./sources";
import { NESTED } from "./sources/catalog";
import { isInside } from "./sources/deckLanguages";
import type { Connection, Deck } from "./sources/types";
import { isWanted } from "./voiceCounts";

/** What is chosen for single decks: which of them get cards that play the sentence out of its video, and how Zuke shows the cards that are in them. */

type Actor = { id: string; is_admin: boolean };
type Choices = Record<string, boolean>;

/** The apps whose cards can play something Zuke gives them. They all do, until somebody turns a deck off. */
export const WITH_AUDIO = Object.entries(SOURCES).filter(([, s]) => s.changeAudio).map(([type]) => type);

const keyed = (d: Pick<Deck, "id" | "name" | "key">) => ({ name: d.name, key: d.key ?? d.id });
const isNested = (c: Pick<Connection, "type">) => NESTED.includes(c.type);

const choicesOf = async (connectionId: string): Promise<Choices> =>
  Object.fromEntries((await query<{ deck: string; wanted: boolean }>("SELECT deck, wanted FROM audio_decks WHERE connection_id = $1", [connectionId])).map((r) => [r.deck, r.wanted]));

/** Answers for any deck of an app, by its id, or by its name while it is not there yet. Null for an app whose cards play nothing. `list` spares asking the app again. */
export async function audioIn(connection: Connection, list?: Deck[]): Promise<(deck: string) => boolean | null> {
  if (!WITH_AUDIO.includes(connection.type)) return () => null;
  const choices = await choicesOf(connection.id);
  if (!Object.keys(choices).length) return () => true;
  // The name says what one will be inside of.
  const there = list ?? (await SOURCES[connection.type]!.decks!.list(connection)), decks = there.map(keyed);
  return (deck) => { const at = there.find((d) => d.id === deck) ?? there.find((d) => d.name === deck); return isWanted(at ? keyed(at) : { name: deck, key: deck }, decks, choices, isNested(connection), true); };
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
  const follows = isWanted(own, list.map(keyed), others, isNested(connection), true) === on;
  await transaction(async (db) => {
    await db.query("DELETE FROM audio_decks WHERE connection_id = $1 AND deck = ANY($2::text[])", [connection.id, all]);
    if (!follows) await db.query("INSERT INTO audio_decks (connection_id, deck, wanted) VALUES ($1, $2, $3)", [connection.id, own.key, on]);
  });
}

/**
 * When the cards of a deck play their audio in Zuke. Without a choice, it
 * follows the deck around it. `inside` is for whoever studies the deck with all
 * that is in it: the decks inside have no choice of their own after that.
 */
export async function setDeckPlay(actor: Actor, id: string, input: { deck?: unknown; when?: unknown; inside?: unknown }): Promise<void> {
  const connection = await loadConnection(actor, id), { deck, when } = input;
  if (connection.type !== "anki") throw new InvalidInput("The cards of this app play no audio in\u00a0Zuke.");
  if (when !== null && !isPlay(when)) throw new InvalidInput("Choose when to play the audio.");
  if (typeof deck !== "string" || !(await SOURCES.anki!.decks!.list(connection)).some((d) => d.id === deck)) throw new InvalidInput("That deck is no longer there.");
  const plays = playMap(connection.config), dropped = [deck, ...(input.inside === true ? Object.keys(plays).filter((d) => isInside(d, deck)) : [])];
  const others = Object.fromEntries(Object.entries(plays).filter(([d]) => !dropped.includes(d)));
  // Nothing to keep where it would be the same anyway.
  const follows = when === null || (input.inside === true && playsWhen(playOf({ id: deck }, others)) === when);
  await query(
    "UPDATE connections SET config = config || jsonb_build_object('play', (COALESCE(config->'play', '{}') - $2::text[]) || $3::jsonb) WHERE id = $1",
    [connection.id, dropped, JSON.stringify(follows ? {} : { [deck]: when })],
  );
}

/** Which cards of a deck show the pitch accent of their word in Zuke, together with everything inside it. */
export async function setDeckPitch(actor: Actor, id: string, input: { deck?: unknown; cards?: unknown }): Promise<void> {
  const connection = await loadConnection(actor, id), { deck, cards } = input;
  if (connection.type !== "anki") throw new InvalidInput("The cards of this app show no pitch accent in\u00a0Zuke.");
  if (!isPitch(cards)) throw new InvalidInput("Choose which cards show the pitch accent.");
  if (typeof deck !== "string" || !(await SOURCES.anki!.decks!.list(connection)).some((d) => d.id === deck)) throw new InvalidInput("That deck is no longer there.");
  const pitches = pitchMap(connection.config), dropped = [deck, ...Object.keys(pitches).filter((d) => isInside(d, deck))];
  // Nothing to keep where it would be the same anyway.
  const follows = pitchIn({ id: deck }, Object.fromEntries(Object.entries(pitches).filter(([d]) => !dropped.includes(d)))) === cards;
  await query(
    "UPDATE connections SET config = config || jsonb_build_object('pitch', (COALESCE(config->'pitch', '{}') - $2::text[]) || $3::jsonb) WHERE id = $1",
    [connection.id, dropped, JSON.stringify(follows ? {} : { [deck]: cards })],
  );
}
