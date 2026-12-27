import { withoutSite } from "./browser";
import { keepRecording, youtubeAudio } from "./clips";
import { FORMS } from "./conjugationForms";
import { one, query } from "./db";
import { dictionaryReady, lookupAt, type LookupResult } from "./dictionary";
import { LIMITS } from "./entries";
import { sameWord } from "./known";
import { hasDictionary, languageOfScript } from "./languages";
import { siteAt } from "./places";
import { cardMeaning, senseLabels } from "./senses";
import { youtubeTranscript, type Line } from "./transcripts";
import { whenSaid } from "./whenSaid";

/** Looking words up on pages that are not Zuke's, for the browser extension. It only draws what it is told here. */

/** Languages that share a script with another, or use several. For the rest the browser knows the one script. */
const WRITTEN_IN: Record<string, string[]> = { Jpan: ["Hiragana", "Katakana", "Han"], Kore: ["Hangul", "Han"], Hans: ["Han"], Hant: ["Han"] };

/** The letters of a language, as a regular expression. By extensions, because the long vowel mark and the repetition mark belong to no single script. */
function lettersOf(language: string): string {
  const script = new Intl.Locale(language).maximize().script ?? "Latn";
  return `(?=[\\p{L}\\p{M}\\p{N}])[${(WRITTEN_IN[script] ?? [script]).map((s) => `\\p{Script_Extensions=${s}}`).join("")}]`;
}
const starts = (text: string, language: string) => new RegExp(`^${lettersOf(language)}`, "u").test(text);

/**
 * The one of somebody's languages that a text is in, and null when it is in none
 * of them. `hint` is what the page says it is written in. It only settles a tie,
 * because pages say nothing about a sentence in another language.
 */
export function languageToStudy(text: string, hint: string | null, learned: string[]): string | null {
  const able = learned.filter((l) => starts(text, l));
  const written = languageOfScript(text);
  return able.find((l) => l === written) ?? able.find((l) => l === hint) ?? able[0] ?? null;
}

const shown = (r: LookupResult, saved: string[]) => ({
  id: r.id, word: r.word, reading: r.reading, pitch: r.pitch ?? null, matched: r.matched, back: r.back ?? 0, steps: r.steps,
  pieces: r.conjugation?.pieces.map((p) => ({ text: p.text, name: p.form && FORMS[p.form].name })) ?? null,
  senses: r.senses.slice(0, 6).map((s, i) => ({ text: s.glosses.join("; "), about: senseLabels(s).join(", "), here: i < (r.fitting ?? 0) })),
  parts: r.parts ?? null, meaning: cardMeaning(r.senses), saved,
});

export type WordCard = {
  /** The letters of every language somebody learns. The extension keeps other text to itself. */
  letters: string;
  /** Null when the text is in none of the languages somebody learns. */
  language: string | null; ready: boolean; results: ReturnType<typeof shown>[];
  /** Whether Zuke gets the sound of a YouTube video by itself, so that nobody has to record it. */
  youtube: boolean;
};

export async function wordCard(userId: string, learned: string[], { text, before, hint }: { text: string; before: string; hint: string | null }): Promise<WordCard> {
  const able = learned.filter(hasDictionary);
  const language = languageToStudy(text, hint, able);
  const nothing = { letters: [...new Set(able.map(lettersOf))].join("|") || "(?!)", language, results: [], youtube: youtubeAudio() };
  if (!language) return { ...nothing, ready: true };
  if (!(await dictionaryReady(language))) return { ...nothing, ready: false };
  const { results } = await lookupAt(text, before, language);
  const known = await query<{ id: string; word: string; reading: string | null }>(
    "SELECT id, word, reading FROM saved_words WHERE user_id = $1 AND language = $2 AND word = ANY($3::text[])", [userId, language, results.map((r) => r.word)],
  );
  return { ...nothing, ready: true, results: results.map((r) => shown(r, known.filter((k) => sameWord(k, r)).map((k) => k.id))) };
}

const letters = (text: string) => text.normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
/** How far the time somebody saw a caption at can be from the time in the transcript. */
const NEAR_SECONDS = 20;

/** The lines a sentence on the screen is made of. A caption can show half of one, or two at once. */
export function linesSaying(lines: Line[], sentence: string, at: number): [from: number, to: number] | null {
  const whole = letters(sentence);
  if (!whole) return null;
  const near = (line: Line | undefined) => line && Math.abs(line.start - at) <= NEAR_SECONDS ? letters(line.text) : "";
  const says = (text: string) => text !== "" && (whole.includes(text) || text.includes(whole));
  let best: [number, number] | null = null;
  const far = ([from, to]: [number, number]) => Math.max(0, lines[from]!.start - at, at - lines[to]!.end);
  for (let i = 0; i < lines.length; i++) {
    let found = near(lines[i]), to = i;
    if (!says(found)) continue;
    // Only as many as the sentence has. The same words said twice are two moments. Automatic captions come word by word, so the last line can be there in part.
    while (!found.includes(whole) && near(lines[to + 1]) && says(found + near(lines[to + 1]))) found += near(lines[++to]);
    if (!best || far([i, to]) < far(best) || (far([i, to]) === far(best) && to - i > best[1] - best[0])) best = [i, to];
    i = to;
  }
  return best;
}

/** Works out when the sentence of a word saved on YouTube's own page is said. The extension only knows what was on the screen, and about when. */
async function findMoment(wordId: string, seen: unknown): Promise<void> {
  const { youtube, at } = (seen && typeof seen === "object" ? seen : {}) as Record<string, unknown>;
  if (!youtubeAudio() || typeof youtube !== "string" || typeof at !== "number") return;
  const word = await one<{ language: string; sentence: string }>("SELECT language, sentence FROM saved_words WHERE id::text = $1 AND heard_at IS NULL", [wordId]);
  if (!word) return;
  // Without a transcript the card has the sentence read aloud, as for any other page.
  const transcript = await youtubeTranscript(youtube, word.language).catch(() => null);
  const found = transcript && linesSaying(transcript.lines, word.sentence, at);
  if (found) await query("UPDATE saved_words SET heard_at = $2 WHERE id = $1", [wordId, JSON.stringify({ youtube, ...whenSaid(transcript.lines, ...found, word.language) })]);
}

/** A word as the extension sends it. On most sites the name of the page is all it knows about what was watched or read. */
export function fromPage(input: Record<string, unknown>): Record<string, unknown> {
  const site = siteAt(typeof input.url === "string" ? input.url : null);
  const page = typeof input.page === "string" ? input.page.trim().slice(0, LIMITS.title) : "";
  return { ...input, title: input.title ?? (page && (site ? withoutSite(page, site) : page)) };
}

/** Gets hold of the sound for a word saved outside of Zuke, from a recording or from knowing the moment, and then lets its card go. */
export async function settleSound(wordId: string, { recording, seen_at }: Record<string, unknown>): Promise<void> {
  if (!recording && !seen_at) return;
  try {
    if (!(await keepRecording(wordId, recording))) await findMoment(wordId, seen_at);
  } finally {
    await query("UPDATE saved_words SET card_after = NULL WHERE id::text = $1", [wordId]);
  }
}
