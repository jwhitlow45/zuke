import { loadConnection } from "./connections";
import { query, transaction } from "./db";
import { isAccentCards, accentsIn, accentMap } from "./deckAccents";
import { choiceMap, choiceOf } from "./deckChoices";
import { KANA } from "./deckKana";
import { PLAYS } from "./deckPlay";
import { InvalidInput } from "./entries";
import { SOURCES } from "./sources";
import { NESTED } from "./sources/catalog";
import { isInside } from "./sources/deckLanguages";
import type { Connection, Deck } from "./sources/types";
import { isWanted } from "./voiceCounts";

/** What is chosen for single decks: which of them get cards that play the sentence out of its video, and how Zuke shows the cards that are in them. */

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

type When = { deck?: unknown; when?: unknown; inside?: unknown };

/**
 * When the cards of a deck do something in Zuke. Without a choice, it follows
 * the deck around it. `inside` is for whoever studies the deck with all that is
 * in it: the decks inside have no choice of their own after that.
 */
async function setWhen(actor: Actor, id: string, input: When, key: "play" | "kana", among: readonly string[], problem: string): Promise<void> {
  const connection = await loadConnection(actor, id), { deck, when } = input;
  if (connection.type !== "anki" || (when !== null && !among.includes(when as string))) throw new InvalidInput(problem);
  if (typeof deck !== "string" || !(await SOURCES.anki!.decks!.list(connection)).some((d) => d.id === deck)) throw new InvalidInput("That deck is no longer there.");
  const choices = choiceMap(connection.config[key], among), dropped = [deck, ...(input.inside === true ? Object.keys(choices).filter((d) => isInside(d, deck)) : [])];
  const others = Object.fromEntries(Object.entries(choices).filter(([d]) => !dropped.includes(d)));
  // Nothing to keep where it would be the same anyway.
  const follows = when === null || (input.inside === true && (choiceOf({ id: deck }, others).around?.when ?? "usual") === when);
  await query(
    "UPDATE connections SET config = config || jsonb_build_object($4::text, (COALESCE(config->$4::text, '{}') - $2::text[]) || $3::jsonb) WHERE id = $1",
    [connection.id, dropped, JSON.stringify(follows ? {} : { [deck]: when }), key],
  );
}

export const setDeckPlay = (actor: Actor, id: string, input: When) => setWhen(actor, id, input, "play", PLAYS, "Choose when to play the audio of an Anki\u00a0deck.");
export const setDeckKana = (actor: Actor, id: string, input: When) => setWhen(actor, id, input, "kana", KANA, "Choose when an Anki deck shows\u00a0kana.");

/** Which cards of a deck show how their word is said in Zuke, together with everything inside it. */
export async function setDeckAccents(actor: Actor, id: string, input: { deck?: unknown; cards?: unknown }): Promise<void> {
  const connection = await loadConnection(actor, id), { deck, cards } = input;
  if (connection.type !== "anki") throw new InvalidInput("The cards of this app show no accents in\u00a0Zuke.");
  if (!isAccentCards(cards)) throw new InvalidInput("Choose which cards show the\u00a0accent.");
  if (typeof deck !== "string" || !(await SOURCES.anki!.decks!.list(connection)).some((d) => d.id === deck)) throw new InvalidInput("That deck is no longer there.");
  const pitches = accentMap(connection.config), dropped = [deck, ...Object.keys(pitches).filter((d) => isInside(d, deck))];
  // Nothing to keep where it would be the same anyway.
  const follows = accentsIn({ id: deck }, Object.fromEntries(Object.entries(pitches).filter(([d]) => !dropped.includes(d)))) === cards;
  await query(
    "UPDATE connections SET config = config || jsonb_build_object('pitch', (COALESCE(config->'pitch', '{}') - $2::text[]) || $3::jsonb) WHERE id = $1",
    [connection.id, dropped, JSON.stringify(follows ? {} : { [deck]: cards })],
  );
}
