"use client";

/**
 * Where each video was left, so another tab in Zuke, or closing it, never loses
 * the spot. Kept on the device: it has to be right the moment a page closes,
 * and a phone that lost its connection has nobody else to tell.
 */

export type Place = {
  href: string;
  /** Where the video was, or in a book the line, with how much of it was past the top of the screen. */
  position: number; chapter?: number;
  /** When it last moved. */
  at: number;
  /** The audio it played with. */
  audio?: string;
  /** The viewing being logged, so coming back adds to it instead of starting a second entry. */
  session: string; started: number; played: number;
};

const MOST = 50;
/** Coming back later than this is a new viewing. */
const SAME_VIEWING = 6 * 3600_000;

// Two people can share a computer, and neither should continue the other's viewing.
let account = "";
export function placesOf(user: string): void {
  account = user;
  // Places from before they were kept for each person.
  const old = localStorage.getItem("zuke-places");
  if (old) { localStorage.setItem(places(), old); localStorage.removeItem("zuke-places"); }
}
const places = () => `zuke-places:${account}`;
const open = () => `zuke-open-video:${account}`;

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}

export const placeIn = (video: string): Place | null => read<Record<string, Place>>(places())?.[video] ?? null;
export const isSameViewing = (p: Pick<Place, "at">) => Date.now() - p.at < SAME_VIEWING;

/** Leaves alone what another tab has moved on since. */
export function keepPlace(video: string, place: Place): void {
  const all = read<Record<string, Place>>(places()) ?? {};
  if ((all[video]?.at ?? 0) > place.at) return;
  const kept = Object.entries({ ...all, [video]: place }).sort((a, b) => b[1].at - a[1].at).slice(0, MOST);
  localStorage.setItem(places(), JSON.stringify(Object.fromEntries(kept)));
}

type Open = { video: string; at: number };
/** A deck of flashcards has no place in it to go back to: what comes next is up to the app it is from. */
type OpenDeck = { href: string; at: number };
const deck = () => `zuke-open-deck:${account}`;

/** Kept apart from the place, which is also written on the way out, after the video was put away. */
export const markOpen = (video: string) => localStorage.setItem(open(), JSON.stringify({ video, at: Date.now() } satisfies Open));

/** Counts the time to come back from when its page was left, unless it has been put away. */
export function stillOpen(video: string): void {
  if (read<Open>(open())?.video === video) markOpen(video);
}

export const markDeckOpen = (href: string) => localStorage.setItem(deck(), JSON.stringify({ href, at: Date.now() } satisfies OpenDeck));
/** Done, or left for the list of decks. */
export const putDeckAway = () => localStorage.removeItem(deck());

/** The deck that the Cards tab returns to. */
export function openDeck(): string | null {
  const last = read<OpenDeck>(deck());
  return last && isSameViewing(last) ? last.href : null;
}

/** The video or book that the Library tab returns to. Flashcards are part of it `withDecks`, and then it is whichever was open last. */
export function openVideo(withDecks: boolean): string | null {
  const last = read<Open>(open()), place = last && placeIn(last.video);
  const video = place && (isSameViewing(last) || isSameViewing(place)) ? place.href : null;
  const cards = withDecks ? openDeck() : null;
  return cards && (!video || read<OpenDeck>(deck())!.at > last!.at) ? cards : video;
}

/** Going back to the list of videos puts the open one away. Its place is still kept. */
export const putAway = () => localStorage.removeItem(open());
