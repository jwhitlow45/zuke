import { escapeHtml } from "../cards";
import { call, isDue, lookUp, pairOf, readShelf, standings, type Shelf } from "./jpdbApi";
import { StudyProblem, type Connection, type Due, type Study, type StudyCard, type StudyDeck, type StudyStep, type StudyTurn } from "./types";

/**
 * Reviews of jpdb, through its official API. It takes an answer for any word,
 * but does not say which come next. So the words of all decks are read once for
 * a sitting, and those that are due are asked in the order of their dates, as
 * jpdb does. New words and kanji stay on jpdb: the API does not say how many of
 * them somebody wants each day, or anything about kanji cards.
 */

type Info = [spelling: string, reading: string, meanings: string[]];

const ALL = "all", ALL_NAME = "All decks";
/** For how long the words stay as they were read: when somebody looks at what is due, and in the middle of answering. */
const LIST_LASTS = { fresh: 5 * 60_000, kept: 60 * 60_000 };
const DETAILS_AT_ONCE = 50, MOST_DETAILS = 5000;
/** A word that was not remembered comes back within this. */
const TODAY_MS = 12 * 3600_000;
const FAILED = 2;
/** What jpdb calls each answer, and how it writes that. The first two are both for a word that was forgotten. */
const ANSWERS = [["nothing", "Nothing", "forgot"], ["something", "Something", "forgot"], ["hard", "Hard", "hard"], ["okay", "Okay", "good"], ["easy", "Easy", "easy"]] as const;

const shelves = new Map<string, { at: number; secret: string; shelf: Shelf }>();
/** Two pages that open at once share one reading of the decks. */
const reading = new Map<string, Promise<Shelf>>();
const details = new Map<string, Info>();

async function shelfOf(c: Connection, how: keyof typeof LIST_LASTS): Promise<Shelf> {
  const kept = shelves.get(c.id), busy = `${c.id} ${c.secret}`;
  // Another key can be another account.
  if (kept?.secret === c.secret && Date.now() - kept.at < LIST_LASTS[how]) return kept.shelf;
  const read = reading.get(busy) ?? readShelf(c).then((shelf) => { shelves.set(c.id, { at: Date.now(), secret: c.secret, shelf }); return shelf; }).finally(() => reading.delete(busy));
  reading.set(busy, read);
  return read;
}

const wordsIn = ({ decks, words }: Shelf, deck: string) => (deck === ALL ? [...words.keys()] : (decks.find((d) => d.deck.id === deck)?.words ?? []));

/** What is due in one deck, the longest first. */
function dueIn(shelf: Shelf, deck: string): string[] {
  const now = Date.now(), due = wordsIn(shelf, deck).filter((key) => { const word = shelf.words.get(key); return word && isDue(word, now); });
  return due.sort((a, b) => (shelf.words.get(a)!.due ?? 0) - (shelf.words.get(b)!.due ?? 0));
}

const kindOf = (shelf: Shelf, key: string): keyof Due => (shelf.words.get(key)!.states.some((s) => s === "learning" || s === "failed") ? "learning" : "review");
const count = (shelf: Shelf, keys: string[]): Due => {
  const learning = keys.filter((key) => kindOf(shelf, key) === "learning").length;
  return { new: 0, learning, review: keys.length - learning };
};

/** Two colons would put a deck inside another one here. */
const nameOf = (name: string) => name.replaceAll("::", ":\u2060:");

const CSS = `
.card { text-align: center; }
.word { font-size: 56px; line-height: 1.3; }
.word.long { font-size: 36px; }
.reading { font-size: 24px; margin-top: 12px; }
ol { display: inline-block; margin: 16px 0 0; padding-inline-start: 1.4em; text-align: start; }
`;

function drawCard(shelf: Shelf, key: string, [spelling, said, meanings]: Info, deck: string): StudyCard {
  const front = `<div class="word${spelling.length > 5 ? " long" : ""}" lang="ja">${escapeHtml(spelling)}</div>`, { due, states } = shelf.words.get(key)!;
  return {
    id: key, stamp: `${due ?? ""} ${states.join()}`, kind: kindOf(shelf, key), deck, css: CSS, number: 1, autoplay: false, replays: false, front,
    back: `${front}${said !== spelling ? `<div class="reading" lang="ja">${escapeHtml(said)}</div>` : ""}<ol>${meanings.map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ol>`,
    answers: ANSWERS.map(([, label, grade]) => ({ label, grade })), usual: 4,
  };
}

async function giveAnswer(c: Connection, shelf: Shelf, { card, stamp, rating }: NonNullable<StudyStep["answer"]>): Promise<boolean> {
  const word = shelf.words.get(card);
  if (!word || !ANSWERS[rating - 1] || `${word.due ?? ""} ${word.states.join()}` !== stamp || !isDue(word, Date.now())) return false;
  // Off the list first, so the same answer arriving again meanwhile finds nothing.
  shelf.words.set(card, { states: ["known"], due: Infinity });
  const [vid, sid] = pairOf(card);
  try {
    await call(c, "review", { vid, sid, grade: ANSWERS[rating - 1]![0] });
  } catch (err) {
    // It may have been taken all the same. Reading the words again tells, where giving the answer twice would count it twice.
    shelves.delete(c.id);
    throw err;
  }
  if (rating > FAILED) return true;
  const next = await standings(c, [card]).catch(() => null);
  if (next?.has(card)) shelf.words.set(card, next.get(card)!);
  else shelves.delete(c.id);
  return true;
}

async function drawTurn(c: Connection, shelf: Shelf, deck: string, counted: boolean): Promise<StudyTurn> {
  const known = shelf.decks.find((d) => d.deck.id === deck);
  if (!known && deck !== ALL) throw new StudyProblem("That deck is no longer on\u00a0jpdb.");
  const due = dueIn(shelf, deck), name = known ? nameOf(known.deck.name) : ALL_NAME;
  const missing = due.slice(0, 2).some((key) => !details.has(key)) ? due.slice(0, DETAILS_AT_ONCE).filter((key) => !details.has(key)) : [];
  if (details.size > MOST_DETAILS) details.clear();
  if (missing.length) for (const [key, info] of await lookUp<Info>(c, missing, ["spelling", "reading", "meanings"])) details.set(key, info);
  const cards = due.slice(0, 2).flatMap((key) => { const info = details.get(key); return info ? [drawCard(shelf, key, info, name)] : []; });
  const now = Date.now(), back = wordsIn(shelf, deck).map((key) => shelf.words.get(key)).filter((w) => w?.states.includes("failed") && w.due !== null && w.due > now && w.due < now + TODAY_MS).map((w) => w!.due!);
  return { name, cards, due: count(shelf, due), later: due.length || !back.length ? null : { cards: back.length, seconds: Math.ceil((Math.min(...back) - now) / 1000) }, undo: false, counted };
}

export const jpdbStudy: Study = {
  async decks(c) {
    const shelf = await shelfOf(c, "fresh"), all = dueIn(shelf, ALL);
    const decks = shelf.decks.map(({ deck }): StudyDeck => ({ id: deck.id, name: nameOf(deck.name), ...count(shelf, dueIn(shelf, deck.id)) }));
    // A word can be in many decks, so together they have fewer than they add up to.
    const holdsAll = decks.length < 2 || decks.some((d) => d.learning + d.review === all.length);
    return { decks: holdsAll ? decks : [{ id: ALL, name: ALL_NAME, ...count(shelf, all) }, ...decks.map((d) => ({ ...d, name: `${ALL_NAME}::${d.name}` }))], syncing: false };
  },

  async turn(c, { deck, answer }) {
    const shelf = await shelfOf(c, "kept"), counted = answer ? await giveAnswer(c, shelf, answer) : false;
    // With nothing left, more can have become due since the words were read, on jpdb or in time.
    return drawTurn(c, dueIn(shelf, deck).length ? shelf : await shelfOf(c, "fresh"), deck, counted);
  },

  file: async () => null,
};
