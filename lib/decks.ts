import { accentKind, type AccentKind } from "./accents";
import { languagesOf } from "./cardRecordings";
import { loadConnection, open } from "./connections";
import { one, query, transaction } from "./db";
import { audioIn } from "./deckAudio";
import type { AccentCards } from "./deckAccents";
import { choiceOf, KEPT_BY_DECK, shownChoices, shownIn, type Choice } from "./deckChoices";
import type { Kana } from "./deckKana";
import type { Play } from "./deckPlay";
import type { Undecided } from "./deckQuestions";
import { InvalidInput } from "./entries";
import { hasDictionary, normalizeLanguage } from "./languages";
import { SOURCES } from "./sources";
import { BY_DECK, CATALOG, NESTED, WITH_DECKS } from "./sources/catalog";
import { deckAncestors, deckLanguage, deckMap, isInside } from "./sources/deckLanguages";
import { AUTOMATIC, str, type Connection, type Deck, type DeckShelf } from "./sources/types";
import { countDeck, deckFor, deckThere, noteRemoval, receivesWords, type DeckFilter } from "./words";

/** Looking after the decks of connected flash card apps, and keeping what Zuke knows about them in step. */

type Actor = { id: string; is_admin: boolean };

export type DeckView = Deck & {
  /** The language its reviews count as. */
  language: string | null;
  /** The name of the deck around it that decides this when it has no choice of its own. */
  follows: string | null;
  /** Saved words arrive in it. */
  saved: boolean;
  /** Not to be deleted, because saved words arrive in it or in a deck inside it. */
  needed: boolean;
  /** Saved words whose cards are in it, or in a deck inside it. */
  words: number;
  /** Its cards can get voice recordings. */
  voices: boolean;
  /** Whether cards of saved words get audio from the video here. Null where no such card goes, as in a language without a dictionary to save words from, or the app plays none. */
  audio: boolean | null;
  /** When its cards play their audio in Zuke. Null where they are not studied there, or play none. */
  play: Choice<Play> | null;
  /** When its cards show kana in Zuke. Null where they are not studied there, or not in Japanese. */
  kana: Choice<Kana> | null;
  /** Which of its cards show how their word is said in Zuke, and what that is in their language. Null where they are not studied there, or where the spelling says it all. */
  accents: { kind: AccentKind; cards: AccentCards } | null;
};

async function shelfOf(actor: Actor, id: string): Promise<{ connection: Connection; shelf: DeckShelf }> {
  const connection = await loadConnection(actor, id);
  const shelf = SOURCES[connection.type]?.decks;
  if (!shelf) throw new InvalidInput("This source has no decks.");
  return { connection, shelf };
}

const isPartOf = (deck: string, parent: string) => deck === parent || isInside(deck, parent);

/** Whether a card sent to the deck called `id` is in `holder` or in a deck inside it. One that is gone from Anki still says so by its name. */
const holds = (decks: Deck[], holder: Deck, id: string) => holder.id === id || deckAncestors(decks.find((d) => d.id === id) ?? { id }).includes(holder.id);

/** Where saved words go: the deck itself, and whether it is needed for them. */
function destination({ type, config }: Connection, decks: Deck[], deck: Deck): { saved: boolean; needed: boolean } {
  const chosen = str(config, "wordDeck");
  // One deck for each language inside another, or a single one where decks cannot be inside others.
  if (chosen === AUTOMATIC) return { saved: NESTED.includes(type) ? isInside(deck.name, "Zuke") : deck.name === "Zuke", needed: isPartOf(deck.name, "Zuke") };
  return { saved: chosen === deck.id, needed: chosen !== "" && holds(decks, deck, chosen) };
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
  const [decks, saved, mine] = await Promise.all([
    shelf.list(connection).then((list) => list.sort(compare)),
    query<{ deck: string; words: number }>("SELECT deck, count(*)::int AS words FROM word_deliveries WHERE connection_id = $1 AND error IS NULL AND deck IS NOT NULL GROUP BY deck", [connection.id]),
    query<{ language: string }>("SELECT language FROM user_languages WHERE user_id = $1 ORDER BY position", [connection.user_id]),
  ]);
  const languages = deckMap(connection.config), audio = receivesWords(connection) ? await audioIn(connection, decks) : () => null, byDeck = BY_DECK.includes(connection.type);
  const plays = shownChoices(connection.config, "play"), kana = shownChoices(connection.config, "kana"), accents = shownChoices(connection.config, "accents"), studied = connection.type === "anki" && Boolean(connection.state.ankiweb);
  // Kept where the ids do not say it, so that the list of saved words in a deck has those of the decks inside it.
  if (decks.some((d) => d.around)) await query("UPDATE connections SET state = state || jsonb_build_object('around', $2::jsonb) WHERE id = $1", [connection.id, JSON.stringify(Object.fromEntries(decks.map((d) => [d.id, d.around])))]);
  return decks.map((d) => {
    const { language, follows } = d.session ? { language: null, follows: null } : deckLanguage(d, languages);
    const inside = decks.filter((o) => isInside(o.name, d.name)), here = studied && !d.session;
    // Its own, or those of the decks inside. Cards that count as nothing are studied in the first language somebody learns.
    const within = inside.flatMap((o) => deckLanguage(o, languages).language ?? []), spoken = language ? [language] : within.length ? within : mine.slice(0, 1).map((m) => m.language);
    const [kind, another] = new Set(spoken.flatMap((l) => accentKind(l) ?? []));
    const goes = destination(connection, decks, d);
    return {
      ...d, ...goes, cards: d.cards === null ? null : inside.reduce((sum, o) => sum + (o.cards ?? 0), d.cards),
      language, follows: follows && (decks.find((o) => o.id === follows)?.name ?? follows),
      words: saved.filter((s) => holds(decks, d, s.deck)).reduce((sum, s) => sum + s.words, 0),
      audio: goes.saved || (byDeck ? language !== null && hasDictionary(language) : !d.builtIn) ? audio(d.id) : null,
      play: here ? choiceOf(d, plays) : null,
      kana: here && spoken.includes("ja") ? choiceOf(d, kana) : null,
      // Decks in languages of several kinds each have a choice of their own.
      accents: here && kind && !another ? { kind, cards: shownIn(d, accents, "accents") } : null,
      voices: !d.session && SOURCES[connection.type]!.voices !== undefined && [d, ...inside].some((o) => languagesOf(connection, o, mine.map((m) => m.language)).length > 0),
    };
  });
}

export type DeckChoice = { connection: string; app: string; decks: { id: string; name: string; /** Whether a card in it gets audio from the video. Null for an app that plays none. */ audio: boolean | null }[]; usual: string };

/**
 * The decks a word of this language can be saved into, in each app that receives
 * saved words, and the one picked for the last word of this language. In Anki,
 * a deck is offered when it counts as this language, and in Mochi also when it
 * counts as none. jpdb is for one language, so there it is every deck of one's
 * own. An app that cannot be reached is left out.
 */
export async function wordDeckChoices(userId: string, language: string): Promise<{ apps: DeckChoice[]; last: DeckFilter | null }> {
  const rows = await query<Parameters<typeof open>[0]>("SELECT * FROM connections WHERE user_id = $1 AND enabled AND type = ANY($2::text[]) ORDER BY created_at", [userId, WITH_DECKS]);
  const takers = rows.map(open).filter((c) => receivesWords(c) && [null, undefined, language].includes(CATALOG.find((k) => k.type === c.type)?.language));
  const apps = await Promise.all(takers.map(async (c): Promise<DeckChoice | null> => {
    const decks = await SOURCES[c.type]!.decks!.list(c).catch(() => null);
    if (!decks) return null;
    const languages = deckMap(c.config);
    const wanted = deckFor(c, { language }), usual = deckThere(c, wanted, decks)?.id ?? wanted;
    const isOpen = (d: Deck) => { const as = deckLanguage(d, languages).language; return as === language || (as === null && c.type !== "anki" && !d.builtIn); };
    const fits = decks.filter((d) => !d.session && (d.id === usual || isOpen(d)));
    // Zuke makes the deck for each language with its first word.
    if (!fits.some((d) => d.id === usual)) fits.push({ id: usual, name: usual, cards: 0, builtIn: false });
    const audio = await audioIn(c, decks);
    return { connection: c.id, app: c.name, decks: fits.sort(compare).map(({ id, name }) => ({ id, name, audio: audio(id) })), usual };
  }));
  const last = await one<{ connection: string | null; deck: string | null }>(
    "SELECT deck_connection::text AS connection, deck FROM saved_words WHERE user_id = $1 AND language = $2 ORDER BY created_at DESC LIMIT 1", [userId, language],
  );
  return { apps: apps.filter((a) => a !== null), last: last?.connection && last.deck ? { connection: last.connection, deck: last.deck } : null };
}

const MAX_NAME = 120;

/** Written the way Anki will store it, since that is how it is recognized later. */
function readName(value: unknown): string {
  const name = typeof value === "string" ? value.normalize("NFC").split("::").map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean).join("::") : "";
  if (!name || name.length > MAX_NAME) throw new InvalidInput(`Give the deck a name of up to ${MAX_NAME} letters.`);
  return name;
}

async function find(connection: Connection, shelf: DeckShelf, id: unknown, newName?: string): Promise<{ deck: Deck; decks: Deck[] }> {
  const decks = await shelf.list(connection);
  const deck = decks.find((d) => d.id === id);
  if (!deck) throw new InvalidInput("That deck is no longer there.");
  if (deck.builtIn) throw new InvalidInput("That deck belongs to the app and cannot be changed.");
  if (decks.some((d) => d !== deck && d.name === newName)) throw new InvalidInput("There is already a deck with that name.");
  if (newName !== undefined && NESTED.includes(connection.type) && isInside(newName, deck.name)) throw new InvalidInput("A deck cannot go inside itself.");
  return { deck, decks };
}

export async function createDeck(actor: Actor, id: string, input: { name?: unknown; language?: unknown }): Promise<void> {
  const { connection, shelf } = await shelfOf(actor, id);
  const name = readName(input.name);
  if ((await shelf.list(connection)).some((d) => d.name === name)) throw new InvalidInput("There is already a deck with that name.");
  await shelf.create(connection, name);
  const language = normalizeLanguage(typeof input.language === "string" ? input.language : "");
  if (!language || !BY_DECK.includes(connection.type)) return;
  // In Anki the name is all it takes, and elsewhere a new deck has an id of its own.
  const made = connection.type === "anki" ? { id: name } : (await shelf.list(connection)).find((d) => d.name === name);
  if (made) await countDeck(connection, made, language);
}

export async function renameDeck(actor: Actor, id: string, input: { deck?: unknown; name?: unknown }): Promise<void> {
  const { connection, shelf } = await shelfOf(actor, id);
  const name = readName(input.name);
  const { deck, decks } = await find(connection, shelf, input.deck, name);
  if (deck.name === name) return;
  await shelf.rename(connection, deck.id, name);
  if (connection.type === "anki") return followRename(connection, deck.name, name);
  // Everywhere else a deck keeps its id. Those inside it are called after it.
  const moved = decks.filter((d) => isPartOf(d.name, deck.name));
  await query("UPDATE word_deliveries w SET deck_name = t.name FROM unnest($2::text[], $3::text[]) AS t(id, name) WHERE w.connection_id = $1 AND w.deck = t.id", [connection.id, moved.map((d) => d.id), moved.map((d) => name + d.name.slice(deck.name.length))]);
}

type Remembered = { config: Record<string, unknown>; state: Record<string, unknown> };

/** Changes the names of decks this connection remembers. Returning null forgets one. */
const remember = (c: Connection, change: (name: string) => string | null, also?: (db: Parameters<Parameters<typeof transaction>[0]>[0]) => Promise<unknown>) =>
  transaction(async (db) => {
    const { config, state } = (await db.query<Remembered>("SELECT config, state FROM connections WHERE id = $1 FOR UPDATE", [c.id])).rows[0]!;
    for (const key of KEPT_BY_DECK) if (config[key]) config[key] = Object.fromEntries(Object.entries(config[key]).flatMap(([deck, choice]) => { const name = change(deck); return name === null ? [] : [[name, choice]]; }));
    if (config.wordDeck) config.wordDeck = change(str(config, "wordDeck")) ?? "";
    if (Array.isArray(state.synced)) state.synced = (state.synced as string[]).map(change).filter((name) => name !== null);
    if (Array.isArray(state.undecided)) state.undecided = (state.undecided as Undecided[]).map((d) => ({ ...d, deck: change(d.deck) })).filter((d) => d.deck !== null);
    await db.query("UPDATE connections SET config = $2, state = $3 WHERE id = $1", [c.id, JSON.stringify(config), JSON.stringify(state)]);
    await also?.(db);
  });

/** Reviews are stored under the deck's name. Left under the old one, the last two weeks would be logged again under the new one. */
export const followRename = (c: Connection, from: string, to: string) =>
  remember(c, (name) => (isPartOf(name, from) ? to + name.slice(from.length) : name), async (db) => {
    const moved = "CASE WHEN deck = $2 OR starts_with(deck, $2 || '::') THEN $3 || substr(deck, length($2) + 1) ELSE deck END";
    await db.query(`UPDATE word_deliveries SET deck = ${moved}, deck_name = ${moved} WHERE connection_id = $1`, [c.id, from, to]);
    await db.query(`UPDATE saved_words SET deck = ${moved} WHERE deck_connection = $1`, [c.id, from, to]);
    await db.query(
      `UPDATE entries e SET external_id = $3 || substr(e.external_id, length($2) + 1),
         series = CASE WHEN e.series = $4 OR starts_with(e.series, $4 || '::') THEN $5 || substr(e.series, length($4) + 1) ELSE e.series END
       WHERE e.user_id = $1 AND starts_with(e.external_id, $2) AND substr(e.external_id, length($2) + 1) ~ '^(::.*)?:\\d{4}-\\d{2}-\\d{2}$'
         -- A deck that had this name before may have been studied on the same day.
         AND NOT EXISTS (SELECT 1 FROM entries o WHERE o.user_id = e.user_id AND o.external_id = $3 || substr(e.external_id, length($2) + 1))`,
      [c.user_id, `anki:${c.id}:${from}`, `anki:${c.id}:${to}`, from, to],
    );
    // A day deleted from History would come back under the new name.
    await db.query(
      `UPDATE deleted_viewings d SET external_id = $3 || substr(d.external_id, length($2) + 1)
       WHERE d.user_id = $1 AND starts_with(d.external_id, $2) AND substr(d.external_id, length($2) + 1) ~ '^(::.*)?:\\d{4}-\\d{2}-\\d{2}$'
         AND NOT EXISTS (SELECT 1 FROM deleted_viewings o WHERE o.user_id = d.user_id AND o.external_id = $3 || substr(d.external_id, length($2) + 1))`,
      [c.user_id, `anki:${c.id}:${from}`, `anki:${c.id}:${to}`],
    );
  });

export async function removeDeck(actor: Actor, id: string, input: { deck?: unknown }): Promise<void> {
  const { connection, shelf } = await shelfOf(actor, id);
  const { deck, decks } = await find(connection, shelf, input.deck), isIn = (id: string) => holds(decks, deck, id);
  // It would come back with the next word, or every word after it would fail.
  if (destination(connection, decks, deck).needed) throw new InvalidInput("Saved words go to this deck. Choose another place for them first.");
  if (connection.type === "anki") await noteRemoval(connection.id);
  await shelf.remove(connection, deck.id);
  await remember(connection, (id) => (isIn(id) ? null : id));
  // The cards went with it. Their words stay in the list, marked as having none, and words still on their way go where saved words go.
  const all = decks.filter((d) => isIn(d.id)).map((d) => d.id), inIt = "(deck = ANY($2::text[]) OR starts_with(deck, $3 || '::'))";
  await query(`UPDATE word_deliveries SET error = 'Its deck was deleted.', card = NULL WHERE connection_id = $1 AND error IS NULL AND ${inIt}`, [connection.id, all, deck.id]);
  await query(`UPDATE saved_words SET deck_connection = NULL, deck = NULL WHERE deck_connection = $1 AND ${inIt}`, [connection.id, all, deck.id]);
}
