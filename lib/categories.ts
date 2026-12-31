/** Shared constants with no server code behind them, so the browser can import them. */

export const CATEGORIES = ["watching", "listening", "reading", "study", "speaking"] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_LABELS: Record<Category, string> = {
  watching: "Watching", listening: "Listening", reading: "Reading", study: "Study", speaking: "Speaking",
};

export const RANGES = [7, 30, 90, 365] as const;
export type Range = (typeof RANGES)[number];
export const RANGE_LABELS: Record<Range, string> = { 7: "7 days", 30: "30 days", 90: "90 days", 365: "Year" };
export const isRange = (value: unknown): value is Range => (RANGES as readonly unknown[]).includes(value);

/** All kinds of time in a day, week, or month together. */
export const dayTotal = (of: Partial<Record<Category, number>> = {}) => CATEGORIES.reduce((sum, c) => sum + (of[c] ?? 0), 0);

/** One tap titles for study that no app reports automatically. */
export const STUDY_PRESETS = ["Bunpro", "WaniKani", "Anki", "Duolingo", "LingQ", "Renshuu", "jpdb", "Textbook", "Grammar"];
export const SPEAKING_PRESETS = ["Tutor", "Conversation", "Class", "Shadowing", "Language exchange"];
