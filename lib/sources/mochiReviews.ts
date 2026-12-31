import type { NewEntry } from "../entries";
import { dayStart, localDay, zonedTime } from "../time";
import { deckLanguage, deckMap } from "./deckLanguages";
import { call, listDecks } from "./mochiApi";
import { allCards, deckOfKind, readCard, type Card, type Review } from "./mochiCards";
import type { Connection, Deck, DueElsewhere, LearnedCard, PollContext, PollResult } from "./types";

/**
 * Reviews done in Mochi. Every card comes with all of its reviews, and with how
 * long the later ones took, so the past counts too. Mochi cannot say what is
 * new. So the cards that are due are looked at often, which is one question,
 * and all the cards only when some of those were answered, or twice a day for
 * what that misses, such as cards learned for the first time.
 */

const READ_EVERY_MS = 12 * 3600_000, READ_AGAIN_MS = 30 * 60_000;
/** How far back to recount. Reviews made without a connection can arrive days late. */
const RECOUNT_DAYS = 14;
/** Where somebody walked away from a card, Anki stops its clock after a minute too. */
const LONGEST_SECONDS = 60;
/** For reviews from before Mochi kept how long they took. */
const USUAL_SECONDS = 8;
/** Mochi leaves this long or longer until it asks again, once somebody remembered a word overnight. */
const REMEMBERED_MS = 3 * 86400_000;

const momentOf = (when: Review["date"]): string => (typeof when === "string" ? when : (when?.date ?? ""));

type Day = { deck: Deck; first: number; seconds: number; reviews: number; estimated: boolean };

/** Which day a review belongs to. Those Mochi keeps without a time of day are put at noon. */
function dayOf(moment: string, { timezone, dayStartHour }: PollContext): { day: string; at: number } | null {
  const at = Date.parse(moment);
  if (Number.isNaN(at)) return null;
  if (!/T00:00:00(\.0+)?Z$/.test(moment)) return { day: localDay(new Date(at), timezone, dayStartHour), at };
  const day = moment.slice(0, 10);
  return { day, at: zonedTime(day, 12, 0, timezone).getTime() };
}

/** The deck the reviews of a card count for: its own, or the nearest one around it that was given a language. */
function countsFor(card: Card, decks: Map<string, Deck>, languages: Record<string, string>): Deck | undefined {
  const own = decks.get(card["deck-id"] ?? "");
  if (!own) return undefined;
  const { language, follows } = deckLanguage(own, languages);
  return follows ? decks.get(follows) : language ? own : undefined;
}

/** The time in each deck on each day. */
function perDay(cards: Card[], decks: Map<string, Deck>, languages: Record<string, string>, context: PollContext): Map<string, Day> {
  const days = new Map<string, Day>();
  for (const card of cards) {
    const deck = countsFor(card, decks, languages);
    if (!deck) continue;
    for (const review of card.reviews ?? []) {
      const when = dayOf(momentOf(review.date), context);
      if (!when) continue;
      const key = `${deck.id}:${when.day}`, day = days.get(key) ?? { deck, first: when.at, seconds: 0, reviews: 0, estimated: false };
      day.first = Math.min(day.first, when.at);
      day.seconds += Math.min(LONGEST_SECONDS, review.duration ?? USUAL_SECONDS);
      day.reviews++;
      day.estimated ||= review.duration === undefined;
      days.set(key, day);
    }
  }
  return days;
}

/** `readAs` is what each deck counted as when the cards were read. */
type State = { due: string[]; readAt: string | null; readAs: Record<string, string> };

const dueCards = async (c: Connection) => (await call<{ cards?: Card[] }>(c, "due/")).cards ?? [];

export async function pollMochi(c: Connection, context: PollContext): Promise<PollResult> {
  const languages = deckMap(c.config), had = c.state as Partial<State>;
  const due = (await dueCards(c)).map((card) => card.id);
  if (!Object.keys(languages).length) return { state: { due: [], readAt: null, readAs: {} } satisfies State };
  const age = Date.now() - (Date.parse(had.readAt ?? "") || 0), before = had.readAs ?? {};
  const changed = !had.readAt || JSON.stringify(Object.entries(before).sort()) !== JSON.stringify(Object.entries(languages).sort());
  const answered = had.due?.some((id) => !due.includes(id)) ?? false;
  // What was due stays noted until the cards are read, or answers from the last half hour would go unnoticed.
  if (!changed && age < READ_EVERY_MS && !(answered && age > READ_AGAIN_MS)) return answered ? {} : { state: { due } };

  const decks = new Map((await listDecks(c)).map((d) => [d.id, d])), cards = await allCards(c);
  const days = perDay(cards, decks, languages, context);
  const recent = localDay(dayStart(new Date(Date.now() - RECOUNT_DAYS * 86400_000), context.timezone, context.dayStartHour), context.timezone, context.dayStartHour);
  const id = (key: string) => `mochi:${c.id}:${key}`;
  const entries = [...days].filter(([key]) => changed || key.slice(-10) >= recent).map(([key, d]) => {
    const entry: NewEntry = {
      status: "logged", language: languages[d.deck.id]!, language_reason: `The deck "${d.deck.name}" is set to this language.`, category: "study",
      title: "Mochi reviews", series: d.deck.name, source: "mochi", occurred_at: new Date(d.first), seconds: d.seconds, estimated: d.estimated,
      units: d.reviews, unit_name: "reviews", connection_id: c.id, external_id: id(key),
    };
    // Reviews go with a deleted card, and the time was still spent. Only another choice of decks moves it elsewhere.
    return { entry, onDuplicate: changed ? "set" as const : "grow" as const };
  });
  // What a deck counted before it was set to nothing stays, as in Anki.
  const moved = changed ? cards.filter((card) => countsFor(card, decks, languages)) : [];
  const gone = [...perDay(moved, decks, before, context).keys()].filter((key) => !days.has(key)).map(id);
  return { entries, gone, state: { due, readAt: new Date().toISOString(), readAs: languages } satisfies State };
}

export async function learnedInMochi(c: Connection, languages: string[], had: Set<string>): Promise<{ cards: string[]; added: LearnedCard[] }> {
  const chosen = deckMap(c.config);
  if (!Object.values(chosen).some((l) => languages.includes(l))) return { cards: [], added: [] };
  const wanted = new Set((await listDecks(c)).filter((d) => languages.includes(deckLanguage(d, chosen).language ?? "")).map((d) => d.id));
  const isKnown = ({ reviews }: Card) => {
    const last = reviews?.map((r) => ({ ...r, at: Date.parse(momentOf(r.date)) })).filter((r) => r.at).sort((a, b) => b.at - a.at)[0];
    return Boolean(last?.["remembered?"]) && Date.parse(momentOf(last!.due)) - last!.at >= REMEMBERED_MS;
  };
  const known = (await allCards(c)).filter((card) => wanted.has(card["deck-id"] ?? "") && isKnown(card)), added: LearnedCard[] = [];
  for (const card of known) {
    if (had.has(card.id)) continue;
    added.push(await readCard(c, card));
  }
  return { cards: known.map((card) => card.id), added };
}

export async function alikeInMochi(c: Connection, kinds: string[], language: string, rest: boolean): Promise<LearnedCard[]> {
  const chosen = deckMap(c.config), decks = new Map((await listDecks(c)).map((d) => [d.id, deckLanguage(d, chosen).language])), found: LearnedCard[] = [];
  // Mochi can only give a deck or everything, so everything is asked for no more than once.
  const only = kinds.map(deckOfKind);
  for (const deck of only.includes(undefined) ? [undefined] : only.filter((id) => decks.has(id!))) for (const card of await allCards(c, deck)) {
    const of = decks.get(card["deck-id"] ?? "");
    if (of !== language && (of || !rest)) continue;
    const read = await readCard(c, card);
    if (kinds.includes(read.kind)) found.push(read);
  }
  return found;
}

export const mochiDue: DueElsewhere = {
  open: "https://app.mochi.cards/",
  async decks(c) {
    const review = new Map<string, number>(), decks = await listDecks(c), around = new Map(decks.map((d) => [d.id, d.around!]));
    for (const card of await dueCards(c)) for (const id of [card["deck-id"] ?? "", ...(around.get(card["deck-id"] ?? "") ?? [])]) review.set(id, (review.get(id) ?? 0) + 1);
    return decks.map((d) => ({ id: d.id, name: d.name, new: 0, learning: 0, review: review.get(d.id) ?? 0 }));
  },
};
