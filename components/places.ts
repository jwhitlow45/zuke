"use client";

import { partsOf } from "@/lib/items";
import { isFresh, keepText, readKept } from "./kept";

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
  /** The quality picked for it alone, and when. */
  quality?: string; pickedAt?: number;
  /** The viewing being logged, so coming back adds to it instead of starting a second entry. */
  session: string; started: number; played: number;
};

/** What the place of a video is kept under. */
export const placeKey = (item: string) => { const { connection, id } = partsOf(item); return connection ? `${connection}:${id}` : id; };

const MOST = 50;
/** What was picked for one video alone counts this long after that, or after the video last moved. Whoever comes back later gets what they usually have. */
const PICKED_MS = 60 * 60_000;

// Two people can share a computer, and neither should continue the other's viewing.
let account = "";
export const placesOf = (user: string) => { account = user; };
const places = () => `zuke-places:${account}`;
const open = () => `zuke-open-video:${account}`;

export const placeIn = (video: string): Place | null => readKept<Record<string, Place>>(places())?.[video] ?? null;
export const isPickKept = (at: number, now = Date.now()) => now - at < PICKED_MS;
export function pickedQuality(video: string, now = Date.now()): string | undefined {
  const place = placeIn(video);
  return place && isPickKept(Math.max(place.at, place.pickedAt ?? 0), now) ? place.quality : undefined;
}
export const isSameViewing = (p: Pick<Place, "at">) => isFresh(p);

export type Opening = {
  id: string;
  /** Asked for by the link, in seconds. Null means wherever it was left. */
  startAt: number | null;
  /** From the beginning, wherever it was left. */
  fromStart?: boolean;
  /** Where another app left it. */
  elsewhere?: { position: number; at: number } | null;
};
/** The second a video opens at. The more recent of the two places it was left at wins, with a minute of slack, because the server hears about the same viewing a little later and a little less exactly. */
export function opensAt({ id, startAt, fromStart, elsewhere }: Opening): number {
  if (startAt !== null || fromStart) return startAt ?? 0;
  const left = placeIn(id);
  return left && !(elsewhere && elsewhere.at > left.at + 60_000) ? left.position : (elsewhere?.position ?? 0);
}

/** Leaves alone what another tab has moved on since. */
export function keepPlace(video: string, place: Place): void {
  const all = readKept<Record<string, Place>>(places()) ?? {};
  if ((all[video]?.at ?? 0) > place.at) return;
  const kept = Object.entries({ ...all, [video]: place }).sort((a, b) => b[1].at - a[1].at).slice(0, MOST);
  keepText(places(), JSON.stringify(Object.fromEntries(kept)));
}

/** For videos that are to open at their start again. Gives back what is gone, for `putPlacesBack`. */
export function forgetPlaces(videos: string[]): Record<string, Place> {
  const all = readKept<Record<string, Place>>(places()) ?? {}, gone: Record<string, Place> = {};
  for (const v of videos) if (all[v]) { gone[v] = all[v]; delete all[v]; }
  if (Object.keys(gone).length) keepText(places(), JSON.stringify(all));
  return gone;
}
/** Only those of `videos`. One that was opened since then has a place of its own again. */
export const putPlacesBack = (gone: Record<string, Place>, videos: string[]) => { for (const v of videos) if (gone[v] && !placeIn(v)) keepPlace(v, gone[v]); };

type Open = { video: string; at: number };
/** A deck of flashcards has no place in it to go back to: what comes next is up to the app it is from. */
type OpenDeck = { href: string; at: number };
const deck = () => `zuke-open-deck:${account}`;

/** Kept apart from the place, which is also written on the way out, after the video was put away. */
export const markOpen = (video: string) => keepText(open(), JSON.stringify({ video, at: Date.now() } satisfies Open));

/** Counts the time to come back from when its page was left, unless it has been put away. */
export function stillOpen(video: string): void {
  if (readKept<Open>(open())?.video === video) markOpen(video);
}

export const markDeckOpen = (href: string) => keepText(deck(), JSON.stringify({ href, at: Date.now() } satisfies OpenDeck));
/** Done, or left for the list of decks. */
export const putDeckAway = () => keepText(deck(), null);

/** The deck that the Cards tab returns to. */
export function openDeck(): string | null {
  const last = readKept<OpenDeck>(deck());
  return last && isSameViewing(last) ? last.href : null;
}

/** The video or book that the Library tab returns to. Flashcards are part of it `withDecks`, and then it is whichever was open last. */
export function openVideo(withDecks: boolean): string | null {
  const last = readKept<Open>(open()), place = last && placeIn(last.video);
  const video = place && (isSameViewing(last) || isSameViewing(place)) ? place.href : null;
  const cards = withDecks ? openDeck() : null;
  return cards && (!video || readKept<OpenDeck>(deck())!.at > last!.at) ? cards : video;
}

/** Going back to the list of videos puts the open one away. Its place is still kept. */
export const putAway = () => keepText(open(), null);
