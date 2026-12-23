/** What goes on a flashcard. */

export type SavedWord = {
  id: string;
  language: string;
  word: string;
  reading: string | null;
  meaning: string;
  sentence: string;
  matched: string | null;
  title: string | null;
  url: string | null;
  image_url: string | null;
  created_at: Date;
  /** The app and deck picked for it on saving, when one was. */
  deck_connection?: string | null;
  deck?: string | null;
};

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The sentence as HTML, with the word made bold where it appears. */
export function sentenceHtml(w: Pick<SavedWord, "sentence" | "matched">): string {
  const at = w.matched ? w.sentence.indexOf(w.matched) : -1;
  if (at < 0) return escapeHtml(w.sentence);
  const end = at + w.matched!.length;
  return `${escapeHtml(w.sentence.slice(0, at))}<b>${escapeHtml(w.matched!)}</b>${escapeHtml(w.sentence.slice(end))}`;
}

export type CardField = "word" | "reading" | "meaning" | "sentence" | "source" | "picture" | "audio";

/** `audio` is however the app at hand writes a sound. */
export const cardFields = (w: SavedWord, audio = ""): Record<CardField, string> => ({
  word: escapeHtml(w.word),
  reading: escapeHtml(w.reading ?? ""),
  meaning: escapeHtml(w.meaning).replace(/\n/g, "<br>"),
  sentence: sentenceHtml(w),
  source: w.url ? `<a href="${escapeHtml(w.url)}">${escapeHtml(w.title ?? w.url)}</a>` : escapeHtml(w.title ?? ""),
  picture: w.image_url ? `<img src="${escapeHtml(w.image_url)}">` : "",
  audio,
});

/** A file every version of Anki imports, phones included. The lines at the top set the columns for it. */
export function ankiFile(words: SavedWord[]): string {
  const cell = (s: string) => s.replace(/[\t\r\n]+/g, " ");
  const rows = words.map((w) => {
    const f = cardFields(w);
    return [f.word, f.reading, f.meaning, f.sentence, f.source, f.picture, `zuke ${w.language}`].map(cell).join("\t");
  });
  return ["#separator:tab", "#html:true", "#columns:Word\tReading\tMeaning\tSentence\tSource\tPicture\tTags", "#tags column:7", ...rows].join("\n") + "\n";
}
