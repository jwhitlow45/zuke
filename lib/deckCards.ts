import { cardLines, type CardLines } from "./cardLines";
import { query } from "./db";
import { InvalidInput } from "./entries";
import { SOURCES } from "./sources";
import { CARD_STATES, CARDS_AT_ONCE, type CardSearch, type Connection, type DeckCard, type DeckCards } from "./sources/types";
import { inWords, languageOf, openOwn } from "./study";
import { noteRemoval, removeWord } from "./words";

/** Looking through every card of a deck in a flash card app. Like all of its cards, they stay in the app, and Zuke keeps none. */

const TYPES = Object.entries(SOURCES).filter(([, s]) => s.cards).map(([type]) => type);
type Learner = { id: string; languages: { language: string }[] };

async function openCards(userId: string, id: string): Promise<{ connection: Connection; cards: DeckCards }> {
  const connection = await openOwn(userId, id, TYPES);
  return { connection, cards: SOURCES[connection.type]!.cards! };
}

/** `deck` is the one inside the deck that was opened, where it is in one. */
export type ListedCard = CardLines & { id: string; deck: string | null; language: string | null; suspended: boolean };
/** `later` are those that come after the ones it has, to be asked for as somebody gets to them. */
export type CardList = { name: string; cards: ListedCard[]; later: string[] };

const MOST_WORDS = 8;
const isCard = (id: string) => /^\d{1,16}$/.test(id);

const listed = (user: Learner, connection: Connection, deck: string | null) => (card: DeckCard): ListedCard => ({
  ...cardLines(card.front, card.back), id: card.id, suspended: card.suspended,
  deck: card.deck === deck ? null : card.deck, language: languageOf(connection, card.deck, user.languages.map((l) => l.language)),
});

/** What to look for, as an address says it. */
export function readSearch(params: { q?: string | null; show?: string | null; order?: string | null }): CardSearch {
  return { words: (params.q ?? "").normalize("NFC").split(/\s+/).filter(Boolean).slice(0, MOST_WORDS), show: CARD_STATES.find((s) => s === params.show) ?? null, order: params.order === "oldest" ? "oldest" : "newest" };
}

export async function listCards(user: Learner, id: string, deck: string, search: CardSearch): Promise<CardList> {
  const { connection, cards } = await openCards(user.id, id);
  const found = await inWords(cards.find(connection, deck, search));
  if (!found) throw new InvalidInput("That deck is no longer there.");
  const first = found.cards.slice(0, CARDS_AT_ONCE);
  return { name: found.name, cards: first.length ? (await inWords(cards.read(connection, first))).map(listed(user, connection, found.name)) : [], later: found.cards.slice(CARDS_AT_ONCE) };
}

/** Those further down in the list of the deck called `name`. */
export async function moreCards(user: Learner, id: string, name: string, ids: string[]): Promise<ListedCard[]> {
  const { connection, cards } = await openCards(user.id, id), wanted = ids.filter(isCard).slice(0, CARDS_AT_ONCE);
  return wanted.length ? (await inWords(cards.read(connection, wanted))).map(listed(user, connection, name)) : [];
}

async function cardOf(connection: Connection, cards: DeckCards, id: string): Promise<DeckCard> {
  const [card] = isCard(id) ? await inWords(cards.read(connection, [id])) : [];
  if (!card) throw new InvalidInput("That card is no longer there.");
  return card;
}

/** The saved words that a card was made for. */
const wordsOf = (connection: Connection, card: DeckCard) =>
  query<{ id: string }>("SELECT word_id AS id FROM word_deliveries WHERE connection_id = $1 AND card = $2 AND error IS NULL", [connection.id, card.note]);

/** One card with both of its sides. `cards` are all made from the same, itself included, and `word` is whether it was made for a saved word: what goes when it is removed. */
export type OpenedCard = Pick<DeckCard, "front" | "back" | "css" | "number" | "reviews"> & { cards: string[]; word: boolean };

export async function openCard(user: Learner, id: string, card: string): Promise<OpenedCard> {
  const { connection, cards } = await openCards(user.id, id), found = await cardOf(connection, cards, card);
  const [together, words] = await Promise.all([inWords(cards.together(connection, found)), wordsOf(connection, found)]);
  return { front: found.front, back: found.back, css: found.css, number: found.number, reviews: found.reviews, cards: together, word: words.length > 0 };
}

/** Removes a card for good, with all others made from the same. A saved word goes with its card, as the card goes with a word that is removed. */
export async function removeCard(user: Learner, id: string, card: string): Promise<void> {
  const { connection, cards } = await openCards(user.id, id), found = await cardOf(connection, cards, card), words = await wordsOf(connection, found);
  await noteRemoval(connection.id);
  await inWords(cards.remove(connection, found));
  for (const word of words) await removeWord(user.id, word.id);
}

export async function suspendCard(user: Learner, id: string, card: string, on: boolean): Promise<void> {
  const { connection, cards } = await openCards(user.id, id);
  await inWords(cards.suspend(connection, (await cardOf(connection, cards, card)).id, on));
}
