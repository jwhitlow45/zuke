import { holdsOthers } from "./items";
import type { About } from "./marks";

/** What the menu of something that is held in the library offers, apart from its three buttons. No server code, so the browser can import it. */

/** What the page knows by itself of something that can be held. */
export type Holdable = {
  /** As in lib/items.ts. */
  item: string; title: string; by: string | null; seconds?: number | null;
  /** The series of an episode, and whether the page is the one of that series. */
  show?: string | null; onShow?: boolean;
  watched?: boolean;
  /** Where it was left, in seconds. */
  position?: number;
  /** In the list of what somebody is in the middle of. */
  begun?: boolean;
  /** What a tap on it does before it opens, such as saying which video of a playlist it is. */
  onOpen?: () => void;
};
export type Option = "earlier" | "over" | "log" | "episodes" | "site" | "remove";

/** `about` is missing while the server has not answered. What only that knows is left out then for good, since a menu that grows under a finger is hard to hit. */
export function optionsFor(of: Holdable, about: About | null, left: number): Option[] {
  const video = !holdsOthers(of.item), show = about?.show ?? of.show;
  const offers: Record<Option, boolean> = {
    earlier: (about?.before ?? 0) > 0,
    over: video && Math.max(left, about?.position ?? of.position ?? 0) > 0,
    log: video && Boolean(about?.seconds ?? of.seconds),
    episodes: video && Boolean(show) && !of.onShow,
    site: Boolean(about?.site),
    remove: Boolean(of.begun && about?.removable),
  };
  return (Object.keys(offers) as Option[]).filter((o) => offers[o]);
}

/** Only videos and series can be watched. A playlist is whatever is in it. */
export const canBeWatched = (item: string) => !item.startsWith("playlist:");

/** From the edges of the window, from the picture, and how wide the menu is. */
const EDGE = 8, GAP = 10, LEAST = 90;
export const WIDTH = 268;
/** Where a menu goes beside what is held, and where the title above both. */
export type Spot = { left: number; top: number; title: number; /** How tall it can be there. */ most: number };
/** `ceiling` and `floor` are what of the window is free, and `tall` how tall the menu and the title are. */
export function spotFor(on: { left: number; top: number; right: number; bottom: number }, tall: { menu: number; title: number }, { ceiling, floor, width }: { ceiling: number; floor: number; width: number }): Spot {
  const within = (left: number) => Math.max(EDGE, Math.min(left, width - EDGE - WIDTH));
  // A long title without room above goes over what is held, and the menu under both.
  const above = Math.max(ceiling, on.top - GAP - tall.title), under = Math.max(on.bottom + GAP, above + tall.title + GAP);
  if (under + tall.menu <= floor) return { left: within(on.left), top: under, title: above, most: tall.menu };
  // What is held can itself be half behind the bar.
  const over = Math.min(on.top - GAP, floor) - tall.menu;
  if (over - GAP - tall.title >= ceiling) return { left: within(on.left), top: over, title: over - GAP - tall.title, most: tall.menu };
  // A phone on its side has no room above or below.
  const beside = on.right + GAP + WIDTH <= width - EDGE ? on.right + GAP : on.left - GAP - WIDTH;
  const top = Math.min(Math.max(ceiling + tall.title + GAP, Math.min(on.top, floor - tall.menu)), floor - LEAST);
  return { left: within(beside), top, title: Math.max(ceiling, Math.min(above, top - GAP - tall.title)), most: Math.max(LEAST, floor - top) };
}
