/** What Zuke opens with, and the bar at the bottom of a phone. Everybody can have their own. */

/** Every page that can be a tab, in the order of a wide screen, which has room for more of them. */
export const TAB_IDS = ["today", "library", "cards", "words", "log", "history", "months", "settings"] as const;
export type TabId = (typeof TAB_IDS)[number];
export const TAB_NAMES: Record<TabId, string> = { today: "Today", library: "Library", cards: "Cards", words: "Words", log: "Log", history: "History", months: "Months", settings: "Settings" };
export const PAGE_OF = { today: "/today", library: "/watch", cards: "/cards", words: "/words", log: "/log", history: "/history", months: "/recap", settings: "/settings" } as const satisfies Record<TabId, string>;
/** The tabs a bar starts with. A wide screen has these whatever the bar has. */
export const FIRST_TABS = ["log", "today", "library", "history", "settings"] as const satisfies readonly TabId[];
/** More would leave no room for their names on a small phone. */
export const FEWEST_TABS = 3, MOST_TABS = 6;

export const STARTS = ["library", "today", "log"] as const satisfies readonly TabId[];
export type Start = (typeof STARTS)[number];

export const BAR_KINDS = { docked: "Docked", floating: "Floating", named: "One name" } as const;
export type BarKind = keyof typeof BAR_KINDS;
/** How the open page is marked. */
export const MARKS = { filled: "Filled", tinted: "Tinted", line: "Line" } as const;
export type BarMark = keyof typeof MARKS;
/** Where a floating bar is. Only as wide as its icons, it can be in reach of one thumb. */
export const PLACES = { wide: "Wide", left: "Left", middle: "Middle", right: "Right" } as const;
export type BarPlace = keyof typeof PLACES;

/**
 * `start` is what Zuke opens with. `round` draws it larger and round, and
 * `highlight` tints it while another page is open. A `colored` bar has the
 * accent color, and one that `hides` does so while somebody scrolls down.
 * `clear` is how much of the page shows through, from 0 to 100. `level` fills
 * the icon of Today with what was logged, `due` counts cards on theirs, and
 * `menus` opens shortcuts from a tab that is held.
 */
export type Bar = { start: Start; order: TabId[]; kind: BarKind; mark: BarMark; place: BarPlace; clear: number } & Record<BarSwitch, boolean>;
export type BarSwitch = "labels" | "round" | "highlight" | "colored" | "hides" | "level" | "due" | "menus";
/** Only what somebody chose, so that a later change of the rest reaches them too. */
export type ChosenBar = Partial<Bar>;

const isStart = (v: unknown): v is Start => (STARTS as readonly unknown[]).includes(v);
/** Settings always stays, because that is where the others come back, and so does something to open Zuke with. */
const isOrder = (v: unknown): v is TabId[] =>
  Array.isArray(v) && v.length >= FEWEST_TABS && v.length <= MOST_TABS && new Set(v).size === v.length && v.every((id) => TAB_IDS.includes(id)) && v.includes("settings") && STARTS.some((id) => v.includes(id));
const isIn = (names: object) => (v: unknown) => typeof v === "string" && Object.hasOwn(names, v);
const isSwitch = (v: unknown) => typeof v === "boolean";
const isShare = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100;
const IS: Record<keyof Bar, (v: unknown) => boolean> = { start: isStart, order: isOrder, kind: isIn(BAR_KINDS), mark: isIn(MARKS), place: isIn(PLACES), labels: isSwitch, round: isSwitch, highlight: isSwitch, colored: isSwitch, clear: isShare, hides: isSwitch, level: isSwitch, due: isSwitch, menus: isSwitch };

/** The parts of a value that are named here, and whether each is something one can choose. */
const partsOf = (value: object) => Object.entries(value).filter(([part, v]) => Object.hasOwn(IS, part) && v !== undefined).map(([part, v]) => ({ part, v, ok: IS[part as keyof Bar](v) }));
const joined = (parts: { part: string; v: unknown }[]) => Object.fromEntries(parts.map(({ part, v }) => [part, v])) as ChosenBar;

/** What of a value is a choice, or null when any of it is not. */
export function readBar(value: unknown): ChosenBar | null {
  if (!value || typeof value !== "object") return null;
  const parts = partsOf(value);
  return parts.every((p) => p.ok) ? joined(parts) : null;
}

const USUAL: Bar = { start: "library", order: [...FIRST_TABS], kind: "docked", mark: "filled", place: "wide", labels: true, round: true, highlight: true, colored: false, clear: 0, hides: false, level: true, due: true, menus: true };
/** What was chosen, and the usual for the rest. A choice that is gone since then, or that only a newer Zuke has, leaves the others as they are. */
export function barOf(chosen: unknown): Bar {
  const bar = { ...USUAL, ...(chosen && typeof chosen === "object" ? joined(partsOf(chosen).filter((p) => p.ok)) : {}) };
  // Two devices can each change one of these, and what Zuke opens with needs its tab.
  return bar.order.includes(bar.start) ? bar : { ...bar, start: STARTS.find((id) => bar.order.includes(id))! };
}

/** Whether an option changes anything about a bar. With one name, the open page has the only one, in a shape of its own. Names need all of the width. */
export function hasOption(bar: Bar, option: BarSwitch | "place"): boolean {
  if (option === "place") return bar.kind === "floating" && !bar.labels;
  if (option === "level") return bar.order.includes("today");
  if (option === "due") return bar.order.includes("cards");
  return bar.kind !== "named" || (option !== "labels" && option !== "round");
}
/** What an option comes to. The choice is kept for the bars that have it. */
export const isOn = (bar: Bar, option: BarSwitch) => bar[option] && hasOption(bar, option);
export const placeOf = (bar: Bar): BarPlace => (hasOption(bar, "place") ? bar.place : "wide");

/** The bar with a tab more or less, or null when that one has to stay or finds no room. Settings stays last where it is. */
export function withTab(bar: Bar, id: TabId): TabId[] | null {
  const { order, start } = bar;
  if (order.includes(id)) return id === "settings" || id === start || order.length <= FEWEST_TABS ? null : order.filter((other) => other !== id);
  if (order.length >= MOST_TABS) return null;
  const end = order.at(-1) === "settings" ? order.length - 1 : order.length;
  return [...order.slice(0, end), id, ...order.slice(end)];
}

/** The pages a menu leads to, in its own order: those of the bar, and on a wide screen the first ones too. */
export const tabsIn = (bar: Bar, wide: boolean): TabId[] => (wide ? TAB_IDS.filter((id) => bar.order.includes(id) || (FIRST_TABS as readonly TabId[]).includes(id)) : bar.order);
/** Pages that nothing else leads to once their tab is gone. */
export const hiddenPages = (bar: Bar): TabId[] => FIRST_TABS.filter((id) => !bar.order.includes(id));
