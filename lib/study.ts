import { open } from "./connections";
import { canDecrypt } from "./crypto";
import { one, query } from "./db";
import { InvalidInput } from "./entries";
import { inParts } from "./inParts";
import { explainError } from "./net";
import { SOURCES } from "./sources";
import { deckAround, deckMap } from "./sources/anki";
import { CATALOG } from "./sources/catalog";
import { StudyProblem, type Connection, type Study, type StudyCard, type StudyDeck, type StudyStep, type StudyTurn } from "./sources/types";

/** Answering the cards of connected flash card apps inside Zuke. The apps keep the cards and the answers. Zuke stores neither. */

const STUDY_TYPES = Object.entries(SOURCES).filter(([, s]) => s.study).map(([type]) => type);

type Row = Parameters<typeof open>[0];
type Learner = { id: string; languages: { language: string }[] };

/** Whether somebody has cards to study here at all. */
export const studies = async (userId: string) =>
  Boolean(await one("SELECT 1 FROM connections WHERE user_id = $1 AND enabled AND type = ANY($2) LIMIT 1", [userId, STUDY_TYPES]));

/** Only one's own. Whoever set up a connection for somebody else does not answer their cards. */
async function openStudy(userId: string, id: string): Promise<{ connection: Connection; study: Study }> {
  const row = await one<Row>("SELECT * FROM connections WHERE id::text = $1 AND user_id = $2 AND enabled AND type = ANY($3)", [id, userId, STUDY_TYPES]);
  if (!row) throw new InvalidInput("That app is not connected.");
  if (row.secret && !canDecrypt(row.secret)) throw new InvalidInput(`Zuke cannot read the key of ${row.name} anymore. Enter it again in\u00a0Sources.`);
  return { connection: open(row), study: SOURCES[row.type]!.study! };
}

const explained = (err: unknown) => (err instanceof StudyProblem || err instanceof InvalidInput ? err.message : explainError(err));
const inWords = <T>(work: Promise<T>): Promise<T> => work.catch((err: unknown) => { throw new InvalidInput(explained(err)); });

export type StudyApp = { id: string; type: string; name: string; decks: StudyDeck[]; syncing: boolean; error: string | null; setup: boolean };

/** One app that cannot be reached must not hide the others, so each answers for itself. */
export async function studyApps(userId: string): Promise<StudyApp[]> {
  const rows = await query<{ id: string; type: string; name: string }>("SELECT id, type, name FROM connections WHERE user_id = $1 AND enabled AND type = ANY($2) ORDER BY created_at, id", [userId, STUDY_TYPES]);
  return Promise.all(rows.map(async (row) => {
    try {
      const { connection, study } = await openStudy(userId, row.id);
      return { ...row, ...(await study.decks(connection)), error: null, setup: false };
    } catch (err) {
      return { ...row, decks: [], syncing: false, error: explained(err), setup: err instanceof StudyProblem && err.setup };
    }
  }));
}

/** What the words of a card are looked up as: the language its deck counts as, and otherwise the first one somebody learns. */
function languageOf(c: Connection, deck: string, languages: string[]): string | null {
  const chosen = deckMap(c.config), around = deckAround(deck, chosen);
  return CATALOG.find((s) => s.type === c.type)?.language ?? chosen[deck] ?? (around ? chosen[around] : null) ?? languages[0] ?? null;
}

export type ShownCard = StudyCard & { language: string | null };
export type ShownTurn = Omit<StudyTurn, "cards"> & { cards: ShownCard[] };

const text = (value: unknown, max = 200) => (typeof value === "string" ? value.slice(0, max) : "");
/** Anki stops a card's clock long before this. */
const LONGEST_MS = 3600_000;

function readStep(input: Record<string, unknown>): StudyStep {
  const deck = text(input.deck);
  if (!deck) throw new InvalidInput("Choose a deck.");
  if (!input.answer) return { deck, undo: input.undo === true };
  const { card, stamp, rating, milliseconds } = input.answer as Record<string, unknown>;
  if (!text(card) || !text(stamp) || !Number.isInteger(rating) || Number(rating) < 1 || Number(rating) > 4) throw new InvalidInput("That is not an answer to a card.");
  return { deck, answer: { card: text(card), stamp: text(stamp), rating: Number(rating), milliseconds: Math.round(Math.min(LONGEST_MS, Math.max(0, Number(milliseconds) || 0))) } };
}

export async function studyTurn(user: Learner, id: string, input: Record<string, unknown>): Promise<ShownTurn> {
  const step = readStep(input);
  const { connection, study } = await openStudy(user.id, id);
  const languages = user.languages.map((l) => l.language);
  const turn = await inWords(study.turn(connection, step));
  return { ...turn, cards: turn.cards.map((card) => ({ ...card, language: languageOf(connection, card.deck, languages) })) };
}

/** Reads the answers into the log right away. It would happen by itself, but only some minutes later. */
export async function studyOver(userId: string, id: string): Promise<void> {
  await query("UPDATE connections SET last_polled_at = NULL WHERE id::text = $1 AND user_id = $2 AND enabled AND type = ANY($3)", [id, userId, STUDY_TYPES]);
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
