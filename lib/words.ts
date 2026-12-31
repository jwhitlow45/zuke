import { randomUUID } from "node:crypto";
import type { SavedWord } from "./cards";
import { AudioPending, audioOf, readMoment, youtubeAudio } from "./clips";
import { open } from "./connections";
import { query, one, transaction } from "./db";
import { audioIn, WITH_AUDIO } from "./deckAudio";
import { InvalidInput, webUrl } from "./entries";
import { sameWord, videoOf, writtenInKana, type KnownWord } from "./known";
import { normalizeLanguage } from "./languages";
import { BY_DECK, CATALOG, WITH_DECKS } from "./sources/catalog";
import { SOURCES } from "./sources";
import { deckLanguage, deckMap } from "./sources/deckLanguages";
import { lookupKey } from "./spelling";
import { AUTOMATIC, automaticDeck, str, WordRefused, type Connection, type Deck, type SentCard } from "./sources/types";
import { formOf } from "./wordForm";

/** Words saved from transcripts, and getting them into flashcard apps. */

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\0/g, "").trim().slice(0, max) : "") || null;

/** Saving the same word from the same sentence twice keeps the first one, even when both arrive at once. */
export async function saveWord(userId: string, input: Record<string, unknown>): Promise<string> {
  const language = normalizeLanguage(text(input.language, 20));
  const word = text(input.word, 200);
  if (!language || !word) throw new InvalidInput("There is no word to save.");
  const sentence = text(input.sentence, 1000) ?? "";
  const picked = input.deck && typeof input.deck === "object" ? (input.deck as Record<string, unknown>) : {};
  const deck = text(picked.deck, 200);
  // Only a deck app of this person's own. Whether the deck is still there is for the app to say when the card goes.
  const app = deck && typeof picked.connection === "string"
    ? (await one<{ id: string }>("SELECT id FROM connections WHERE id::text = $1 AND user_id = $2 AND type = ANY($3::text[])", [picked.connection, userId, WITH_DECKS]))?.id ?? null
    : null;
  const moment = readMoment(input.heard_at);
  const row = await one<{ id: string }>(
    `INSERT INTO saved_words (user_id, language, word, reading, meaning, sentence, matched, title, url, image_url, deck_connection, deck, heard_at, card_after, highlighted)
     VALUES ($1, $2, $3, $4::text, $5, $6, $7, $8, $9, $10, $11, $12, $13, CASE WHEN $14 THEN now() + interval '2 minutes' END,
       NOT EXISTS (SELECT 1 FROM saved_words o WHERE o.user_id = $1 AND o.language = $2 AND o.word = $3 AND COALESCE(o.reading, '') = COALESCE($4::text, '') AND NOT o.highlighted))
     -- An update that changes nothing, because only then is the id of the first one returned.
     ON CONFLICT (user_id, language, word, COALESCE(reading, ''), md5(sentence)) DO UPDATE SET word = EXCLUDED.word RETURNING id`,
    [userId, language, word, text(input.reading, 200), text(input.meaning, 1000) ?? "", sentence, text(input.matched, 200), text(input.title, 300), webUrl(input.url), webUrl(input.image_url), app, app && deck, moment && JSON.stringify(moment), Boolean(input.recording || input.seen_at)],
  );
  return row!.id;
}

/** Where a word's card goes in one app: the deck picked on saving it, or else where that app puts saved words. */
export function deckFor(connection: Pick<Connection, "id" | "type" | "config">, word: Pick<SavedWord, "language" | "deck_connection" | "deck">): string {
  if (word.deck_connection === connection.id && word.deck) return word.deck;
  const chosen = str(connection.config, "wordDeck");
  return chosen === AUTOMATIC ? automaticDeck(word.language, connection.type) : chosen;
}

/** Zuke's own deck goes by its name until it is there, and in Anki for good. Elsewhere it then has an id like any other. */
export const deckThere = ({ config }: Pick<Connection, "config">, wanted: string, decks: Deck[]): Deck | undefined =>
  decks.find((d) => d.id === wanted) ?? (str(config, "wordDeck") === AUTOMATIC ? decks.find((d) => d.name === wanted && !d.builtIn) : undefined);

const COLUMNS = "w.id, w.language, w.word, w.reading, w.meaning, w.sentence, w.matched, w.title, w.url, w.image_url, w.created_at, w.deck_connection, w.deck";

/** Whether the cards of a saved word have audio from its video, as chosen for the word, or else as it came out. Null when there is none to have, or no app with cards that play any. */
const ON_CARD = `CASE WHEN (a.audio IS NOT NULL OR (a.word_id IS NULL AND (w.heard_at ? 'connection' OR (w.heard_at ? 'youtube' AND $3))))
    AND EXISTS (SELECT 1 FROM connections c WHERE c.user_id = w.user_id AND c.type = ANY($4::text[]))
  THEN COALESCE(w.with_audio, (a.audio IS NOT NULL OR EXISTS (SELECT 1 FROM youtube_clips y WHERE y.moment = w.heard_at AND y.language = w.language))
    AND COALESCE((SELECT bool_or(d.with_audio) FROM word_deliveries d JOIN connections c ON c.id = d.connection_id WHERE d.word_id = w.id AND d.error IS NULL AND c.type = ANY($4::text[])), true)) END`;

export type WordView = SavedWord & { highlighted: boolean; sent: { name: string; error: string | null; deck: string | null }[]; audio: boolean; audio_error: string | null; on_card: boolean | null };

/** One deck of one app. A deck holds the decks inside it too. */
export type DeckFilter = { connection: string; deck: string };

export const listWords = (userId: string, limit = 500, only: DeckFilter | null = null) =>
  query<WordView>(
    `SELECT ${COLUMNS}, w.highlighted, COALESCE((SELECT json_agg(json_build_object('name', c.name, 'error', d.error, 'deck', d.deck_name) ORDER BY d.sent_at)
       FROM word_deliveries d JOIN connections c ON c.id = d.connection_id WHERE d.word_id = w.id), '[]') AS sent,
       COALESCE(a.audio IS NOT NULL, false) AS audio, a.error AS audio_error, ${ON_CARD} AS on_card
     FROM saved_words w LEFT JOIN word_audio a ON a.word_id = w.id WHERE w.user_id = $1
       AND ($5::text IS NULL OR EXISTS (
         SELECT 1 FROM word_deliveries d JOIN connections c ON c.id = d.connection_id
         WHERE d.word_id = w.id AND d.connection_id::text = $5 AND d.error IS NULL AND (d.deck = $6 OR (c.type = 'anki' AND starts_with(d.deck, $6 || '::')) OR c.state->'around'->d.deck ? $6)))
     ORDER BY w.created_at DESC LIMIT $2`,
    [userId, limit, youtubeAudio(), WITH_AUDIO, only?.connection ?? null, only?.deck ?? null],
  );

export type WordDeck = DeckFilter & { app: string; name: string; words: number };

/** The decks saved words went into, to pick one from. */
export const wordDecks = (userId: string) =>
  query<WordDeck>(
    `SELECT d.connection_id::text AS connection, c.name AS app, d.deck, (array_agg(d.deck_name ORDER BY d.sent_at DESC))[1] AS name, count(*)::int AS words
     FROM word_deliveries d JOIN connections c ON c.id = d.connection_id
     WHERE c.user_id = $1 AND d.error IS NULL AND d.deck IS NOT NULL
     GROUP BY 1, 2, 3 ORDER BY lower(c.name), lower((array_agg(d.deck_name ORDER BY d.sent_at DESC))[1])`,
    [userId],
  );

/** Whether an app is connected that makes cards from saved words. */
export const takesWords = async (userId: string) =>
  (await one<{ any: boolean }>("SELECT EXISTS (SELECT 1 FROM connections WHERE user_id = $1 AND type = ANY($2::text[])) AS any", [userId, WITH_DECKS]))!.any;

export const countWords = async (userId: string) => (await one<{ n: number }>("SELECT count(*)::int AS n FROM saved_words WHERE user_id = $1", [userId]))!.n;

/** Everything needed to recognize the saved words of one language in a transcript, or only the one that was saved as `id`. */
export async function knownWords(userId: string, language: string, id: string | null = null): Promise<KnownWord[]> {
  const rows = await query<{ id: string; word: string; reading: string | null; matched: string | null; url: string | null; highlighted: boolean; on_card: boolean | null; apps: string[] }>(
    `SELECT w.id, w.word, w.reading, w.matched, w.url, w.highlighted, ${ON_CARD} AS on_card,
       ARRAY(SELECT c.name FROM word_deliveries d JOIN connections c ON c.id = d.connection_id WHERE d.word_id = w.id AND d.error IS NULL ORDER BY d.sent_at) AS apps
     FROM saved_words w LEFT JOIN word_audio a ON a.word_id = w.id WHERE w.user_id = $1 AND w.language = $2
       AND ($5::text IS NULL OR (w.word, COALESCE(w.reading, '')) = (SELECT o.word, COALESCE(o.reading, '') FROM saved_words o WHERE o.id::text = $5 AND o.user_id = $1))
     ORDER BY w.created_at`, [userId, language, youtubeAudio(), WITH_AUDIO, id],
  );
  const known = [...Map.groupBy(rows, (r) => `${r.word}/${r.reading ?? ""}`).values()].map((copies): KnownWord => ({
    ids: copies.map((c) => c.id), word: copies[0]!.word, reading: copies[0]!.reading, kana: copies.some((c) => c.matched !== null && writtenInKana(c.matched)), pos: [], entries: [], forms: [],
    videos: [...new Set(copies.flatMap((c) => videoOf(c.url) ?? []))], plain: copies.some((c) => !c.highlighted), audio: copies.every((c) => c.on_card === null) ? null : copies.some((c) => c.on_card), apps: [...new Set(copies.flatMap((c) => c.apps))],
  }));
  if (known.length === 0) return known;
  if (language === "ja") {
    const found = await query<{ term: string; id: number; kana: string[]; pos: string[] }>(
      `SELECT t.term, e.id, e.data->'kana' AS kana, jsonb_path_query_array(e.data, '$.senses[*].pos[*]') AS pos
       FROM dictionary_terms t JOIN dictionary_entries e ON e.id = t.entry_id WHERE t.term = ANY($1::text[])`,
      [known.map((k) => k.word)],
    );
    const byTerm = Map.groupBy(found, (f) => f.term);
    for (const k of known) {
      const read = k.reading?.split("、");
      const same = (byTerm.get(k.word) ?? []).filter((f) => !read || read.some((r) => f.kana.includes(r)));
      k.pos = [...new Set(same.flatMap((f) => f.pos))];
      k.entries = same.map((f) => f.id);
    }
    return known;
  }
  const keys = known.map((k) => lookupKey(k.word, language));
  const forms = await query<{ word: string; keys: string[] }>("SELECT word_key AS word, array_agg(DISTINCT key) AS keys FROM wiktionary_forms WHERE language = $1 AND word_key = ANY($2::text[]) GROUP BY word_key", [language, keys]);
  const byWord = new Map(forms.map((f) => [f.word, f.keys]));
  known.forEach((k, i) => { k.forms = byWord.get(keys[i]!) ?? []; });
  return known;
}

export const receivesWords = (c: Pick<Connection, "type" | "config">) => Boolean(SOURCES[c.type]?.send && str(c.config, "wordDeck"));

const PER_ROUND = 20;

/** Turns the highlight of a word on or off, whichever of its sentences was asked about. */
export const highlightWord = async (userId: string, id: string, on: boolean): Promise<boolean> =>
  (await query(
    `UPDATE saved_words w SET highlighted = $3 FROM saved_words o
     WHERE o.id::text = $1 AND o.user_id = $2 AND (w.user_id, w.language, w.word, COALESCE(w.reading, '')) = (o.user_id, o.language, o.word, COALESCE(o.reading, '')) RETURNING w.id`,
    [id, userId, on],
  )).length > 0;

/** Chooses for one word whether its cards have audio from the video, whatever its deck says. Cards that are there already follow with the next delivery. */
export const chooseAudio = async (userId: string, id: string, on: boolean): Promise<boolean> =>
  (await query("UPDATE saved_words SET with_audio = $3 WHERE id::text = $1 AND user_id = $2 RETURNING id", [id, userId, on])).length > 0;

/** Whether any card of a word is to have audio from its video. Null while Anki cannot be asked, which settles it once the card goes out. */
export async function wantsAudio(wordId: string): Promise<boolean | null> {
  const word = await one<Pick<SavedWord, "language" | "deck_connection" | "deck"> & { user_id: string; with_audio: boolean | null }>("SELECT user_id, language, deck_connection, deck, with_audio FROM saved_words WHERE id::text = $1", [wordId]);
  if (!word || word.with_audio !== null) return word?.with_audio ?? false;
  const rows = await query<Parameters<typeof open>[0]>("SELECT * FROM connections WHERE user_id = $1 AND enabled AND type = ANY($2::text[]) AND COALESCE(config->>'wordDeck', '') <> ''", [word.user_id, WITH_AUDIO]);
  // Without cards it is for the list of saved words.
  if (!rows.length) return true;
  const says = await Promise.all(rows.map(async (row) => { const c = open(row); return (await audioIn(c))(deckFor(c, word)); }).map((said) => said.catch(() => null)));
  return says.includes(true) || (says.includes(null) ? null : false);
}

/** Takes a word off the list, and its cards out of every app that has them. */
export async function removeWord(userId: string, id: string): Promise<boolean> {
  return transaction(async (db) => {
    // One at a time. Two copies of a word removed together would each leave the card to the other.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`remove words:${userId}`]);
    // Waits for one that is being sent right now, so that its card is known below.
    if (!(await db.query("SELECT 1 FROM saved_words WHERE id::text = $1 AND user_id = $2 FOR UPDATE", [id, userId])).rowCount) return false;
    await db.query(
      `INSERT INTO card_removals (connection_id, card, word, reading, deck)
       SELECT d.connection_id, d.card, w.word, w.reading, d.deck FROM word_deliveries d JOIN saved_words w ON w.id = d.word_id
       WHERE w.id = $1 AND d.error IS NULL
         -- The same word saved from another sentence can share the card.
         AND NOT EXISTS (
           SELECT 1 FROM word_deliveries o JOIN saved_words s ON s.id = o.word_id
           WHERE o.connection_id = d.connection_id AND o.word_id <> d.word_id AND o.error IS NULL
             AND (o.card = d.card OR ((o.card IS NULL OR d.card IS NULL) AND s.language = w.language AND s.word = w.word)))`,
      [id],
    );
    await db.query("DELETE FROM saved_words WHERE id = $1", [id]);
    return true;
  });
}

async function removeCards(connection: Connection, stillMine: StillMine): Promise<void> {
  const { unsend } = SOURCES[connection.type]!;
  if (!unsend) return;
  const waiting = await query<SentCard & { id: string }>("SELECT id, card, word, reading, deck FROM card_removals WHERE connection_id = $1 ORDER BY id", [connection.id]);
  if (waiting.length === 0) return;
  await noteRemoval(connection.id);
  for (const { id, ...card } of waiting) {
    if (!(await stillMine())) return;
    await unsend(connection, card);
    await query("DELETE FROM card_removals WHERE id = $1", [id]);
  }
}

const AUDIO_CHANGED = "w.with_audio IS NOT NULL AND d.with_audio IS DISTINCT FROM w.with_audio AND d.error IS NULL";

/** Puts audio on cards that are there already, or takes it off, where somebody chose so for the word since. */
async function changeAudio(connection: Connection, stillMine: StillMine): Promise<void> {
  const { changeAudio: change } = SOURCES[connection.type]!;
  if (!change) return;
  const waiting = await query<SavedWord & { card: string | null; with_audio: boolean }>(
    `SELECT ${COLUMNS}, d.card, w.with_audio FROM word_deliveries d JOIN saved_words w ON w.id = d.word_id WHERE d.connection_id = $1 AND ${AUDIO_CHANGED} ORDER BY w.created_at`, [connection.id],
  );
  for (const { card, with_audio, ...word } of waiting) {
    if (!(await stillMine())) return;
    try {
      const audio = with_audio ? await audioOf(word.id) : null;
      // Without any, the card stays as it is.
      if (card && (audio || !with_audio)) await change(connection, word, card, audio);
    } catch (err) {
      if (err instanceof AudioPending) continue;
      throw err;
    }
    await query("UPDATE word_deliveries SET with_audio = $3 WHERE word_id = $1 AND connection_id = $2", [word.id, connection.id, with_audio]);
  }
}

/** Looking a word up in its sentence takes a moment, so many cards at once are spread over a few rounds. */
const FORMS_PER_ROUND = 50;

/** Explains on cards which form their word has in the sentence, on those that were there before Zuke did so too. */
async function addForms(connection: Connection, stillMine: StillMine): Promise<void> {
  const { addForm } = SOURCES[connection.type]!;
  if (!addForm) return;
  const waiting = await query<SavedWord & { card: string }>(
    `SELECT ${COLUMNS}, d.card FROM word_deliveries d JOIN saved_words w ON w.id = d.word_id WHERE d.connection_id = $1 AND d.with_form IS NULL AND d.card IS NOT NULL AND d.error IS NULL ORDER BY w.created_at`, [connection.id],
  );
  let done = 0;
  for (const { card, ...word } of waiting) {
    if (done >= FORMS_PER_ROUND || !(await stillMine())) return;
    const form = await formOf(word);
    // Its dictionary is still on the way.
    if (form === undefined) continue;
    if (form) await addForm(connection, word, card, form);
    await query("UPDATE word_deliveries SET with_form = $3 WHERE word_id = $1 AND connection_id = $2", [word.id, connection.id, form !== null]);
    done++;
  }
}

/** Makes a deck Zuke creates count as the language it is for, unless the deck around it already sees to that. */
export async function countDeck(connection: Connection, deck: Pick<Deck, "id" | "around">, language: string): Promise<void> {
  if (!BY_DECK.includes(connection.type) || deckLanguage(deck, deckMap(connection.config)).language === language) return;
  await query("UPDATE connections SET config = jsonb_set(config, '{decks}', COALESCE(config->'decks', '{}') || jsonb_build_object($2::text, $3::text)) WHERE id = $1", [connection.id, deck.id, language]);
}

/** Kept before cards are deleted, because their reviews vanish with them and the time already logged should stay. */
export const noteRemoval = (connectionId: string) => query("UPDATE connections SET state = state || jsonb_build_object('removed', $2::text) WHERE id = $1", [connectionId, new Date().toISOString()]);

/** The decks there are. Null for Anki, which knows a deck by its name and makes one that is not there. */
const decksThere = async (connection: Connection): Promise<Deck[] | null> => (connection.type === "anki" ? null : ((await SOURCES[connection.type]?.decks?.list(connection)) ?? null));

/** Makes Zuke's own deck for a language, in apps that do not make one with its first card. `decks` is brought up to date. */
async function makeOwnDeck(connection: Connection, decks: Deck[], language: string): Promise<string> {
  const shelf = SOURCES[connection.type]!.decks!, name = automaticDeck(language, connection.type);
  await shelf.create(connection, name);
  decks.splice(0, decks.length, ...(await shelf.list(connection)));
  const made = deckThere(connection, name, decks);
  if (!made) throw new Error("The new deck is not there yet.");
  await countDeck(connection, made, language);
  return made.id;
}

/** The cards of words spelled like this one and read another way: 辛い, からい, for 辛い, つらい. */
async function readOtherwise(connection: Connection, word: SavedWord): Promise<string[]> {
  const alike = await query<{ card: string; word: string; reading: string | null }>(
    `SELECT d.card, w.word, w.reading FROM word_deliveries d JOIN saved_words w ON w.id = d.word_id
     WHERE d.connection_id = $1 AND d.card IS NOT NULL AND w.user_id = $2 AND w.language = $3 AND w.word = $4`,
    [connection.id, connection.user_id, word.language, word.word],
  );
  const own = new Set(alike.filter((a) => sameWord(word, a)).map((a) => a.card));
  return alike.map((a) => a.card).filter((card) => !own.has(card));
}

/** How long a delivery may go without a sign of life. Longer than one card can take, even when every answer comes at the last moment. */
const TURN = "interval '5 minutes'";
/** Whether the turn is still this delivery's own. Asking also makes it last longer. */
type StillMine = () => Promise<boolean>;

/**
 * Removes the cards of removed words, then sends what this connection does not
 * have yet. Throws when the app cannot be reached, leaving the rest for next time.
 *
 * One delivery at a time for each connection, in the site and the worker
 * together, or a card could be made twice, or a word sent again before its old
 * card is gone. The turn is kept in a row and not by a lock: a lock needs a
 * database connection of its own for as long as the app takes to answer, and a
 * few words saved while Anki sleeps would use up every one the site has.
 * Whoever finds it taken leaves, and the one at it looks once more at the end.
 */
export async function deliverWords(connection: Connection): Promise<number> {
  if (!SOURCES[connection.type]?.send) return 0;
  const turn = randomUUID();
  const taken = await one<{ mine: boolean }>(
    `UPDATE connections SET deliver_again = COALESCE(delivering_until > now(), false),
       delivering = CASE WHEN delivering_until > now() THEN delivering ELSE $2 END,
       delivering_until = CASE WHEN delivering_until > now() THEN delivering_until ELSE now() + ${TURN} END
     WHERE id = $1 RETURNING delivering = $2 AS mine`,
    [connection.id, turn],
  );
  if (!taken?.mine) return 0;
  const stillMine = async () => (await query(`UPDATE connections SET delivering_until = now() + ${TURN} WHERE id = $1 AND delivering = $2 RETURNING id`, [connection.id, turn])).length > 0;
  let sent = 0;
  for (let current: Connection | null = connection; current; ) {
    let failure: unknown = null;
    try {
      sent += await deliverRound(current, stillMine);
      await addForms(current, stillMine);
    } catch (err) {
      failure = err;
    }
    const over = await query("UPDATE connections SET delivering = NULL, delivering_until = NULL WHERE id = $1 AND delivering = $2 AND NOT deliver_again RETURNING id", [connection.id, turn]);
    // Read again, because its settings may have changed since.
    const again: Parameters<typeof open>[0] | null = over.length ? null : await one(`UPDATE connections SET deliver_again = false, delivering_until = now() + ${TURN} WHERE id = $1 AND delivering = $2 RETURNING *`, [connection.id, turn]);
    if (!again && failure) throw failure;
    current = again && open(again);
  }
  return sent;
}

/** Tries at once, so a card is there, or gone, when the person looks. The worker does whatever could not be done now, and reports why. */
export async function sendWordsNow(userId: string) {
  const rows = await query<Parameters<typeof open>[0]>(`SELECT * FROM connections c WHERE user_id = $1 AND enabled AND (COALESCE(config->>'wordDeck', '') <> '' OR EXISTS (SELECT 1 FROM card_removals r WHERE r.connection_id = c.id)
    OR (c.type = ANY($2::text[]) AND EXISTS (SELECT 1 FROM word_deliveries d JOIN saved_words w ON w.id = d.word_id WHERE d.connection_id = c.id AND ${AUDIO_CHANGED})))`, [userId, WITH_AUDIO]);
  // Opened one by one, so that a key that cannot be read does not hold up the other apps.
  await Promise.allSettled(rows.map(async (r) => deliverWords(open(r))));
}

/** Oldest first, a few at a time. */
async function deliverRound(connection: Connection, stillMine: StillMine): Promise<number> {
  await removeCards(connection, stillMine);
  await changeAudio(connection, stillMine);
  if (!receivesWords(connection)) return 0;
  const only = CATALOG.find((c) => c.type === connection.type)?.language ?? null;
  const waiting = await query<SavedWord & { with_audio: boolean | null }>(
    `SELECT ${COLUMNS}, w.with_audio FROM saved_words w
     WHERE w.user_id = $1 AND ($3::text IS NULL OR w.language = $3) AND (w.card_after IS NULL OR w.card_after < now())
       AND NOT EXISTS (SELECT 1 FROM word_deliveries d WHERE d.word_id = w.id AND d.connection_id = $2)
     ORDER BY w.created_at`,
    [connection.user_id, connection.id, only],
  );
  const unplaced = await query<{ language: string }>(
    "SELECT DISTINCT w.language FROM word_deliveries d JOIN saved_words w ON w.id = d.word_id WHERE d.connection_id = $1 AND d.deck IS NULL AND d.error IS NULL",
    [connection.id],
  );
  if (waiting.length === 0 && unplaced.length === 0) return 0;
  const decks = await decksThere(connection);
  const nameOf = (deck: string) => decks?.find((d) => d.id === deck)?.name ?? deck;
  // Cards sent before Zuke kept their deck went where saved words went then, which is most likely where they go now.
  for (const { language } of unplaced) {
    const wanted = deckFor(connection, { language }), deck = (decks && deckThere(connection, wanted, decks)?.id) ?? wanted;
    await query(
      `UPDATE word_deliveries d SET deck = $3, deck_name = $4 FROM saved_words w
       WHERE w.id = d.word_id AND d.connection_id = $1 AND w.language = $2 AND d.deck IS NULL AND d.error IS NULL`,
      [connection.id, language, deck, nameOf(deck)],
    );
  }
  const own = str(connection.config, "wordDeck") === AUTOMATIC;
  let sent = 0, stranded = false, audioAt: Awaited<ReturnType<typeof audioIn>> | null = null;
  for (const word of waiting) {
    if (sent >= PER_ROUND || !(await stillMine())) break;
    let refused: string | null = null, card: string | null = null;
    // A deck deleted in the app itself takes nothing more. A word picked for it goes where saved words go, as
    // when it is deleted here. With that one gone too it waits for another choice, and holds up nothing else.
    const wanted = [deckFor(connection, word), deckFor(connection, { language: word.language })];
    const deck = !decks ? wanted[0]! : (wanted.map((d) => deckThere(connection, d, decks)?.id).find((d) => d !== undefined) ?? (own ? await makeOwnDeck(connection, decks, word.language) : undefined));
    if (deck === undefined) { stranded = true; continue; }
    audioAt ??= await audioIn(connection, decks ?? undefined);
    let audio: Buffer | null = null;
    const hear = async () => (audio = (word.with_audio ?? audioAt!(deck)) === false ? null : await audioOf(word.id));
    try {
      card = await SOURCES[connection.type]!.send!(connection, word, deck, { making: (made) => countDeck(connection, { id: made }, word.language), readOtherwise: await readOtherwise(connection, word), audio: hear });
    } catch (err) {
      // The worker sends the card once the sound is there.
      if (err instanceof AudioPending) continue;
      if (!(err instanceof WordRefused)) throw err;
      refused = err.message;
    }
    const kept = await query(
      "INSERT INTO word_deliveries (word_id, connection_id, error, card, deck, deck_name, with_audio) SELECT id, $2, $3, $4, $5, $6, $7 FROM saved_words WHERE id = $1 FOR KEY SHARE RETURNING word_id",
      [word.id, connection.id, refused, card, deck, nameOf(deck), audio !== null],
    );
    // Removed while it was on its way.
    if (!kept.length && !refused) await query("INSERT INTO card_removals (connection_id, card, word, reading, deck) VALUES ($1, $2, $3, $4, $5)", [connection.id, card, word.word, word.reading, deck]);
    sent++;
  }
  if (stranded) throw new Error("That deck is no longer there.");
  return sent;
}
