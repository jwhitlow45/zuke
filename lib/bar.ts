/** What Zuke opens with, and the bar at the bottom of a phone. Everybody can have their own. */

export const TAB_IDS = ["log", "today", "library", "history", "settings"] as const;
export type TabId = (typeof TAB_IDS)[number];
export const TAB_NAMES: Record<TabId, string> = { log: "Log", today: "Today", library: "Library", history: "History", settings: "Settings" };
export const PAGE_OF = { log: "/log", today: "/today", library: "/watch", history: "/history", settings: "/settings" } as const satisfies Record<TabId, string>;

export const STARTS = ["library", "today", "log"] as const satisfies readonly TabId[];
export type Start = (typeof STARTS)[number];

export const BAR_KINDS = { docked: "Docked", floating: "Floating", named: "One name" } as const;
export type BarKind = keyof typeof BAR_KINDS;

/** `start` is what Zuke opens with. `round` draws it larger and round, and `highlight` tints it while another page is open. */
export type Bar = { start: Start; order: TabId[]; kind: BarKind; labels: boolean; round: boolean; highlight: boolean };
export type BarOption = "labels" | "round" | "highlight";
/** Only what somebody chose, so that a later change of the rest reaches them too. */
export type ChosenBar = Partial<Bar>;

const isStart = (v: unknown): v is Start => (STARTS as readonly unknown[]).includes(v);
const isOrder = (v: unknown): v is TabId[] => Array.isArray(v) && v.length === TAB_IDS.length && TAB_IDS.every((id) => v.includes(id));
const isIn = (names: object) => (v: unknown) => typeof v === "string" && Object.hasOwn(names, v);
const isSwitch = (v: unknown) => typeof v === "boolean";
const IS: Record<keyof Bar, (v: unknown) => boolean> = { start: isStart, order: isOrder, kind: isIn(BAR_KINDS), labels: isSwitch, round: isSwitch, highlight: isSwitch };

/** The parts of a value that are named here, and whether each is something one can choose. */
const partsOf = (value: object) => Object.entries(value).filter(([part, v]) => Object.hasOwn(IS, part) && v !== undefined).map(([part, v]) => ({ part, v, ok: IS[part as keyof Bar](v) }));
const joined = (parts: { part: string; v: unknown }[]) => Object.fromEntries(parts.map(({ part, v }) => [part, v])) as ChosenBar;

/** What of a value is a choice, or null when any of it is not. */
export function readBar(value: unknown): ChosenBar | null {
  if (!value || typeof value !== "object") return null;
  const parts = partsOf(value);
  return parts.every((p) => p.ok) ? joined(parts) : null;
}

/** What was chosen, and the usual for the rest. A choice that is gone since then, or that only a newer Zuke has, leaves the others as they are. */
export function barOf(chosen: unknown): Bar {
  const { start = "library", order, kind = "docked", labels = true, round = true, highlight = true } = chosen && typeof chosen === "object" ? joined(partsOf(chosen).filter((p) => p.ok)) : {};
  return { start, order: order ?? [...TAB_IDS], kind, labels, round, highlight };
}

/** Whether an option changes anything about this kind of bar. With one name, the open page has the only one, in a shape of its own. */
export const hasOption = (kind: BarKind, option: BarOption) => kind !== "named" || option === "highlight";
/** What an option comes to. The choice is kept for the kinds that have it. */
export const isOn = (bar: Bar, option: BarOption) => bar[option] && hasOption(bar.kind, option);
