import { loadConnection } from "./connections";
import { transaction } from "./db";
import { isZukes } from "./deckAccents";
import { isOn, switchesOf, turnDeck } from "./deckSwitches";
import { InvalidInput } from "./entries";
import { SOURCES } from "./sources";
import type { Connection, Deck } from "./sources/types";

/** Which decks get cards that play the sentence out of its video. Where nobody chose anything, only the decks Zuke makes for saved words have it. */

type Actor = { id: string; is_admin: boolean };

/** The apps whose cards can play something Zuke gives them. */
export const WITH_AUDIO = Object.entries(SOURCES).filter(([, s]) => s.changeAudio).map(([type]) => type);

/** Answers for any deck of an app, by its id, or by its name while it is not there yet. Null for an app whose cards play nothing. `list` spares asking the app again. */
export async function audioIn(connection: Connection, list?: Deck[]): Promise<(deck: string) => boolean | null> {
  if (!WITH_AUDIO.includes(connection.type)) return () => null;
  const choices = await switchesOf("audio_decks", connection.id);
  // In Anki the name is the id, so there is nothing to ask it.
  if (!Object.keys(choices).length && connection.type === "anki") return isZukes;
  // The name says what one will be inside of.
  const decks = list ?? (await SOURCES[connection.type]!.decks!.list(connection));
  return (id) => { const deck = decks.find((d) => d.id === id) ?? decks.find((d) => d.name === id) ?? { id, name: id }; return isOn(connection, deck, decks, choices, isZukes(deck.name)); };
}

/** Turns a deck on or off, together with everything inside it. Cards that are there already stay as they are. */
export async function setDeckAudio(actor: Actor, id: string, input: { deck?: unknown; on?: unknown }): Promise<void> {
  const connection = await loadConnection(actor, id);
  if (!WITH_AUDIO.includes(connection.type)) throw new InvalidInput("This app takes no audio.");
  const decks = await SOURCES[connection.type]!.decks!.list(connection), deck = decks.find((d) => d.id === input.deck);
  if (!deck) throw new InvalidInput("That deck is no longer there.");
  await transaction((db) => turnDeck(db, "audio_decks", connection, deck, decks, input.on === true, isZukes(deck.name)));
}
