import { inPieces, lettersIn, type BookLine } from "./bookText";
import { Effort, TOO_LARGE } from "./effort";
import { InvalidInput } from "./entries";
import { tidyChapters, type Book, type Chapter } from "./epub";
import type { Ruby } from "./furigana";
import { languageOfScript, usesLatinScript } from "./languages";
import { decodeSubtitles } from "./subtitles";

/**
 * Plain text, and the notes Aozora Bunko writes into it: 漢字《かんじ》 for how
 * something is read, ｜ for where the word under it begins, and ［＃…］ for
 * everything about the printed page.
 */

/** What stands before 《 without a ｜ is read as far back as it stays in one script. */
const UNDER = /(?:[\p{Script=Han}々〆〇ヶヵ仝〻〓]+|[\p{Script=Katakana}ーヽヾ]+|[\p{Script=Hiragana}ゝゞ]+|[\p{Script=Latin}\d'’.-]+)$/u;
const UNSEEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u00ad\ufeff\u200b]/g;

/** One line of such a text, with its readings and without its notes. */
export function readRuby(raw: string): { text: string; rubies: Ruby[] } {
  const rubies: Ruby[] = [];
  let text = "", from: number | null = null;
  // A letter no font had, described in a note: small ones are named, some have a Unicode number, and the rest get the mark printers use for it.
  const plain = raw
    .replace(/※［＃([^］]{0,300})］/g, (_, note: string) => {
      const [, small] = /小書き(?:平|片)仮名(.)/.exec(note) ?? [], [, code] = /U\+([0-9A-F]{4,5})\b/i.exec(note) ?? [];
      return small ?? (code && !/^D[89A-F]/i.test(code) ? String.fromCodePoint(Number.parseInt(code, 16)) : "〓");
    })
    .replace(/［＃[^］]{0,300}］/g, "")
    // Dots beside every letter, in the way of web novels.
    .replace(/《《([^《》]{1,100})》》/g, "$1");
  for (const [whole, kana] of plain.matchAll(/《([^《》]{0,60})》|｜|[^《｜]+|《/g)) {
    if (whole === "｜") { from = text.length; continue; }
    if (kana === undefined) { text += whole; continue; }
    // Not into the word before, when that has a reading of its own: 大分《だいぶ》放蕩《ほうとう》.
    const [last, long] = rubies.at(-1) ?? [0, 0];
    const start = from ?? text.length - (UNDER.exec(text.slice(Math.max(last + long, text.length - 40)))?.[0].length ?? 0);
    from = null;
    if (start < text.length && kana) rubies.push([start, text.length - start, kana]);
    // Brackets like these that stand after nothing are part of the text.
    else if (kana) text += whole;
  }
  const indent = text.length - text.trimStart().length;
  text = text.trim();
  return { text, rubies: rubies.flatMap(([at, length, kana]): Ruby[] => (at >= indent && at - indent + length <= text.length ? [[at - indent, length, kana]] : [])) };
}

const NOTED_HEADING = /［＃(?:ここから)?(?:「[^」]{0,200}(?:」[^」］]{0,200}){0,5}」は)?(?:同行|窓)?[大中小]見出し］/;
/** Files without such notes still tend to give a chapter a line of its own. */
const LOOKS_LIKE_HEADING = /^[\s　]*(?:第[0-9０-９一二三四五六七八九十百]{1,6}[章話回部巻節編幕](?:[\s　:：].{0,40})?|[一二三四五六七八九十]{1,4}|(?:chapter|cap[ií]tulo|chapitre|kapitel|capitolo|hoofdstuk|rozdział|глава)\s+[\dIVXLC]{1,7}\b.{0,60}|(?:prologue|epilogue|プロローグ|エピローグ|序章|終章))[\s　]*$/iu;
const RULE = /^-{20,}\s*$/;

/** A story without chapters is still read in parts, since a page of all of it would be slow to open. */
const PART = 20_000;

/** No paragraph is this long, so whatever is gets cut before anything looks for notes and readings in it. */
const LONGEST_ROW = 40_000, PIECE_OF_ROW = /[^]{1,40000}(?<=[。！？」\s])|[^]{1,40000}/g;

const MOST_ROWS = 1_000_000;
/** Counted before they are taken apart, since that many at once would fill the memory. */
function hasTooMany(text: string): boolean {
  let rows = 0;
  for (let at = text.indexOf("\n"); at >= 0 && rows <= MOST_ROWS; at = text.indexOf("\n", at + 1)) rows++;
  return rows > MOST_ROWS;
}

/** Lines of a file that was wrapped to fit a screen, put back together. */
function unwrapped(rows: string[]): string[] {
  if (rows.some((r) => r.length > 100)) return rows;
  return rows.join("\n").split(/\n\s*\n/).flatMap((p) => [p.replace(/\s*\n\s*/g, " "), ""]);
}

export async function readPlain(bytes: Buffer, name: string): Promise<Book> {
  const effort = new Effort();
  const whole = decodeSubtitles(bytes, "ja").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(UNSEEN, "");
  effort.text(whole.length);
  if (hasTooMany(whole)) throw new InvalidInput(TOO_LARGE);
  let rows = whole.split("\n").flatMap((r) => (r.length > LONGEST_ROW ? (r.match(PIECE_OF_ROW) ?? []) : [r]));
  let title = name, author: string | null = null;
  const rules = rows.slice(0, 60).flatMap((r, i) => (RULE.test(r) ? [i] : []));
  const source = rows.findLastIndex((r) => /^底本[:：]/.test(r));
  // The title and author stand first, then an explanation of the notes between two rules, and at the end where the text is from.
  if (rules.length || source > 0) {
    const first = rows.findIndex((r) => r.trim()), blank = rows.findIndex((r, i) => i > first && !r.trim());
    const names = rows.slice(first, blank < 0 ? first + 1 : blank).map((r) => readRuby(r).text);
    const titled = names.length > 1 && names.length < 7;
    if (titled) { title = names[0]!; author = names.at(-1)!; }
    rows = rows.slice(rules[1] !== undefined ? rules[1] + 1 : titled ? blank : 0, source > 0 ? source : undefined);
  }
  const language = languageOfScript(whole.slice(0, 200_000));
  const noted = rows.some((r) => NOTED_HEADING.test(r));
  if (!language || usesLatinScript(language)) rows = unwrapped(rows);

  const chapters: Chapter[] = [];
  let gap = false;
  for (const row of rows) {
    if (effort.isDue) await effort.rest();
    const { text, rubies } = readRuby(row);
    effort.step();
    effort.keep(1 + rubies.length);
    // A note alone, such as one for the end of a page, is no blank line.
    if (!text) { gap ||= !row.trim(); continue; }
    const heading = noted ? NOTED_HEADING.test(row) : LOOKS_LIKE_HEADING.test(text);
    // Headings in a row belong together, such as a part and its first chapter.
    const last = chapters.at(-1);
    if (!last || (heading && !last.lines.every((l) => l.heading))) chapters.push({ title: heading ? text.slice(0, 200) : null, lines: [] });
    const line: BookLine = { text, ...(rubies.length && { rubies }), ...(heading && { heading: true as const }), ...(gap && chapters.at(-1)!.lines.length > 0 && { gap: true as const }) };
    chapters.at(-1)!.lines.push(...inPieces(line));
    gap = false;
  }
  if (!chapters.some((c) => c.lines.some((l) => lettersIn(l.text)))) throw new InvalidInput("There is no text in that file.");
  return { title: title.slice(0, 300), series: null, author, language, chapters: tidyChapters(inParts(chapters)), cover: null };
}

function inParts(chapters: Chapter[]): Chapter[] {
  if (chapters.length > 1) return chapters;
  const parts: Chapter[] = [{ title: null, lines: [] }];
  let length = 0;
  for (const line of chapters[0]!.lines) {
    if (length > PART && !line.on) { parts.push({ title: null, lines: [] }); length = 0; }
    parts.at(-1)!.lines.push(line);
    length += line.text.length;
  }
  if (parts.length > 1) return parts.map((p, i) => ({ ...p, title: `Part\u00a0${i + 1}` }));
  return [{ title: chapters[0]!.title, lines: parts[0]!.lines }];
}
