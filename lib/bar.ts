/** What Zuke opens with, and the bar at the bottom of a phone. Everybody can have their own. */

export const TAB_IDS = ["log", "today", "library", "history", "settings"] as const;
export type TabId = (typeof TAB_IDS)[number];
export const TAB_NAMES: Record<TabId, string> = { log: "Log", today: "Today", library: "Library", history: "History", settings: "Settings" };
export const PAGE_OF = { log: "/log", today: "/today", library: "/watch", history: "/history", settings: "/settings" } as const satisfies Record<TabId, string>;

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
 * `clear` is how much of the page shows through, from 0 to 100.
 */
export type Bar = { start: Start; order: TabId[]; kind: BarKind; mark: BarMark; place: BarPlace; clear: number } & Record<BarSwitch, boolean>;
export type BarSwitch = "labels" | "round" | "highlight" | "colored" | "hides";
/** Only what somebody chose, so that a later change of the rest reaches them too. */
export type ChosenBar = Partial<Bar>;

const isStart = (v: unknown): v is Start => (STARTS as readonly unknown[]).includes(v);
const isOrder = (v: unknown): v is TabId[] => Array.isArray(v) && v.length === TAB_IDS.length && TAB_IDS.every((id) => v.includes(id));
const isIn = (names: object) => (v: unknown) => typeof v === "string" && Object.hasOwn(names, v);
const isSwitch = (v: unknown) => typeof v === "boolean";
const isShare = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100;
const IS: Record<keyof Bar, (v: unknown) => boolean> = { start: isStart, order: isOrder, kind: isIn(BAR_KINDS), mark: isIn(MARKS), place: isIn(PLACES), labels: isSwitch, round: isSwitch, highlight: isSwitch, colored: isSwitch, clear: isShare, hides: isSwitch };

/** The parts of a value that are named here, and whether each is something one can choose. */
const partsOf = (value: object) => Object.entries(value).filter(([part, v]) => Object.hasOwn(IS, part) && v !== undefined).map(([part, v]) => ({ part, v, ok: IS[part as keyof Bar](v) }));
const joined = (parts: { part: string; v: unknown }[]) => Object.fromEntries(parts.map(({ part, v }) => [part, v])) as ChosenBar;

/** What of a value is a choice, or null when any of it is not. */
export function readBar(value: unknown): ChosenBar | null {
  if (!value || typeof value !== "object") return null;
  const parts = partsOf(value);
  return parts.every((p) => p.ok) ? joined(parts) : null;
}

const USUAL: Bar = { start: "library", order: [...TAB_IDS], kind: "docked", mark: "filled", place: "wide", labels: true, round: true, highlight: true, colored: false, clear: 0, hides: false };
/** What was chosen, and the usual for the rest. A choice that is gone since then, or that only a newer Zuke has, leaves the others as they are. */
export function barOf(chosen: unknown): Bar {
  return { ...USUAL, ...(chosen && typeof chosen === "object" ? joined(partsOf(chosen).filter((p) => p.ok)) : {}) };
}

/** Whether an option changes anything about a bar. With one name, the open page has the only one, in a shape of its own. Names need all of the width. */
export const hasOption = (bar: Bar, option: BarSwitch | "place") =>
  option === "place" ? bar.kind === "floating" && !bar.labels : bar.kind !== "named" || (option !== "labels" && option !== "round");
/** What an option comes to. The choice is kept for the bars that have it. */
export const isOn = (bar: Bar, option: BarSwitch) => bar[option] && hasOption(bar, option);
export const placeOf = (bar: Bar): BarPlace => (hasOption(bar, "place") ? bar.place : "wide");
