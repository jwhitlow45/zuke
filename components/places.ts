"use client";

/**
 * Where each video was left, so another tab in Zuke, or closing it, never loses
 * the spot. Kept on the device: it has to be right the moment a page closes,
 * and a phone that lost its connection has nobody else to tell.
 */

export type Place = {
  href: string;
  /** Where the video was. */
  position: number;
  at: number;
  /** The viewing being logged, so coming back adds to it instead of starting a second entry. */
  session: string; started: number; played: number;
};

const PLACES = "zuke-places";
const OPEN = "zuke-open-video";
const MOST = 50;
/** Coming back later than this is a new viewing. */
const SAME_VIEWING = 6 * 3600_000;

function read(): Record<string, Place> {
  try {
    return JSON.parse(localStorage.getItem(PLACES) ?? "{}") as Record<string, Place>;
  } catch {
    return {};
  }
}

export const placeIn = (video: string): Place | null => read()[video] ?? null;
export const isSameViewing = (p: Pick<Place, "at">) => Date.now() - p.at < SAME_VIEWING;

export function keepPlace(video: string, place: Omit<Place, "at">): void {
  const all = { ...read(), [video]: { ...place, at: Date.now() } };
  const kept = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, MOST);
  localStorage.setItem(PLACES, JSON.stringify(Object.fromEntries(kept)));
}

/** Kept apart from the place, which is also written on the way out, after the video was put away. */
export const markOpen = (video: string) => localStorage.setItem(OPEN, video);

/** The video the Watch tab returns to. */
export function openVideo(): string | null {
  const place = placeIn(localStorage.getItem(OPEN) ?? "");
  return place && isSameViewing(place) ? place.href : null;
}

/** Going back to the list of videos puts the open one away. Its place is still kept. */
export const putAway = () => localStorage.removeItem(OPEN);
