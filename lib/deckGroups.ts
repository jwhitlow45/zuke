import { deckLabel, linesOf, type Branch } from "./deckTree";
import { isInside } from "./sources/deckLanguages";

/**
 * How somebody arranged their decks on Flashcards. A group holds decks of any
 * app, and each app has one to start with, for the decks nobody has put
 * anywhere. A deck goes by its app and the id it has there, so that one renamed
 * in the app stays where it is.
 */

export type DeckGroup = { id: string; /** Null for the group of an app that goes by the app's name. */ name: string | null; decks: string[] };
/** `off` are taken off the page. `fresh` says where new decks of an app go, for those that do not go into its own group. */
export type DeckGroups = { groups: DeckGroup[]; off: string[]; fresh: Record<string, string> };

type App = { id: string; name: string };
type Deck = { id: string; name: string; session?: boolean };

/** `around` is the deck it is shown inside of. `label` leaves that one's name out. */
export type PlacedDeck<A extends App = App, D extends Deck = Deck> = { ref: string; app: A; deck: D; label: string; around: string | null; branch: Branch };
/** `app` is whose own group it is. `waits` are the apps with decks in it that have not said which they have. */
export type ShownGroup<A extends App = App, D extends Deck = Deck> = { id: string; name: string; app: A | null; decks: PlacedDeck<A, D>[]; waits: A[] };
export type Arranged<A extends App = App, D extends Deck = Deck> = { groups: ShownGroup<A, D>[]; off: PlacedDeck<A, D>[] };

/** In place of a group, for new decks that stay off the page. */
export const OFF = "off";
export const ownGroup = (app: string) => `app:${app}`;
export const refOf = (app: string, deck: string) => `${app}/${deck}`;
const appOf = (ref: string) => ref.slice(0, ref.indexOf("/"));

const MOST_GROUPS = 60, MOST_DECKS = 4000, LONGEST_NAME = 60;
const GROUP = /^(app|made):[\w-]{1,64}$/, REF = /^[\w-]{1,64}\/.{1,200}$/s;

/** What of that is an arrangement, with no deck in two places. Null for what is none. */
export function readGroups(input: unknown): DeckGroups | null {
  const { groups, off, fresh } = (input ?? {}) as Record<string, unknown>;
  if (!Array.isArray(groups)) return null;
  const seen = new Set<string>();
  const once = (list: unknown, fits: RegExp) => (Array.isArray(list) ? list : []).filter((v): v is string => typeof v === "string" && fits.test(v) && seen.size < MOST_DECKS && !seen.has(v) && Boolean(seen.add(v)));
  return {
    groups: groups.slice(0, MOST_GROUPS).flatMap((g: Partial<DeckGroup> | null) => {
      const [id] = once([g?.id], GROUP), name = typeof g?.name === "string" ? g.name.trim().slice(0, LONGEST_NAME) || null : null;
      return id && (name || id.startsWith("app:")) ? [{ id, name, decks: once(g!.decks, REF) }] : [];
    }),
    off: once(off, REF),
    fresh: Object.fromEntries(Object.entries(fresh ?? {}).filter(([app, to]) => /^[\w-]{1,64}$/.test(app) && (to === OFF || GROUP.test(String(to)))).slice(0, MOST_GROUPS)) as Record<string, string>,
  };
}

/** The group of each deck, or null for one that is off. An app lists a deck before those inside it, and a new one goes to the deck around it. */
function placesOf(layout: DeckGroups | null, app: string, decks: Deck[]): (string | null)[] {
  const own = ownGroup(app), wanted = layout?.fresh[app], fresh = wanted === OFF ? null : (layout?.groups.find((g) => g.id === wanted)?.id ?? own);
  const chosen = new Map<string, string | null>([...(layout?.groups ?? []).flatMap((g) => g.decks.map((ref) => [ref, g.id] as const)), ...(layout?.off ?? []).map((ref) => [ref, null] as const)]);
  const known = new Map<string, string | null>();
  return decks.map((deck) => {
    let place = chosen.get(refOf(app, deck.id)), around = deck.name;
    // Somebody has just asked for this one, and it is gone when they are done.
    if (place === undefined && deck.session) place = fresh ?? own;
    if (place === undefined) {
      do around = around.slice(0, Math.max(0, around.lastIndexOf("::"))); while (around && !known.has(around));
      place = fresh === null || !around ? fresh : known.get(around)!;
    }
    known.set(deck.name, place);
    return place;
  });
}

/** The decks of an app that are on the page. */
export function onPage<D extends Deck>(layout: DeckGroups | null, app: string, decks: D[]): D[] {
  const places = placesOf(layout, app, decks);
  return decks.filter((_, i) => places[i] !== null);
}

type Item<A extends App, D extends Deck> = Pick<PlacedDeck<A, D>, "ref" | "app" | "deck">;
export const within = (item: Item<App, Deck>, other: Item<App, Deck>) => item.app.id === other.app.id && isInside(item.deck.name, other.deck.name);

/** Says of each deck in a list which one it stands inside of. One moved away from the deck around it stands alone, by its full name. */
function nested<A extends App, D extends Deck>(items: Item<A, D>[]): PlacedDeck<A, D>[] {
  const open: Item<A, D>[] = [];
  const found = items.map((item) => {
    while (open.length && !within(item, open.at(-1)!)) open.pop();
    return { around: open.at(-1), depth: open.push(item) - 1 };
  });
  const lines = linesOf(found.map((f) => f.depth));
  return items.map(({ ref, app, deck }, i) => {
    const { around } = found[i]!;
    return { ref, app, deck, label: deckLabel(around ? deck.name.slice(around.deck.name.length + 2) : deck.name), around: around?.ref ?? null, branch: lines[i]! };
  });
}

/** Puts a deck at the end, or with the deck around it. */
function put<A extends App, D extends Deck>(list: Item<A, D>[], item: Item<A, D>): void {
  let at = -1;
  list.forEach((other, i) => { if (within(item, other) && (at < 0 || within(other, list[at]!))) at = i; });
  if (at < 0) return void list.push(item);
  const around = list[at++]!;
  while (list[at] && within(list[at]!, around)) at++;
  list.splice(at, 0, item);
}

/** What the page shows. `decks` has those of each app that has said which it has. Null as `layout` is a group for each app. */
export function arrange<A extends App, D extends Deck>(layout: DeckGroups | null, apps: A[], decks: Record<string, D[] | undefined>): Arranged<A, D> {
  const owner = (id: string) => apps.find((a) => ownGroup(a.id) === id) ?? null;
  // An app that is not connected anymore takes its group along, unless somebody gave that a name.
  const kept = (layout?.groups ?? []).filter((g) => g.name || owner(g.id)), known = layout && { ...layout, groups: kept };
  const groups: DeckGroup[] = [...kept, ...apps.filter((a) => !kept.some((g) => g.id === ownGroup(a.id))).map((a) => ({ id: ownGroup(a.id), name: null, decks: [] }))];
  const lists = new Map<string | null, Item<A, D>[]>([...groups.map((g) => [g.id, []] as [string, Item<A, D>[]]), [null, []]]);
  const items = new Map(apps.flatMap((app) => {
    const own = decks[app.id] ?? [], places = placesOf(known, app.id, own);
    return own.map((deck, i) => { const ref = refOf(app.id, deck.id); return [ref, { item: { ref, app, deck }, place: places[i]! }] as const; });
  }));
  for (const { id, decks: refs } of [...groups, { id: null, decks: layout?.off ?? [] }]) for (const ref of refs) {
    const found = items.get(ref);
    if (found && items.delete(ref)) lists.get(id)!.push(found.item);
  }
  for (const { item, place } of items.values()) put(lists.get(place)!, item);
  return {
    groups: groups.map((g) => ({
      id: g.id, name: g.name ?? owner(g.id)!.name, app: owner(g.id), decks: nested(lists.get(g.id)!),
      waits: apps.filter((a) => !decks[a.id] && (g.decks.some((ref) => appOf(ref) === a.id) || (g.id === ownGroup(a.id) && !kept.includes(g)))),
    })),
    off: nested(lists.get(null)!),
  };
}

/** Those that hold all the others. The numbers of a deck include those of the decks inside it, so only these are added up. */
export const outermost = <T>(decks: T[], inside: (deck: T, other: T) => boolean): T[] => decks.filter((d) => !decks.some((other) => inside(d, other)));

/** A deck and those shown inside it, which go wherever it goes. */
export function withInner<D extends { branch: Branch }>(list: D[], deck: D): D[] {
  const from = list.indexOf(deck), after = list.slice(from + 1).findIndex((d) => d.branch.depth <= deck.branch.depth);
  return list.slice(from, after < 0 ? undefined : from + 1 + after);
}

export type Draft = { groups: Pick<ShownGroup, "id" | "name" | "decks">[]; off: PlacedDeck[] };

/** Takes a deck off the page. */
export function without({ groups, off }: Arranged, deck: PlacedDeck): Draft {
  const gone = groups.flatMap((g) => (g.decks.includes(deck) ? withInner(g.decks, deck) : [])), rest: Item<App, Deck>[] = [...off];
  for (const d of gone) put(rest, d);
  return { groups: groups.map((g) => ({ ...g, decks: g.decks.filter((d) => !gone.includes(d)) })), off: nested(rest) };
}

/** Puts decks into groups, each to the deck around it or where new ones go. */
function settle(groups: ShownGroup[], decks: PlacedDeck[], fresh: Record<string, string>): Draft["groups"] {
  const all = groups.map((g) => ({ ...g, list: [...g.decks] as Item<App, Deck>[] }));
  for (const deck of decks) put((all.find((g) => g.list.some((d) => within(deck, d))) ?? all.find((g) => g.id === fresh[deck.app.id]) ?? all.find((g) => g.app?.id === deck.app.id)!).list, deck);
  return all.map(({ id, name, list }) => ({ id, name, decks: nested(list) }));
}

/** Puts one back. */
export function withDeck({ groups, off }: Arranged, deck: PlacedDeck, fresh: Record<string, string>): Draft {
  const back = withInner(off, deck);
  return { groups: settle(groups, back, fresh), off: off.filter((d) => !back.includes(d)) };
}

export const withoutGroup = ({ groups, off }: Arranged, gone: ShownGroup, fresh: Record<string, string>): Draft => ({ groups: settle(groups.filter((g) => g !== gone), gone.decks, fresh), off });

/**
 * That as it is saved: null once it is what the page starts with. Decks of an
 * app that has not said which it has stay where they were, and those that an
 * app no longer has are forgotten.
 */
export function layoutOf(before: DeckGroups | null, { groups, off }: Draft, fresh: Record<string, string>, apps: App[], decks: Record<string, Deck[] | undefined>): DeckGroups | null {
  const waits = (ref: string) => !decks[appOf(ref)], refs = (list: PlacedDeck[], had: string[] = []) => [...list.map((d) => d.ref), ...had.filter(waits)];
  const next: DeckGroups = {
    groups: [
      ...groups.map(({ id, name, decks }) => ({ id, name: apps.some((a) => ownGroup(a.id) === id && a.name === name) ? null : name, decks: refs(decks, before?.groups.find((g) => g.id === id)?.decks) })),
      // Its app is not connected right now.
      ...(before?.groups ?? []).filter((g) => !groups.some((o) => o.id === g.id) && !g.name && !apps.some((a) => ownGroup(a.id) === g.id)).map((g) => ({ ...g, decks: refs([], g.decks) })),
    ],
    off: refs(off, before?.off),
    fresh: Object.fromEntries(Object.entries(fresh).filter(([app, to]) => to !== ownGroup(app) && (to === OFF || groups.some((g) => g.id === to)))),
  };
  const usual = arrange(null, apps, decks), order = (of: Pick<DeckGroup, "id" | "name" | "decks">[]) => JSON.stringify(of.map((g) => [g.id, g.name, g.decks]));
  const isUsual = next.off.length === 0 && Object.keys(next.fresh).length === 0 && order(next.groups) === order(usual.groups.map((g) => ({ id: g.id, name: null, decks: refs(g.decks) })));
  return isUsual ? null : next;
}
