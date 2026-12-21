/** Shared constants with no server code behind them, so the browser can import them. */

export const CATEGORIES = ["watching", "listening", "reading", "study", "speaking"] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_LABELS: Record<Category, string> = {
  watching: "Watching", listening: "Listening", reading: "Reading", study: "Study", speaking: "Speaking",
};

export const RANGES = [7, 30, 90, 365] as const;
export type Range = (typeof RANGES)[number];

/** One tap titles for study that no app reports automatically. */
export const STUDY_PRESETS = ["Bunpro", "WaniKani", "Anki", "Duolingo", "LingQ", "Renshuu", "jpdb", "Textbook", "Grammar"];
export const SPEAKING_PRESETS = ["Tutor", "Conversation", "Class", "Shadowing", "Language exchange"];
