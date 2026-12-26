import type { Due } from "./sources/types";

/** What is left to study is counted in the three kinds Anki has. */
export const KINDS = [["new", "new"], ["learning", "learning"], ["review", "to\u00a0review"]] as const satisfies readonly (readonly [keyof Due, string])[];
export const total = (due: Due) => due.new + due.learning + due.review;
