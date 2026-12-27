import { open } from "./connections";
import { canDecrypt } from "./crypto";
import { one, query } from "./db";
import { playMap, playOf, playsWhen, type Play } from "./deckPlay";
import { InvalidInput } from "./entries";
import { inParts } from "./inParts";
import { isWay, type More, type Wish } from "./more";
import { explainError } from "./net";
import { SOURCES } from "./sources";
import { CATALOG } from "./sources/catalog";
import { deckLanguage, deckMap } from "./sources/deckLanguages";
import { keepTime, LONGEST_ANSWER_MS } from "./studyTime";
import { StudyProblem, type Connection, type Study, type StudyCard, type StudyDeck, type StudyStep, type StudyTurn } from "./sources/types";

/** Answering the cards of connected flash card apps inside Zuke. The apps keep the cards and the answers. Zuke stores neither. */

const STUDY_TYPES = Object.entries(SOURCES).filter(([, s]) => s.study).map(([type]) => type);
/** Those that only say what is due, too. */
const DUE_TYPES = Object.entries(SOURCES).filter(([, s]) => s.study || s.due).map(([type]) => type);

type Row = Parameters<typeof open>[0];
type Learner = { id: string; languages: { language: string }[] };

export type StudyRef = { id: string; type: string; name: string };

/** The apps of somebody that have cards to study. */
export const studyRefs = (userId: string) =>
  query<StudyRef>("SELECT id, type, name FROM connections WHERE user_id = $1 AND enabled AND type = ANY($2) ORDER BY created_at, id", [userId, DUE_TYPES]);

/** Only one's own. Whoever set up a connection for somebody else does not answer their cards. */
async function openOwn(userId: string, id: string, types: string[]): Promise<Connection> {
  const row = await one<Row>("SELECT * FROM connections WHERE id::text = $1 AND user_id = $2 AND enabled AND type = ANY($3)", [id, userId, types]);
  if (!row) throw new InvalidInput("That app is not connected.");
  if (row.secret && !canDecrypt(row.secret)) throw new InvalidInput(`Zuke cannot read the key of ${row.name} anymore. Enter it again in\u00a0Sources.`);
  return open(row);
}

async function openStudy(userId: string, id: string): Promise<{ connection: Connection; study: Study }> {
  const connection = await openOwn(userId, id, STUDY_TYPES);
  return { connection, study: SOURCES[connection.type]!.study! };
}

const explained = (err: unknown) => (err instanceof StudyProblem || err instanceof InvalidInput ? err.message : explainError(err));
const inWords = <T>(work: Promise<T>): Promise<T> => work.catch((err: unknown) => { throw new InvalidInput(explained(err)); });

/** `open` is where the cards are answered, for an app that takes no answers from here. */
export type StudyDue = { decks: StudyDeck[]; syncing: boolean; open: string | null; error: string | null; setup: boolean };

/** What is due in one app. Each is asked by itself, since some take long, and one that cannot be reached must not hide the others. */
export async function studyDue(userId: string, id: string): Promise<StudyDue> {
  const connection = await openOwn(userId, id, DUE_TYPES), { study, due } = SOURCES[connection.type]!, open = due?.open ?? null;
  try {
    return { ...(study ? await study.decks(connection) : { decks: await due!.decks(connection), syncing: false }), open, error: null, setup: false };
  } catch (err) {
    return { decks: [], syncing: false, open, error: explained(err), setup: err instanceof StudyProblem && err.setup };
  }
}

/** What the words of a card are looked up as: the language its deck counts as, and otherwise the first one somebody learns. */
function languageOf(c: Connection, deck: string, languages: string[]): string | null {
  return CATALOG.find((s) => s.type === c.type)?.language ?? deckLanguage({ id: deck }, deckMap(c.config)).language ?? languages[0] ?? null;
}

export type ShownCard = StudyCard & { language: string | null; play: Play };
/** `taken` is what the last answer adds to the log, in milliseconds. `playable` is whether Zuke lets people choose when the audio plays. */
export type ShownTurn = Omit<StudyTurn, "cards" | "given" | "taken"> & { cards: ShownCard[]; taken: number; playable: boolean };

const text = (value: unknown, max = 200) => (typeof value === "string" ? value.slice(0, max) : "");
const MOST_ANSWERS = 5;
/** Anki stops a card's clock long before this. */
const LONGEST_MS = 3600_000;

function readStep(input: Record<string, unknown>): StudyStep {
  const deck = text(input.deck);
  if (!deck) throw new InvalidInput("Choose a deck.");
  if (!input.answer) return { deck, undo: input.undo === true };
  const { card, stamp, rating, milliseconds } = input.answer as Record<string, unknown>;
  if (!text(card) || !text(stamp) || !Number.isInteger(rating) || Number(rating) < 1 || Number(rating) > MOST_ANSWERS) throw new InvalidInput("That is not an answer to a card.");
  return { deck, answer: { card: text(card), stamp: text(stamp), rating: Number(rating), milliseconds: Math.round(Math.min(LONGEST_MS, Math.max(0, Number(milliseconds) || 0))) } };
}

export async function studyTurn(user: Learner, id: string, input: Record<string, unknown>): Promise<ShownTurn> {
  const step = readStep(input);
  const { connection, study } = await openStudy(user.id, id);
  const languages = user.languages.map((l) => l.language);
  const { given, ...turn } = await inWords(study.turn(connection, step)), plays = playMap(connection.config);
  const spent = Math.min(LONGEST_ANSWER_MS, step.answer?.milliseconds ?? 0);
  if (given && spent) await keepTime(connection.id, { ...given, at: Date.now(), ms: spent });
  return { ...turn, taken: turn.taken ?? (given || turn.counted ? spent : 0), playable: connection.type === "anki", cards: turn.cards.map((card) => ({ ...card, language: languageOf(connection, card.deck, languages), play: playsWhen(playOf({ id: card.deck }, plays)) })) };
}

/** `app` is what the app is called, whatever name somebody gave the connection. */
export type ShownMore = More & { app: string };

export async function studyMore(userId: string, id: string, deck: string): Promise<ShownMore> {
  const { connection, study } = await openStudy(userId, id);
  return { ...(await inWords(study.more(connection, deck))), app: CATALOG.find((s) => s.type === connection.type)!.label };
}

const MOST_CARDS = 9999;

/** Gets more cards of a deck ready than are due, and says which deck to open for them. */
export async function studyBegin(userId: string, id: string, input: Record<string, unknown>): Promise<{ deck: string }> {
  const deck = text(input.deck), { way, amount } = input;
  if (!deck) throw new InvalidInput("Choose a deck.");
  if (!isWay(way) && way !== "rebuild" && way !== "empty") throw new InvalidInput("Choose what to study.");
  const wish: Wish = { way, amount: Math.min(MOST_CARDS, Math.max(0, Math.round(Number(amount)) || 0)), tag: text(input.tag), without: text(input.without) };
  const { connection, study } = await openStudy(userId, id);
  return { deck: await inWords(study.begin(connection, deck, wish)) };
}

/** Reads the answers into the log right away. It would happen by itself, but only some minutes later. An app that is not looked through each time is told to be. */
export async function studyOver(userId: string, id: string): Promise<void> {
  await query("UPDATE connections SET last_polled_at = NULL, state = state || '{\"lookAgain\": true}' WHERE id::text = $1 AND user_id = $2 AND enabled AND type = ANY($3)", [id, userId, STUDY_TYPES]);
}

/** Files that cards show or play. No others are passed on, since a deck from somebody else can bring anything along. */
const FILES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", svg: "image/svg+xml",
  mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", wav: "audio/wav", weba: "audio/webm",
  mp4: "video/mp4", webm: "video/webm",
  ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2",
};
/** What WaniKani's pictures and sounds are, whose names here have no ending. */
const KINDS: Record<string, string> = { picture: FILES.svg!, sound: FILES.mp3! };

export async function studyFile(userId: string, id: string, name: string, req: Request): Promise<Response | null> {
  const type = FILES[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ""] ?? KINDS[name.split("-")[0]!];
  if (!type) return null;
  const { connection, study } = await openStudy(userId, id);
  const file = await inWords(study.file(connection, name, req.headers.get("range") ? null : req.headers.get("if-none-match")));
  if (!file) return null;
  // What a file may do when it is opened by itself is set in next.config.ts, which has the last word on it.
  const headers = { "Cache-Control": "private, max-age=86400" };
  if (file === "same") return new Response(null, { status: 304, headers });
  return inParts(file.bytes, { ...headers, "Content-Type": type, ...(file.version ? { ETag: file.version } : {}) }, req.headers.get("range"));
}
