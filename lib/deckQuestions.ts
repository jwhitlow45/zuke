import { open } from "./connections";
import { one, query, transaction } from "./db";
import { guessLanguage, type Guess } from "./deckGuess";
import { dictionaryReady } from "./dictionary";
import { InvalidInput } from "./entries";
import { normalizeLanguage } from "./languages";
import { SOURCES } from "./sources";
import { decidedDecks, isDecided, isInside, UNCOUNTED } from "./sources/deckLanguages";
import type { Connection } from "./sources/types";

/**
 * Decks that have no language yet, and the question in Review which one they are
 * in. They count nothing until it is answered. What was found about them is kept
 * in the state of their connection, and the answer is the choice that the page
 * of decks writes too. So nothing is asked that was chosen there meanwhile.
 */

/** One deck by itself, without those inside it. `old` ones were there before anybody was asked. Nobody is asked about those until they are studied, since there can be many that were put aside long ago. */
export type Undecided = Guess & { deck: string; key: string; seen: string; old: boolean; cards: number; reviews: number; seconds: number };

/** One answer is for the deck and all those inside it. `decks` is how many of them have cards. */
export type DeckQuestion = { connection_id: string; source: string; deck: string; decks: number; language: string | null; by: Guess["by"]; cards: number; reviews: number; seconds: number };

/** The innermost deck that all of these are in, which can be the only one there is. */
function around(decks: string[]): string {
  const [first, ...rest] = decks.map((d) => d.split("::"));
  const end = first!.findIndex((part, i) => rest.some((parts) => parts[i] !== part));
  return first!.slice(0, end < 0 ? undefined : end).join("::");
}

/**
 * As few questions as possible: one for all decks inside another that seem to be
 * in the same language, unless one of them has an answer of its own. A deck with
 * others in it that seem to be in another language waits until those are
 * answered, or its answer would be theirs too.
 */
function together(decks: Undecided[], decided: string[]): { deck: string; of: Undecided[] }[] {
  const deck = around(decks.map((d) => d.deck)), own = decks.find((d) => d.deck === deck), languages = new Set(decks.map((d) => d.language));
  // Nothing speaks against those that are unknown.
  if (own?.language) languages.delete(null);
  if (decks.length === 1 || (deck && languages.size === 1 && !decided.some((d) => isInside(d, deck)))) return [{ deck, of: own ? [own, ...decks.filter((d) => d !== own)] : decks }];
  const depth = deck ? deck.split("::").length : 0;
  return [...Map.groupBy(decks.filter((d) => d !== own), (d) => d.deck.split("::")[depth]).values()].flatMap((some) => together(some, decided));
}

export function questionsOf(undecided: Undecided[], config: Record<string, unknown>): Omit<DeckQuestion, "connection_id" | "source">[] {
  const decided = decidedDecks(config), open = undecided.filter((d) => (d.reviews > 0 || (d.cards > 0 && !d.old)) && !d.foreign && !isDecided({ id: d.deck }, decided));
  const sum = (of: Undecided[], what: "cards" | "reviews" | "seconds") => of.reduce((n, d) => n + d[what], 0);
  return !open.length ? [] : together(open, decided).map(({ deck, of }) => ({ deck, decks: of.length, language: of[0]!.language, by: of[0]!.by, cards: sum(of, "cards"), reviews: sum(of, "reviews"), seconds: sum(of, "seconds") }));
}

type Row = { id: string; type: string; decks: unknown; undecided: Undecided[] };
const ROWS = `SELECT id::text, type, config->'decks' AS decks, state->'undecided' AS undecided FROM connections WHERE user_id = $1 AND enabled AND jsonb_array_length(COALESCE(state->'undecided', '[]')) > 0`;
const ask = (row: Row): DeckQuestion[] => questionsOf(row.undecided, { decks: row.decks }).map((q) => ({ connection_id: row.id, source: row.type, ...q }));

export const deckQuestions = async (userId: string) => (await query<Row>(`${ROWS} ORDER BY created_at, id`, [userId])).flatMap(ask);

/** Writes what was chosen for a deck. A language has the worker read its past within seconds. False when nobody asks about that deck any more. */
export async function answerDeck(userId: string, input: Record<string, unknown>): Promise<boolean> {
  const skip = input.action === "skip", language = skip ? null : normalizeLanguage(String(input.language ?? ""));
  if (!skip && input.action !== "count") throw new InvalidInput("Choose whether to count this or skip it.");
  if (!skip && !language) throw new InvalidInput("Choose a language.");
  return transaction(async (db) => {
    const row = (await db.query<Row>(`${ROWS} AND id::text = $2 FOR UPDATE`, [userId, input.connection_id])).rows[0];
    if (!row || !ask(row).some((q) => q.deck === input.deck)) return false;
    await db.query("UPDATE connections SET config = jsonb_set(config, '{decks}', COALESCE(config->'decks', '{}') || jsonb_build_object($2::text, $3::text)), last_polled_at = NULL WHERE id = $1", [row.id, input.deck, language ?? UNCOUNTED]);
    return true;
  });
}

// ------------------------------------------------------------- for the worker

/** Goes up when guesses would come out differently, so that all decks are read again. */
const RULES = 1;

/** Finds the decks of one connection that nobody has said anything about, and guesses their languages. */
export async function findUndecided(connection: Connection): Promise<void> {
  const { mine } = (await one<{ mine: string[] }>("SELECT ARRAY(SELECT language FROM user_languages WHERE user_id = $1 ORDER BY position) AS mine", [connection.user_id]))!;
  // Another language, or its dictionary, can say more about the same cards.
  const by = [RULES, ...(await Promise.all(mine.map(async (l) => `${l}${(await dictionaryReady(l)) ? "+" : ""}`)))].join();
  const before = connection.state.undecided as Undecided[] | undefined, had = new Map((connection.state.undecidedBy === by ? (before ?? []) : []).map((d) => [d.deck, d]));
  const undecided: Undecided[] = [];
  for (const { read, ...found } of await SOURCES[connection.type]!.undecided!(connection, new Map([...had.values()].map((d) => [d.deck, d.seen])))) {
    const old = !before || before.some((d) => d.key === found.key && d.old);
    if (read) { const { sample, ...numbers } = read; undecided.push({ ...found, old, ...numbers, ...(await guessLanguage(found.deck, sample, mine)) }); }
    else undecided.push(had.get(found.deck)!);
  }
  // By the clock of the database, which also says when the last good look was.
  await query("UPDATE connections SET state = state || $2::jsonb || jsonb_build_object('undecidedAt', clock_timestamp()) WHERE id = $1", [connection.id, JSON.stringify({ undecided, undecidedBy: by })]);
}

const TYPES = Object.entries(SOURCES).filter(([, s]) => s.undecided).map(([type]) => type);
/** Nobody is told when this fails, since the reviews of all other decks are counted all the same, and whatever is wrong shows there too. */
const retryAt = new Map<string, number>();
const RETRY_MS = 15 * 60_000;

/** After each good look at a connection, which is when a new deck can have come. */
export async function findNextUndecided(): Promise<void> {
  const rows = await query<Parameters<typeof open>[0]>(
    `SELECT * FROM connections WHERE enabled AND type = ANY($1) AND last_error IS NULL AND last_ok_at > COALESCE((state->>'undecidedAt')::timestamptz, 'epoch') ORDER BY last_ok_at`, [TYPES],
  );
  const row = rows.find((r) => Date.now() >= (retryAt.get(r.id) ?? 0));
  if (!row) return;
  retryAt.set(row.id, Date.now() + RETRY_MS);
  await findUndecided(open(row));
  retryAt.delete(row.id);
}
