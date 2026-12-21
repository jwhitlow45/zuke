import { loadConnection } from "./connections";
import { transaction } from "./db";
import { InvalidInput } from "./entries";
import { normalizeLanguage } from "./languages";
import { SOURCES } from "./sources";
import { deckAround, deckMap, isInside } from "./sources/anki";
import { AUTOMATIC, str, type Connection, type Deck, type DeckShelf } from "./sources/types";
import { countDeck, noteRemoval } from "./words";

/** Looking after the decks of connected flash card apps, and keeping what Zuke knows about them in step. */

type Actor = { id: string; is_admin: boolean };

export type DeckView = Deck & {
  /** The language its reviews count as. */
  language: string | null;
  /** The deck around it that decides this when it has no choice of its own. */
  follows: string | null;
  /** Saved words arrive in it. */
  saved: boolean;
  /** Not to be deleted, because saved words arrive in it or in a deck inside it. */
  needed: boolean;
};

async function shelfOf(actor: Actor, id: string): Promise<{ connection: Connection; shelf: DeckShelf }> {
  const connection = await loadConnection(actor, id);
  const shelf = SOURCES[connection.type]?.decks;
  if (!shelf) throw new InvalidInput("This source has no decks.");
  return { connection, shelf };
}

const isPartOf = (deck: string, parent: string) => deck === parent || isInside(deck, parent);

/** Where saved words go: the deck itself, and whether it is needed for them. */
function destination({ type, config }: Connection, deck: Deck): { saved: boolean; needed: boolean } {
  const chosen = str(config, "wordDeck");
  if (chosen === AUTOMATIC) return { saved: isInside(deck.name, "Zuke"), needed: isPartOf(deck.name, "Zuke") };
  const saved = chosen !== "" && chosen === deck.id;
  return { saved, needed: saved || (type === "anki" && isInside(chosen, deck.name)) };
}

const byName = new Intl.Collator("en", { numeric: true });
/** Part by part, so that a deck is always followed by what is in it. */
function compare(a: Deck, b: Deck): number {
  const [x, y] = [a.name.split("::"), b.name.split("::")];
  const at = x.findIndex((part, i) => part !== y[i]);
  return at < 0 || at >= y.length ? x.length - y.length : byName.compare(x[at]!, y[at]!);
}

export async function listDecks(actor: Actor, id: string): Promise<DeckView[]> {
  const { connection, shelf } = await shelfOf(actor, id);
  const decks = (await shelf.list(connection)).sort(compare);
  const languages = deckMap(connection.config);
  return decks.map((d) => {
    const around = deckAround(d.name, languages);
    const inside = decks.filter((o) => isInside(o.name, d.name));
    return {
      ...d, ...destination(connection, d), cards: d.cards === null ? null : inside.reduce((sum, o) => sum + (o.cards ?? 0), d.cards),
      language: languages[d.name] ?? (around && languages[around]!) ?? null, follows: languages[d.name] ? null : around,
    };
  });
}

const MAX_NAME = 120;

/** Written the way Anki will store it, since that is how it is recognized later. */
function readName(value: unknown): string {
  const name = typeof value === "string" ? value.normalize("NFC").split("::").map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean).join("::") : "";
  if (!name || name.length > MAX_NAME) throw new InvalidInput(`Give the deck a name of up to ${MAX_NAME} letters.`);
  return name;
}

async function find(connection: Connection, shelf: DeckShelf, id: unknown, newName?: string): Promise<Deck> {
  const decks = await shelf.list(connection);
  const deck = decks.find((d) => d.id === id);
  if (!deck) throw new InvalidInput("That deck is no longer there.");
  if (deck.builtIn) throw new InvalidInput("That deck belongs to the app and cannot be changed.");
  if (decks.some((d) => d !== deck && d.name === newName)) throw new InvalidInput("There is already a deck with that name.");
  if (newName !== undefined && connection.type === "anki" && isInside(newName, deck.name)) throw new InvalidInput("A deck cannot go inside itself.");
  return deck;
}

export async function createDeck(actor: Actor, id: string, input: { name?: unknown; language?: unknown }): Promise<void> {
  const { connection, shelf } = await shelfOf(actor, id);
  const name = readName(input.name);
  if ((await shelf.list(connection)).some((d) => d.name === name)) throw new InvalidInput("There is already a deck with that name.");
  await shelf.create(connection, name);
  const language = normalizeLanguage(typeof input.language === "string" ? input.language : "");
  // The other apps do not say which deck a review was in.
  if (connection.type === "anki" && language) await countDeck(connection, name, language);
}

export async function renameDeck(actor: Actor, id: string, input: { deck?: unknown; name?: unknown }): Promise<void> {
  const { connection, shelf } = await shelfOf(actor, id);
  const name = readName(input.name);
  const deck = await find(connection, shelf, input.deck, name);
  if (deck.name === name) return;
  await shelf.rename(connection, deck.id, name);
  // Everywhere else a deck keeps its id.
  if (connection.type === "anki") await followRename(connection, deck.name, name);
}

type Remembered = { config: Record<string, unknown>; state: Record<string, unknown> };

/** Changes the names of decks this connection remembers. Returning null forgets one. */
const remember = (c: Connection, change: (name: string) => string | null, also?: (db: Parameters<Parameters<typeof transaction>[0]>[0]) => Promise<unknown>) =>
  transaction(async (db) => {
    const { config, state } = (await db.query<Remembered>("SELECT config, state FROM connections WHERE id = $1 FOR UPDATE", [c.id])).rows[0]!;
    if (config.decks) config.decks = Object.fromEntries(Object.entries(config.decks).flatMap(([deck, language]) => { const name = change(deck); return name === null ? [] : [[name, language]]; }));
    if (config.wordDeck) config.wordDeck = change(str(config, "wordDeck")) ?? "";
    if (Array.isArray(state.synced)) state.synced = (state.synced as string[]).map(change).filter((name) => name !== null);
    await db.query("UPDATE connections SET config = $2, state = $3 WHERE id = $1", [c.id, JSON.stringify(config), JSON.stringify(state)]);
    await also?.(db);
  });

/** Reviews are stored under the deck's name. Left under the old one, the last two weeks would be logged again under the new one. */
const followRename = (c: Connection, from: string, to: string) =>
  remember(c, (name) => (isPartOf(name, from) ? to + name.slice(from.length) : name), (db) =>
    db.query(
      `UPDATE entries e SET external_id = $3 || substr(e.external_id, length($2) + 1),
         series = CASE WHEN e.series = $4 OR starts_with(e.series, $4 || '::') THEN $5 || substr(e.series, length($4) + 1) ELSE e.series END
       WHERE e.user_id = $1 AND starts_with(e.external_id, $2) AND substr(e.external_id, length($2) + 1) ~ '^(::.*)?:\\d{4}-\\d{2}-\\d{2}$'
         -- A deck that had this name before may have been studied on the same day.
         AND NOT EXISTS (SELECT 1 FROM entries o WHERE o.user_id = e.user_id AND o.external_id = $3 || substr(e.external_id, length($2) + 1))`,
      [c.user_id, `anki:${c.id}:${from}`, `anki:${c.id}:${to}`, from, to],
    ),
  );

export async function removeDeck(actor: Actor, id: string, input: { deck?: unknown }): Promise<void> {
  const { connection, shelf } = await shelfOf(actor, id);
  const deck = await find(connection, shelf, input.deck);
  // It would come back with the next word, or every word after it would fail.
  if (destination(connection, deck).needed) throw new InvalidInput("Saved words go to this deck. Choose another place for them first.");
  if (connection.type === "anki") await noteRemoval(connection.id);
  await shelf.remove(connection, deck.id);
  if (connection.type === "anki") await remember(connection, (name) => (isPartOf(name, deck.name) ? null : name));
}
