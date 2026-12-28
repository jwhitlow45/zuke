/** What Zuke opens with, and the bar at the bottom of a phone. Everybody can have their own. */

export const TAB_IDS = ["log", "today", "library", "history", "settings"] as const;
export type TabId = (typeof TAB_IDS)[number];
export const TAB_NAMES: Record<TabId, string> = { log: "Log", today: "Today", library: "Library", history: "History", settings: "Settings" };
export const PAGE_OF = { log: "/log", today: "/today", library: "/watch", history: "/history", settings: "/settings" } as const satisfies Record<TabId, string>;

export const STARTS = ["library", "today", "log"] as const satisfies readonly TabId[];
export type Start = (typeof STARTS)[number];

export const BAR_KINDS = { round: "Round", even: "Even", floating: "Floating", icons: "Icons only", named: "One name" } as const;
export type BarKind = keyof typeof BAR_KINDS;

/** `start` is what Zuke opens with, and it is the large round one in the kinds that have one. */
export type Bar = { start: Start; kind: BarKind; order: TabId[] };
/** Only what somebody chose, so that a later change of the rest reaches them too. */
export type ChosenBar = Partial<Bar>;

const isStart = (v: unknown): v is Start => (STARTS as readonly unknown[]).includes(v);
const isKind = (v: unknown): v is BarKind => typeof v === "string" && Object.hasOwn(BAR_KINDS, v);
const isOrder = (v: unknown): v is TabId[] => Array.isArray(v) && v.length === TAB_IDS.length && TAB_IDS.every((id) => v.includes(id));

/** What of a value is a choice, or null when any of it is not. */
export function readBar(value: unknown): ChosenBar | null {
  if (!value || typeof value !== "object") return null;
  const { start, kind, order } = value as Record<string, unknown>;
  if ((start !== undefined && !isStart(start)) || (kind !== undefined && !isKind(kind)) || (order !== undefined && !isOrder(order))) return null;
  return { ...(start && { start }), ...(kind && { kind }), ...(order && { order }) };
}

/** The tab in the middle, where a thumb rests, and what was there takes its place. */
export function inMiddle(order: readonly TabId[], id: TabId): TabId[] {
  const middle = order[2]!;
  return order.map((o) => (o === id ? middle : o === middle ? id : o));
}

export function barOf(chosen: unknown): Bar {
  const { start = "library", kind = "round", order } = readBar(chosen) ?? {};
  return { start, kind, order: order ?? inMiddle(TAB_IDS, start) };
}
