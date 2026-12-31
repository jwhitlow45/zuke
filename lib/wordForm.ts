import { escapeHtml, type SavedWord } from "./cards";
import { breakdown, type Breakdown } from "./conjugationForms";
import { cut } from "./cut";
import { dictionaryReady, lookupAt } from "./dictionary";
import { Terms, wordsAt } from "./japaneseLookup";
import { sameWord } from "./known";
import { hasDictionary } from "./languages";

/** The form a saved word has in its sentence, explained on its card the way the dictionary explains it. */
export type WordForm = { matched: string; language: string; breakdown: Breakdown | null; steps: string[] };

/** As much as a tap in a transcript sends, so that a card says what the dictionary said there. */
const AFTER = 80, BEFORE = 20;

/** Null for a word that stands there as the dictionary has it, or whose form is not certain. Undefined while its dictionary is missing. */
export async function formOf({ language, word, reading, matched, sentence }: Pick<SavedWord, "language" | "word" | "reading" | "matched" | "sentence">, terms = new Terms()): Promise<WordForm | null | undefined> {
  if (!matched || matched === word || !hasDictionary(language)) return null;
  if (!(await dictionaryReady(language))) return undefined;
  for (let at = sentence.indexOf(matched); at >= 0; at = sentence.indexOf(matched, at + 1)) {
    const after = sentence.slice(at, at + AFTER), before = sentence.slice(Math.max(0, at - BEFORE), at);
    const results = language === "ja" ? await wordsAt(after, before, terms) : (await lookupAt(after, before, language)).results;
    const found = results.find((r) => r.matched === matched && !r.back && sameWord({ word, reading }, r));
    if (!found) continue;
    if (found.conjugation) return { matched, language, breakdown: breakdown(found.conjugation), steps: found.steps };
    // Japanese endings that could not be explained are a guess, and a card is learned by heart.
    return language !== "ja" && found.steps.length ? { matched, language, breakdown: null, steps: found.steps } : null;
  }
  return null;
}

/** Few enough that the lookups leave connections to the database for everybody else. */
const AT_ONCE = 4;

/** The same for many words, by the ids of those that have one. */
export async function formsOf(words: SavedWord[]): Promise<Map<string, WordForm>> {
  const forms = new Map<string, WordForm>();
  for (let at = 0; at < words.length; at += AT_ONCE) {
    const terms = new Terms();
    await Promise.all(words.slice(at, at + AT_ONCE).map(async (word) => {
      const form = await formOf(word, terms);
      if (form) forms.set(word.id, form);
    }));
  }
  return forms;
}

const MARK = "zuke-form";
/** With no <div> inside, so that the next end of one is its own. */
const FORM_HTML = new RegExp(`<div class="?${MARK}\\b`);
export const hasForm = (html: string) => html.includes(MARK);
/** What was on the card without it. The words in it are no words of the card. */
export const withoutForm = (html: string) => cut(html, FORM_HTML, /<\/div>/);

/** Styled in place, since the note type can be somebody's own. Bold has a color in Zuke's, and the background is to show on light and dark cards. */
export function formHtml(form: WordForm): string {
  const said = (text: string, size: number, tag = "span") => `<${tag} lang="${form.language}" style="font-size:${size}px;font-weight:600">${text}</${tag}>`;
  const box = (inside: string) => `<div class="${MARK}" style="margin:12px 0;font-size:15px;line-height:1.35">${inside}</div>`;
  if (!form.breakdown) return box(`${said(escapeHtml(form.matched), 18, "b")} ${escapeHtml(form.steps.join(", "))}`);
  const { pieces, steps } = form.breakdown;
  const row = pieces.map((p, i) => `<span style="display:inline-block;vertical-align:top;margin:1px;padding:4px 9px 6px;border-radius:8px;background:rgba(128,128,128,.17)">${said(escapeHtml(p.text), 20, i ? "b" : "span")}<br><small>${escapeHtml(p.name) || "&nbsp;"}</small></span>`);
  const list = steps.map((s) => `<span style="display:block;margin-top:7px">${said(escapeHtml(s.same) + (s.changed && `<b>${escapeHtml(s.changed)}</b>`), 18)} ${escapeHtml(s.name)}${s.why && `<br><small style="opacity:.75">${escapeHtml([s.why, s.irregular].filter(Boolean).join(" "))}</small>`}</span>`);
  return box(`${row.join("")}<span style="display:table;margin:0 auto;text-align:left">${list.join("")}</span>`);
}

const FIRST_STEP = "dictionary form";
const FORM_MARKDOWN = new RegExp(`\\n\\n[^\\n]+\\n\\n- [^\\n]+ ${FIRST_STEP}(\\n- [^\\n]+)+`, "g");
export const withoutFormMarkdown = (text: string) => text.replace(FORM_MARKDOWN, "");

/** The same for cards in Markdown. `escape` keeps signs in the text from being taken for it. */
export function formMarkdown({ matched, breakdown, steps }: WordForm, escape: (text: string) => string): string {
  if (!breakdown) return `**${escape(matched)}** ${escape(steps.join(", "))}`;
  const row = breakdown.pieces.map((p, i) => (i ? `**${escape(p.text)}** ${escape(p.name)}` : escape([p.text, p.name].filter(Boolean).join(" "))));
  return `${row.join(" · ")}\n\n${breakdown.steps.map((s) => `- ${escape(s.same)}${s.changed && `**${escape(s.changed)}**`} ${escape([`${s.name}${s.why && "."}`, s.why, s.irregular].filter(Boolean).join(" "))}`).join("\n")}`;
}
