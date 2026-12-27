import { escapeHtml } from "../cards";
import { isWay, offer, ofCards, ofDays, WAYS, type WayId } from "../more";
import { shuffled } from "../shuffle";
import { call, isAsked, isDue, isNew, lookUp, pairOf, readShelf, standings, type Shelf, type Standing } from "./jpdbApi";
import { StudyProblem, type Connection, type Due, type Study, type StudyCard, type StudyDeck, type StudyStep, type StudyTurn } from "./types";

/**
 * Reviews of jpdb, through its official API. It takes an answer for any word,
 * but does not say which come next. So the words of all decks are read once for
 * a sitting, and those that are due are asked in the order of their dates, as
 * jpdb does. New words come only when somebody asks for some, since the API
 * does not say how many jpdb would give each day. Kanji cards stay on jpdb,
 * because it says nothing about them.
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

const DAY_MS = 86_400_000;
const soon = (days: number) => ({ due }: Standing) => due !== null && due <= Date.now() + days * DAY_MS;
/** The words each way brings, and what jpdb hears of the answers to them. */
const MORE: Partial<Record<WayId, { wants: (word: Standing, amount: number) => boolean; practice?: boolean }>> = {
  new: { wants: isNew },
  forgotten: { wants: (word) => isAsked(word) && word.states.includes("failed") },
  ahead: { wants: (word, days) => isAsked(word) && soon(days)(word) },
  all: { wants: (word) => isNew(word) || isAsked(word), practice: true },
  allNew: { wants: isNew, practice: true },
  allReview: { wants: isAsked, practice: true },
};
/** Something that did not come to mind is shown again after this many others. */
const AGAIN_AFTER = 5;

/**
 * More than what is due, as somebody asked for it. The deck they study then is
 * named after that, such as "ahead:3:12", so that it can be put together again
 * after Zuke was started anew. Each connection has one at a time.
 */
type Sitting = { deck: string; secret: string; home: string; way: WayId; practice: boolean; waiting: string[]; failed: string[] };
const sittings = new Map<string, Sitting>();
const SITTING = /^(\w+):(\d+):(.+)$/;

function sit(c: Connection, shelf: Shelf, deck: string): Sitting | null {
  const [, way, digits, home] = SITTING.exec(deck) ?? [], kind = isWay(way) ? MORE[way] : undefined;
  if (!kind || !isWay(way)) return null;
  const amount = Number(digits), found = wordsIn(shelf, home!).filter((key) => { const word = shelf.words.get(key); return word && kind.wants(word, amount); });
  const byDate = (a: string, b: string) => (shelf.words.get(a)!.due ?? 0) - (shelf.words.get(b)!.due ?? 0);
  // New ones in the order of the deck, as jpdb teaches them.
  const inOrder = kind.practice ? shuffled(found) : way === "new" ? found : found.sort(byDate);
  const sitting = { deck, secret: c.secret, home: home!, way, practice: kind.practice === true, waiting: way === "ahead" || way === "forgotten" ? inOrder : inOrder.slice(0, amount), failed: [] };
  sittings.set(c.id, sitting);
  return sitting;
}

/** What is due in one deck, the longest first. */
function dueIn(shelf: Shelf, deck: string): string[] {
  const now = Date.now(), due = wordsIn(shelf, deck).filter((key) => { const word = shelf.words.get(key); return word && isDue(word, now); });
  return due.sort((a, b) => (shelf.words.get(a)!.due ?? 0) - (shelf.words.get(b)!.due ?? 0));
}

function kindOf(shelf: Shelf, key: string): keyof Due {
  const word = shelf.words.get(key)!;
  return isNew(word) ? "new" : word.states.some((s) => s === "learning" || s === "failed") ? "learning" : "review";
}
function count(shelf: Shelf, keys: string[]): Due {
  const due = { new: 0, learning: 0, review: 0 };
  for (const key of keys) due[kindOf(shelf, key)]++;
  return due;
}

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

/** `asked` is whether the word is one to answer now. */
async function giveAnswer(c: Connection, shelf: Shelf, { card, stamp, rating }: NonNullable<StudyStep["answer"]>, asked = (word: Standing) => isDue(word, Date.now())): Promise<boolean> {
  const word = shelf.words.get(card);
  if (!word || !ANSWERS[rating - 1] || `${word.due ?? ""} ${word.states.join()}` !== stamp || !asked(word)) return false;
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

async function drawCards(c: Connection, shelf: Shelf, keys: string[], deck: string): Promise<StudyCard[]> {
  const missing = keys.slice(0, 2).some((key) => !details.has(key)) ? keys.slice(0, DETAILS_AT_ONCE).filter((key) => !details.has(key)) : [];
  if (details.size > MOST_DETAILS) details.clear();
  if (missing.length) for (const [key, info] of await lookUp<Info>(c, missing, ["spelling", "reading", "meanings"])) details.set(key, info);
  return keys.slice(0, 2).flatMap((key) => { const info = details.get(key); return info ? [drawCard(shelf, key, info, deck)] : []; });
}

/** Words that were forgotten and come back today, though not yet. */
function comingBack(shelf: Shelf, keys: string[]): StudyTurn["later"] {
  const now = Date.now(), back = keys.map((key) => shelf.words.get(key)).filter((w) => w?.states.includes("failed") && w.due !== null && w.due > now && w.due < now + TODAY_MS).map((w) => w!.due!);
  return back.length ? { cards: back.length, seconds: Math.ceil((Math.min(...back) - now) / 1000) } : null;
}

const homeOf = (shelf: Shelf, deck: string) => {
  const known = shelf.decks.find((d) => d.deck.id === deck);
  if (!known && deck !== ALL) throw new StudyProblem("That deck is no longer on\u00a0jpdb.");
  return known ? nameOf(known.deck.name) : ALL_NAME;
};

/** jpdb takes an answer, and has no place for how long it took. A word counts once, however often it comes back. */
const given = (answer: StudyStep["answer"], answers: 0 | 1) => (answer ? { given: { item: answer.card, answers } } : {});

async function drawTurn(c: Connection, shelf: Shelf, deck: string, counted: boolean): Promise<StudyTurn> {
  const name = homeOf(shelf, deck), due = dueIn(shelf, deck);
  return { name, cards: await drawCards(c, shelf, due, name), due: count(shelf, due), later: due.length ? null : comingBack(shelf, wordsIn(shelf, deck)), undo: false, counted, more: "ways" };
}

async function sittingTurn(c: Connection, shelf: Shelf, sitting: Sitting, answer: StudyStep["answer"]): Promise<StudyTurn> {
  const { home, way, practice, waiting, failed } = sitting, name = homeOf(shelf, home);
  let counted = false;
  const at = answer ? waiting.indexOf(answer.card) : -1, looked = practice && at >= 0;
  if (answer && practice && at >= 0) {
    waiting.splice(at, 1);
    if (answer.rating > FAILED) counted = true;
    else waiting.splice(AGAIN_AFTER, 0, answer.card);
  } else if (answer && !practice && (at >= 0 || failed.includes(answer.card))) {
    counted = await giveAnswer(c, shelf, answer, at >= 0 ? () => true : undefined);
    // Not when it was turned down, for a word that changed on jpdb since it was shown. It comes again as it is now.
    if (counted && waiting.includes(answer.card)) waiting.splice(waiting.indexOf(answer.card), 1);
    if (counted && answer.rating <= FAILED && !failed.includes(answer.card)) failed.push(answer.card);
  }
  const now = Date.now(), again = failed.filter((key) => { const word = shelf.words.get(key); return word && isDue(word, now); }), left = [...again, ...waiting.filter((key) => shelf.words.has(key))];
  const cards = await drawCards(c, shelf, left, name);
  return { name: `${name}::${WAYS[way]}`, cards, due: count(shelf, left), later: left.length ? null : comingBack(shelf, failed), undo: false, counted, more: null, ...(practice ? { practice } : {}), ...(counted || looked ? given(answer, practice ? 0 : 1) : {}) };
}

export const jpdbStudy: Study = {
  async decks(c) {
    const shelf = await shelfOf(c, "fresh"), all = dueIn(shelf, ALL);
    // Its own ones are for words it never asks about.
    const decks = shelf.decks.filter(({ deck }) => !deck.builtIn).map(({ deck }): StudyDeck => ({ id: deck.id, name: nameOf(deck.name), ...count(shelf, dueIn(shelf, deck.id)) }));
    // A word can be in many decks, so together they have fewer than they add up to.
    const holdsAll = decks.length < 2 || decks.some((d) => d.learning + d.review === all.length);
    return { decks: holdsAll ? decks : [{ id: ALL, name: ALL_NAME, ...count(shelf, all) }, ...decks.map((d) => ({ ...d, name: `${ALL_NAME}::${d.name}` }))], syncing: false };
  },

  async turn(c, { deck, answer }) {
    const shelf = await shelfOf(c, "kept"), open = sittings.get(c.id);
    const sitting = open?.deck === deck && open.secret === c.secret ? open : sit(c, shelf, deck);
    if (sitting) return sittingTurn(c, shelf, sitting, answer);
    const counted = answer ? await giveAnswer(c, shelf, answer) : false;
    // With nothing left, more can have become due since the words were read, on jpdb or in time.
    return { ...(await drawTurn(c, dueIn(shelf, deck).length ? shelf : await shelfOf(c, "fresh"), deck, counted)), ...(counted ? given(answer, 1) : {}) };
  },

  async more(c, deck) {
    const shelf = await shelfOf(c, "fresh");
    homeOf(shelf, deck);
    const words = wordsIn(shelf, deck).flatMap((key) => shelf.words.get(key) ?? []);
    const has = (id: WayId, amount = 0) => words.filter((word) => MORE[id]!.wants(word, amount)).length;
    const cards = (id: WayId) => ofCards(id, has(id), MORE[id]!.practice ? "none" : "plans"), forgotten = has("forgotten");
    return offer([cards("new"), { id: "forgotten", effect: "plans", portions: forgotten ? [{ amount: 0, cards: forgotten }] : [] }, ofDays("ahead", (days) => has("ahead", days)), cards("all"), cards("allNew"), cards("allReview")]);
  },

  async begin(c, home, { way, amount }) {
    const deck = `${way}:${amount}:${home}`, sitting = sit(c, await shelfOf(c, "kept"), deck);
    if (!sitting?.waiting.length) throw new StudyProblem("There are no such cards in this\u00a0deck.");
    return deck;
  },

  file: async () => null,
};
