import { withoutTags } from "./cut";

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

/** Languages iPhones and Macs have a voice for. Anki finds a voice only by its exact language and country. */
const SPOKEN = new Set(["bg", "ca", "cs", "da", "de", "el", "en", "es", "fi", "fr", "he", "hi", "hr", "hu", "id", "it", "ja", "ko", "ms", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "ta", "th", "tr", "uk", "vi", "zh"]);

/** What somebody says in a line. Captions describe sounds in brackets, such as [laughs]. Empty when there is nothing else. */
export function spoken(sentence: string): string {
  const said = sentence.replace(/[[\uff3b][^\]\uff3d]*[\]\uff3d]/g, " ").replace(/\s+/g, " ").trim();
  return /[\p{L}\p{N}]/u.test(said) ? said : "";
}

/**
 * The sentence for the device's own voice to read, on an Anki card without the
 * audio of somebody saying it. Written into a field, because a change to the
 * templates of a note type would miss the ones people made themselves.
 */
export function readAloud(w: Pick<SavedWord, "language" | "word" | "matched" | "sentence">): string {
  const voice = { no: "nb_NO", yue: "zh_HK" }[w.language] ?? (SPOKEN.has(w.language) ? `${w.language}_${new Intl.Locale(w.language).maximize().region}` : null);
  if (!voice) return "";
  // A bracket could end the tag.
  const words = (spoken(w.sentence) || (w.matched ?? w.word)).replace(/[[\]]/g, "");
  return `[anki:tts lang=${voice}]${escapeHtml(words)}[/anki:tts]`;
}

/**
 * What an Anki card plays: the sentence as it was said, or else the device's own
 * voice. A caption such as [music] has the music itself, which does not say how
 * the word is pronounced, so there the voice says it first.
 */
export const played = (w: Pick<SavedWord, "language" | "word" | "matched" | "sentence">, file: string | null): string =>
  file === null ? readAloud(w) : `${w.sentence && !spoken(w.sentence) ? readAloud(w) : ""}[sound:${file}]`;

const VOICE = /\[anki:tts lang=[^\][]*\]((?:(?!\[anki:tts)[\s\S])*?)\[\/anki:tts\]/g;
/** The words between tags, however Anki's editor wrote them since. */
export const saysOnly = (html: string) => withoutTags(html).replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").normalize("NFC").replace(/\s+/g, " ").trim();

/**
 * What to write into which field of an Anki note, so that it plays the sentence
 * out of its video from now on, or no longer does. `place` is the field for
 * sound, for a language no device has a voice for. Null when there is nothing to change.
 */
export function swapAudio(fields: Record<string, string>, w: SavedWord, on: boolean, place: string | null): Record<string, string> | null {
  const file = `zuke-${w.id}.mp3`, tag = `[sound:${file}]`, names = Object.keys(fields);
  const holding = names.find((n) => fields[n]!.includes(tag));
  const change = (name: string, from: string, to: string) => ({ [name]: fields[name]!.replace(from, () => to) });
  if (!on) {
    if (!holding) return null;
    const all = played(w, file);
    return fields[holding]!.includes(all) ? change(holding, all, played(w, null)) : change(holding, tag, played(w, null));
  }
  if (holding) return null;
  const mine = [...readAloud(w).matchAll(VOICE)].map((m) => saysOnly(m[1]!))[0];
  for (const name of names) for (const [voice, says] of fields[name]!.matchAll(VOICE)) if (saysOnly(says!) === mine) return change(name, voice, played(w, file));
  // Two sentences of a word can share a card, which then plays the first one.
  const other = names.some((n) => /\[sound:zuke-(?!said-)|\[anki:tts/.test(fields[n]!)), about = !w.sentence || names.some((n) => saysOnly(fields[n]!).includes(saysOnly(sentenceHtml(w))));
  return !mine && place && place in fields && !other && about ? { [place]: fields[place]! + played(w, file) } : null;
}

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

/** A file every version of Anki imports, phones included. The lines at the top set the columns for it. `formOn` explains the form a word has in its sentence, as HTML. */
export function ankiFile(words: SavedWord[], formOn: (word: SavedWord) => string = () => ""): string {
  const cell = (s: string) => s.replace(/[\t\r\n]+/g, " ");
  const rows = words.map((w) => {
    const f = cardFields(w);
    return [f.word, f.reading, f.meaning + formOn(w), f.sentence, f.source, f.picture, `zuke ${w.language}`].map(cell).join("\t");
  });
  return ["#separator:tab", "#html:true", "#columns:Word\tReading\tMeaning\tSentence\tSource\tPicture\tTags", "#tags column:7", ...rows].join("\n") + "\n";
}
