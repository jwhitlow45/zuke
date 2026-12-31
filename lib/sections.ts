/** The sections of the Library page and of Today. Everybody puts their own pages together. */

/** One that can be on somebody's page. `about` says what is in it. */
export type Section<Id extends string = string> = { id: Id; name: string; about: string };

const MOST = 60;
/** What of a list names sections of a page, each of them once. `made` is for those people make themselves. */
const reader = <Id extends string>(names: readonly string[], made: RegExp) => (list: unknown): Id[] =>
  (Array.isArray(list) ? [...new Set(list.filter((id): id is Id => typeof id === "string" && (names.includes(id) || made.test(id))))].slice(0, MOST) : []);

export const SECTIONS = ["continue", "flashcards", "saved", "new", "books", "recent", "easy", "words", "songs", "again", "surprise"] as const;
/** One of those, or a playlist by its id. */
export type SectionId = (typeof SECTIONS)[number] | `playlist:${string}`;
/** What the Library page starts with, and goes back to. The rest is there to be added. */
export const USUAL: readonly SectionId[] = ["continue", "flashcards", "saved", "new", "books", "recent"];
export const readSections = reader<SectionId>(SECTIONS, /^playlist:[\w-]{10,64}$/);
/** The page of somebody, from what is kept of it. */
export const libraryOrder = (kept: unknown) => (Array.isArray(kept) ? readSections(kept) : [...USUAL]);

export const TODAY_SECTIONS = ["today", "time", "subtitles", "titles", "places", "year", "week", "milestones", "hours", "flashcards"] as const;
/** One of those, or a goal by its id. */
export type TodayId = (typeof TODAY_SECTIONS)[number] | `goal:${string}`;
/** What Today starts with. */
export const USUAL_TODAY: readonly TodayId[] = ["today", "time", "subtitles", "titles", "places", "year"];
export const readToday = reader<TodayId>(TODAY_SECTIONS, /^goal:[\w-]{10,64}$/);
export const todayOrder = (kept: unknown) => (Array.isArray(kept) ? readToday(kept) : [...USUAL_TODAY]);

/** The new order of what is on the page. What somebody chose and has no use for right now, such as while a server is turned off, comes after it and is not lost. */
export const withHidden = <Id extends string>(shown: Id[], order: Id[], sections: Section<Id>[]): Id[] => [...shown, ...order.filter((id) => !shown.includes(id) && !sections.some((s) => s.id === id))];

// ------------------------------------------------------- where they go on a wide screen

/** Sections that take the whole width. The others are cards. */
const WIDE = new Set<string>(["time", "year"]);
/** What fits beside the graph on a wide screen, in pixels. */
const BESIDE = 560, GAP = 16;

export type Block<Id> = { /** Side by side, up to three. */ row: Id[] } | { /** The graph, with others stacked beside it. In the order of the page. */ beside: Id[] } | { wide: Id };

/**
 * Lays the sections out for a wide screen without changing their order, which
 * is the one a phone shows. The graph has the ones next to it at its side, as
 * many as it is tall. `tall` guesses how much room one takes.
 */
export function blocksOf<Id extends string>(order: Id[], tall: (id: Id) => number): Block<Id>[] {
  const blocks: Block<Id>[] = [];
  /** No row of three leaves one behind by itself. */
  const rows = (cards: Id[]) => {
    for (let i = 0; i < cards.length;) {
      const left = cards.length - i, size = left === 4 ? 2 : Math.min(3, left);
      blocks.push({ row: cards.slice(i, (i += size)) });
    }
  };
  let cards: Id[] = [];
  for (let i = 0; i < order.length; i++) {
    const id = order[i]!;
    if (!WIDE.has(id)) { cards.push(id); continue; }
    if (id !== "time") { rows(cards); cards = []; blocks.push({ wide: id }); continue; }
    let room = BESIDE;
    const takes = (card: Id | undefined): card is Id => card !== undefined && !WIDE.has(card) && tall(card) <= room;
    const before: Id[] = [], after: Id[] = [];
    while (takes(cards.at(-1))) { room -= tall(cards.at(-1)!) + GAP; before.unshift(cards.pop()!); }
    while (takes(order[i + 1])) { room -= tall(order[i + 1]!) + GAP; after.push(order[++i]!); }
    rows(cards);
    cards = [];
    blocks.push(before.length + after.length > 0 ? { beside: [...before, id, ...after] } : { wide: id });
  }
  rows(cards);
  return blocks;
}
