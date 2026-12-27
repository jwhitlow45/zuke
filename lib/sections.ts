/** The sections of the Library page. Everybody puts their own page together. */

export const SECTIONS = ["continue", "flashcards", "saved", "new", "books", "recent", "easy", "words", "songs", "again", "surprise"] as const;
/** One of those, or a playlist by its id. */
export type SectionId = (typeof SECTIONS)[number] | `playlist:${string}`;
/** One that can be on somebody's page. `about` says what is in it. */
export type Section = { id: SectionId; name: string; about: string };

/** What the page starts with, and goes back to. The rest is there to be added. */
export const USUAL: readonly SectionId[] = ["continue", "flashcards", "saved", "new", "books", "recent"];

const MOST = 60;
const isSection = (id: unknown): id is SectionId => typeof id === "string" && ((SECTIONS as readonly string[]).includes(id) || /^playlist:[\w-]{10,64}$/.test(id));

/** What of a list names sections, each of them once. */
export const readSections = (list: unknown): SectionId[] => (Array.isArray(list) ? [...new Set(list.filter(isSection))].slice(0, MOST) : []);

/** The new order of what is on the page. What somebody chose and has no use for right now, such as while a server is turned off, comes after it and is not lost. */
export const withHidden = (shown: SectionId[], order: SectionId[], sections: Section[]): SectionId[] => [...shown, ...order.filter((id) => !shown.includes(id) && !sections.some((s) => s.id === id))];
