import { createHash } from "node:crypto";
import { saysOnCards, stillSays, type Say } from "./cardWords";
import { onCommons } from "./commons";
import { loadConnection, open } from "./connections";
import { one, query, transaction } from "./db";
import { dictionaryReady } from "./dictionary";
import { InvalidInput } from "./entries";
import { hasDictionary } from "./languages";
import type { WordFields } from "./learned";
import { readKey, sayKey, UNASKED } from "./recordings";
import { SOURCES } from "./sources";
import { deckAround, deckMap } from "./sources/anki";
import type { CardText, Connection, Deck, Voices } from "./sources/types";
import { isWanted, type VoiceState } from "./voiceCounts";

/**
 * Voice recordings on flashcards that are there already: which decks get them,
 * which cards are in those, and putting recordings on and taking them off
 * again. Finding the recordings is in recordings.ts.
 */

type Actor = { id: string; is_admin: boolean };

export const deckKey = (deck: Deck) => deck.key ?? deck.id;
const keyed = (decks: Deck[]) => decks.map((d) => ({ name: d.name, key: deckKey(d) }));
const isNested = (connection: Connection) => connection.type === "anki";

/** The languages a deck can be in, as far as recordings can be found in them. In Anki it can be set to one. */
export function languagesOf(connection: Connection, deck: Deck, mine: string[]): string[] {
  const set = deckMap(connection.config), around = deckAround(deck.name, set), language = isNested(connection) ? (set[deck.name] ?? (around && set[around])) : null;
  return (language ? [language] : mine).filter((l) => hasDictionary(l) && onCommons(l));
}

const mineOf = async (userId: string) => (await query<{ language: string }>("SELECT language FROM user_languages WHERE user_id = $1 ORDER BY position", [userId])).map((r) => r.language);

const wantedOf = async (id: string) => Object.fromEntries((await query<{ deck: string; wanted: boolean }>("SELECT deck, wanted FROM recorded_decks WHERE connection_id = $1", [id])).map((r) => [r.deck, r.wanted]));

/** Waiting for nothing but its turn: every recording has been looked for, and there is one. */
const READY = `c.state = 'waiting' AND EXISTS (SELECT 1 FROM recordings r WHERE r.say = ANY(c.says) AND r.audio IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM unnest(c.says) s(say) LEFT JOIN recordings r ON r.say = s.say WHERE ${UNASKED})`;

/** From the database alone, so the page can ask every few seconds. Null for apps that take no recordings. */
export async function voiceState(connection: Connection): Promise<VoiceState | null> {
  if (!SOURCES[connection.type]?.voices) return null;
  const [wanted, rows, state] = await Promise.all([
    wantedOf(connection.id),
    query<{ deck: string; cards: number; done: number; ours: number; busy: boolean }>(
      `SELECT deck, sum(cards)::int AS cards, COALESCE(sum(cards) FILTER (WHERE state IN ('had', 'added')), 0)::int AS done, COALESCE(sum(cards) FILTER (WHERE state IN ('added', 'leaving')), 0)::int AS ours,
         bool_or(state IN ('unread', 'leaving') OR (${READY}) OR (state = 'waiting' AND EXISTS (SELECT 1 FROM unnest(c.says) s(say) LEFT JOIN recordings r ON r.say = s.say WHERE ${UNASKED}))) AS busy
       FROM card_recordings c WHERE connection_id = $1 GROUP BY deck`, [connection.id]),
    one<{ at: string | null }>("SELECT state->>'voicesAt' AS at FROM connections WHERE id = $1", [connection.id]),
  ]);
  return { wanted, counts: Object.fromEntries(rows.map(({ deck, ...count }) => [deck, count])), looking: !state?.at };
}

export const voiceStateFor = async (actor: Actor, id: string) => voiceState(await loadConnection(actor, id));

/** The deck asked for, with what is needed to know which others follow it. */
async function deckOf(actor: Actor, id: string, asked: unknown) {
  const connection = await loadConnection(actor, id), source = SOURCES[connection.type];
  if (!source?.voices || !source.decks) throw new InvalidInput("This app takes no recordings.");
  const decks = await source.decks.list(connection), deck = decks.find((d) => d.id === asked);
  if (!deck) throw new InvalidInput("That deck is no longer there.");
  const inside = isNested(connection) ? decks.filter((d) => d.name.startsWith(`${deck.name}::`)) : [];
  return { connection, decks, deck, inside };
}

/** Turns a deck on or off, together with everything inside it. */
export async function setVoices(actor: Actor, id: string, input: { deck?: unknown; on?: unknown }): Promise<void> {
  const { connection, decks, deck, inside } = await deckOf(actor, id, input.deck);
  const on = input.on === true, all = [deck, ...inside], mine = await mineOf(connection.user_id);
  if (on && !all.some((d) => languagesOf(connection, d, mine).length)) throw new InvalidInput("There are no recordings for that language.");
  const { [deckKey(deck)]: _, ...others } = await wantedOf(connection.id);
  for (const d of inside) delete others[deckKey(d)];
  // Nothing to keep where it would be the same anyway.
  const follows = isWanted({ name: deck.name, key: deckKey(deck) }, keyed(decks), others, isNested(connection)) === on;
  await transaction(async (db) => {
    await db.query("DELETE FROM recorded_decks WHERE connection_id = $1 AND deck = ANY($2::text[])", [connection.id, all.map(deckKey)]);
    if (!follows) await db.query("INSERT INTO recorded_decks (connection_id, deck, wanted) VALUES ($1, $2, $3)", [connection.id, deckKey(deck), on]);
    if (on) {
      await db.query("UPDATE card_recordings SET state = 'added' WHERE connection_id = $1 AND deck = ANY($2::text[]) AND state = 'leaving'", [connection.id, all.map(deckKey)]);
      await db.query("UPDATE connections SET state = state - 'voicesAt' WHERE id = $1", [connection.id]);
    } else await db.query("DELETE FROM card_recordings WHERE connection_id = $1 AND deck = ANY($2::text[]) AND state NOT IN ('added', 'leaving', 'refused')", [connection.id, all.map(deckKey)]);
  });
}

/** Takes what Zuke added off the cards of a deck that is off, and of those inside it that are off too. */
export async function removeVoices(actor: Actor, id: string, input: { deck?: unknown }): Promise<void> {
  const { connection, decks, deck, inside } = await deckOf(actor, id, input.deck);
  const wanted = await wantedOf(connection.id), off = [deck, ...inside].filter((d) => !isWanted({ name: d.name, key: deckKey(d) }, keyed(decks), wanted, isNested(connection)));
  if (!off.includes(deck)) throw new InvalidInput("Turn voice recordings off first.");
  await query("UPDATE card_recordings SET state = 'leaving', since = now() WHERE connection_id = $1 AND deck = ANY($2::text[]) AND state = 'added'", [connection.id, off.map(deckKey)]);
}

// ------------------------------------------------------------- for the worker

/** Without Zuke's own recordings, which are no change to what the card is about. */
const seenOf = (text: CardText) => createHash("md5").update(JSON.stringify(text.fields.map((f) => f.replace(/(?: |&nbsp;)?\[sound:zuke-said-[^\]]*\]/g, "").trim()))).digest("hex");

/** Where fewer cards than this are in the main language of a deck, some may well be in another one. */
const MAINLY = 0.8;

/** What to say for the cards of one deck, in the language they were read in before, or else the one whose words are on most of them. */
async function read(connection: Connection, deck: Deck, texts: CardText[], mine: string[], fields: WordFields): Promise<Map<string, string[]>> {
  const can = languagesOf(connection, deck, mine), ready: string[] = [];
  for (const language of can) if (await dictionaryReady(language)) ready.push(language);
  const before = ready.length > 1 ? await query<{ language: string | null; cards: number }>(
    "SELECT says[1]::jsonb->>0 AS language, count(*)::int AS cards FROM card_recordings WHERE connection_id = $1 AND deck = $2 AND state <> 'unread' GROUP BY 1 ORDER BY 2 DESC", [connection.id, deckKey(deck)]) : [];
  const found = new Map<string, Map<string, Say[]>>();
  for (const l of ready) found.set(l, await saysOnCards(texts, l, fields));
  const count = (l: string) => [...found.get(l)!.values()].filter((s) => s.length).length;
  const known = before.find((b) => b.language && ready.includes(b.language)), language = known?.language ?? [...ready].sort((a, b) => count(b) - count(a))[0];
  if (!language) return new Map();
  // In a deck of several languages, a word that is one in two of them could be said in the wrong one.
  const mixed = (known?.cards ?? 0) + count(language) < MAINLY * (before.reduce((n, b) => n + b.cards, 0) + texts.length);
  const isOpen = (card: string) => mixed && ready.some((l) => l !== language && found.get(l)!.get(card)?.length);
  return new Map([...found.get(language)!].map(([card, says]) => [card, isOpen(card) ? [] : says.map((s) => sayKey(language, s))]));
}

/** Decides about cards that are new, or say something else than before. */
async function takeIn(connection: Connection, deck: Deck, texts: CardText[], mine: string[]): Promise<void> {
  if (!texts.length) return;
  const fields = { ...((connection.state.voiceFields as WordFields | undefined) ?? {}) }, had = JSON.stringify(fields);
  const says = await read(connection, deck, texts, mine, fields);
  // Found with one of Zuke's on it, a card can be from a backup, or from right before Zuke was stopped.
  const state = (t: CardText) => (t.ours ? "added" : t.spoken ? "had" : "waiting");
  await query(
    `INSERT INTO card_recordings (connection_id, card, deck, cards, state, says, seen)
     SELECT $1, t.card, $2, t.cards, t.state, ARRAY(SELECT jsonb_array_elements_text(t.says)), t.seen FROM jsonb_to_recordset($3::jsonb) AS t(card TEXT, cards INTEGER, state TEXT, says JSONB, seen TEXT)
     ON CONFLICT (connection_id, card) DO UPDATE SET deck = EXCLUDED.deck, cards = EXCLUDED.cards, state = EXCLUDED.state, says = EXCLUDED.says, seen = EXCLUDED.seen, since = now()`,
    [connection.id, deckKey(deck), JSON.stringify(texts.map((t) => ({ card: t.card, cards: t.count, state: state(t), says: says.get(t.card) ?? [], seen: seenOf(t) })))],
  );
  connection.state.voiceFields = fields;
  if (JSON.stringify(fields) !== had) await query("UPDATE connections SET state = jsonb_set(state, '{voiceFields}', $2) WHERE id = $1", [connection.id, JSON.stringify(fields)]);
}

type Row = { card: string; deck: string; state: string; says: string[]; seen: string | null };

const languageIn = (says: string[]) => (says[0] ? readKey(says[0]).language : "");

/** Looks again at cards that were read before. */
async function reread(connection: Connection, deck: Deck, texts: CardText[], rows: Map<string, Row>, mine: string[]): Promise<void> {
  const other: CardText[] = [];
  for (const text of texts) {
    const row = rows.get(text.card), seen = seenOf(text);
    if (!row || row.state === "leaving" || row.state === "unread") continue;
    const same = row.seen === seen || (row.says.length > 0 && stillSays(text, row.says.map(readKey), languageIn(row.says)));
    const save = (state: string) => query("UPDATE card_recordings SET state = $3, seen = $4 WHERE connection_id = $1 AND card = $2 AND state = $5", [connection.id, text.card, state, seen, row.state]);
    if (row.state === "added") {
      if (!text.ours && same) await save("refused");
      else if (!text.ours) other.push(text);
      // Of another word by now, so what it says is wrong. The card is new to Zuke once that is gone.
      else if (!same) await query("UPDATE card_recordings SET state = 'leaving', since = now() WHERE connection_id = $1 AND card = $2", [connection.id, text.card]);
      else if (row.seen !== seen) await save("added");
    } else if (row.state === "refused" ? !same : row.seen !== seen || (row.state === "had") !== text.spoken) other.push(text);
  }
  await takeIn(connection, deck, other, mine);
}

/** So many cards that left a deck are looked for each time, since Mochi has to be asked about each. */
const LOST_AT_ONCE = 50;
const DAY_MS = 86400_000;

/** A deck can change its language, and somebody can start to learn another one. `before` is what it was when its cards were read. */
async function readAnew(connection: Connection, key: string, languages: string[], before: string | undefined): Promise<void> {
  if (before !== undefined && before !== languages.join()) await query("UPDATE card_recordings SET state = 'unread' WHERE connection_id = $1 AND deck = $2 AND state = 'waiting'", [connection.id, key]);
  await query("UPDATE card_recordings SET state = 'leaving', since = now() WHERE connection_id = $1 AND deck = $2 AND state = 'added' AND NOT says[1]::jsonb->>0 = ANY($3::text[])", [connection.id, key, languages]);
}

/**
 * Finds the cards that came to the decks that are on, those that changed, and
 * those that are gone. False when a deck has to wait for a dictionary: without
 * it, its words would seem to be none, or to be words of another language.
 */
export async function lookAtDecks(connection: Connection): Promise<boolean> {
  const source = SOURCES[connection.type]!, voices = source.voices!;
  const [decks, wanted, mine] = [await source.decks!.list(connection), await wantedOf(connection.id), await mineOf(connection.user_id)];
  const loaded = new Set((await query<{ language: string }>("SELECT language FROM dictionary_versions")).map((r) => r.language));
  const all = decks.filter((d) => isWanted({ name: d.name, key: deckKey(d) }, keyed(decks), wanted, isNested(connection)) && languagesOf(connection, d, mine).length);
  const on = all.filter((d) => languagesOf(connection, d, mine).every((l) => loaded.has(l))), complete = on.length === all.length;
  const languages = Object.fromEntries(on.map((d) => [deckKey(d), languagesOf(connection, d, mine)]));
  for (const [key, now] of Object.entries(languages)) await readAnew(connection, key, now, (connection.state.voiceLanguages as Record<string, string> | undefined)?.[key]);
  const rows = new Map((await query<Row>("SELECT card, deck, state, says, seen FROM card_recordings WHERE connection_id = $1", [connection.id])).map((r) => [r.card, r]));
  const there = new Set<string>(), now = Date.now();
  const checkEdits = now - (Date.parse(String(connection.state.voicesEdited ?? "")) || 0) > DAY_MS;
  for (const deck of on) {
    const cards = (await voices.cards(connection, deck)).filter((c) => !there.has(c.card)), key = deckKey(deck);
    for (const { card } of cards) there.add(card);
    const fresh = cards.filter((c) => !rows.has(c.card)), known = cards.filter((c) => rows.has(c.card));
    await query("INSERT INTO card_recordings (connection_id, card, deck) SELECT $1, card, $2 FROM unnest($3::text[]) card ON CONFLICT DO NOTHING", [connection.id, key, fresh.filter((c) => !c.text).map((c) => c.card)]);
    await query("UPDATE card_recordings SET deck = $2 WHERE connection_id = $1 AND card = ANY($3::text[]) AND deck <> $2", [connection.id, key, known.map((c) => c.card)]);
    await takeIn(connection, deck, fresh.flatMap((c) => c.text ?? []), mine);
    const edited = !voices.edited ? known.flatMap((c) => c.text ?? []) : checkEdits ? await voices.read(connection, (await voices.edited(connection, deck)).filter((c) => rows.has(c))) : [];
    await reread(connection, deck, edited, rows, mine);
  }
  const names = new Set(decks.map(deckKey)), onKeys = new Set(on.map(deckKey));
  const lost = [...rows.values()].filter((r) => !there.has(r.card) && (onKeys.has(r.deck) || !names.has(r.deck)));
  // One with something of Zuke's on it can have gone to another deck, where it can still be taken off.
  const [marked, others] = [lost.filter((r) => ["added", "leaving", "refused"].includes(r.state)).slice(0, LOST_AT_ONCE), lost.filter((r) => !["added", "leaving", "refused"].includes(r.state))];
  const found = marked.length ? await voices.whereabouts(connection, marked.map((r) => r.card), decks) : new Map<string, string>();
  for (const [card, deck] of found) await query("UPDATE card_recordings SET deck = $3 WHERE connection_id = $1 AND card = $2", [connection.id, card, deck]);
  await query("DELETE FROM card_recordings WHERE connection_id = $1 AND card = ANY($2::text[])", [connection.id, [...others, ...marked.filter((r) => !found.has(r.card))].map((r) => r.card)]);
  await transaction(async (db) => {
    // Turned on in the meantime, another deck would have to wait for the next time.
    const same = (await db.query<{ deck: string; wanted: boolean }>("SELECT deck, wanted FROM recorded_decks WHERE connection_id = $1 FOR UPDATE", [connection.id])).rows;
    if (same.length !== Object.keys(wanted).length || same.some((r) => wanted[r.deck] !== r.wanted)) return;
    await db.query("UPDATE connections SET state = state || $2::jsonb WHERE id = $1", [connection.id, JSON.stringify({ ...(complete ? { voicesAt: new Date(now).toISOString() } : {}), voiceLanguages: Object.fromEntries(Object.entries(languages).map(([key, l]) => [key, l.join()])), ...(checkEdits ? { voicesEdited: new Date(now).toISOString() } : {}) })]);
  });
  return complete;
}

const TYPES = Object.entries(SOURCES).filter(([, s]) => s.voices).map(([type]) => type);
type Stored = Parameters<typeof open>[0];
/** Anki only answers while it is open. A failed poll says that it is not, and the next good one that it is again. */
const REACHABLE = "a.enabled AND a.last_error IS NULL AND a.last_ok_at IS NOT NULL";
const retryAt = new Map<string, number>();
const RETRY_MS = 60_000, LOOK_AGAIN_MS = 5 * RETRY_MS;
/** Those with a deck that waits for a dictionary. The cards of their other decks go on meanwhile. */
const lookAt = new Map<string, number>();
const rested = (row: { id: string }) => Date.now() >= (retryAt.get(row.id) ?? 0);

/** For the worker: looks through the decks of the connection that has waited the longest, if any is due. */
export async function lookAtNextDecks(): Promise<void> {
  for (const type of TYPES) {
    const rows = await query<Stored>(
      `SELECT a.* FROM connections a WHERE ${REACHABLE} AND a.type = $1 AND EXISTS (SELECT 1 FROM recorded_decks d WHERE d.connection_id = a.id AND d.wanted)
       AND COALESCE((a.state->>'voicesAt')::timestamptz, 'epoch') < now() - make_interval(mins => $2) ORDER BY a.state->>'voicesAt' NULLS FIRST`, [type, SOURCES[type]!.voices!.minutes],
    );
    const row = rows.find((r) => rested(r) && Date.now() >= (lookAt.get(r.id) ?? 0));
    if (!row) continue;
    retryAt.set(row.id, Date.now() + LOOK_AGAIN_MS);
    if (await lookAtDecks(open(row))) lookAt.delete(row.id);
    else lookAt.set(row.id, Date.now() + RETRY_MS);
    retryAt.delete(row.id);
  }
}

const READ_AT_ONCE = 250, CHANGE_AT_ONCE = 20;
type Task = Pick<Row, "card" | "deck" | "state" | "says"> & { cards: number };

async function readNew(connection: Connection, tasks: Task[]): Promise<void> {
  const source = SOURCES[connection.type]!, decks = new Map((await source.decks!.list(connection)).map((d) => [deckKey(d), d]));
  const mine = await mineOf(connection.user_id), texts = new Map((await source.voices!.read(connection, tasks.map((t) => t.card))).map((t) => [t.card, t]));
  for (const [key, some] of Map.groupBy(tasks, (t) => t.deck)) {
    const deck = decks.get(key);
    if (deck) await takeIn(connection, deck, some.flatMap((t) => texts.get(t.card) ?? []), mine);
    await forget(connection, some.filter((t) => !deck || !texts.has(t.card)));
  }
}
const forget = (connection: Connection, tasks: Task[]) => query("DELETE FROM card_recordings WHERE connection_id = $1 AND card = ANY($2::text[])", [connection.id, tasks.map((t) => t.card)]);

async function takeOff(connection: Connection, task: Task): Promise<void> {
  await SOURCES[connection.type]!.voices!.remove(connection, task.card);
  // Even if its deck was turned on again meanwhile, since then the card is found as a new one.
  await forget(connection, [task]);
}

async function putOn(connection: Connection, { card, deck, cards, says }: Task): Promise<void> {
  const found = new Map((await query<{ say: string; audio: Buffer }>("SELECT say, audio FROM recordings WHERE say = ANY($1::text[]) AND audio IS NOT NULL", [says])).map((r) => [r.say, r.audio]));
  const sounds = says.flatMap((say) => found.get(say) ?? []).map((audio) => ({ name: createHash("sha256").update(audio).digest("hex").slice(0, 12), audio }));
  const result = await SOURCES[connection.type]!.voices!.add(connection, card, sounds, (text) => stillSays(text, says.map(readKey), languageIn(says)));
  if (result === "added") {
    // Noted even where its deck was turned off meanwhile, so that it can be taken off again.
    await query(
      `INSERT INTO card_recordings (connection_id, card, deck, cards, state, says) VALUES ($1, $2, $3, $4, 'added', $5)
       ON CONFLICT (connection_id, card) DO UPDATE SET state = 'added'`, [connection.id, card, deck, cards, says],
    );
  } else if (result === "gone") await query("DELETE FROM card_recordings WHERE connection_id = $1 AND card = $2", [connection.id, card]);
  else if (result === "other") await query("UPDATE card_recordings SET state = 'unread' WHERE connection_id = $1 AND card = $2", [connection.id, card]);
  // With nothing to say, it waits for nothing until somebody changes it.
  else await query("UPDATE card_recordings SET state = $3, says = CASE $3 WHEN 'had' THEN says ELSE '{}' END WHERE connection_id = $1 AND card = $2", [connection.id, card, result === "spoken" ? "had" : "waiting"]);
}

/** For the worker: a few cards of one connection. New ones are read, and recordings are put on others or taken off. Says whether there was anything to do. */
export async function workOnCards(): Promise<boolean> {
  const work = `c.since <= now() AND (c.state IN ('unread', 'leaving') OR (${READY}))`;
  const rows = await query<Stored>(`SELECT a.* FROM connections a WHERE ${REACHABLE} AND a.type = ANY($1) AND EXISTS (SELECT 1 FROM card_recordings c WHERE c.connection_id = a.id AND ${work})`, [TYPES]);
  const row = rows.find(rested);
  if (!row) return false;
  const connection = open(row);
  const tasks = await query<Task>(`SELECT c.card, c.deck, c.state, c.says, c.cards FROM card_recordings c WHERE c.connection_id = $1 AND ${work} ORDER BY c.since, c.card LIMIT ${READ_AT_ONCE}`, [connection.id]);
  let at: Task[] = [];
  try {
    at = tasks.filter((t) => t.state === "unread");
    if (at.length) await readNew(connection, at);
    for (const task of tasks.filter((t) => t.state !== "unread").slice(0, CHANGE_AT_ONCE)) {
      at = [task];
      await (task.state === "leaving" ? takeOff : putOn)(connection, task);
    }
  } catch (err) {
    // The app may be closed, or this one card is the trouble. The others go first next time.
    retryAt.set(row.id, Date.now() + RETRY_MS);
    await query("UPDATE card_recordings SET since = now() + interval '1 hour' WHERE connection_id = $1 AND card = ANY($2::text[])", [connection.id, at.map((t) => t.card)]);
    throw err;
  }
  return true;
}
