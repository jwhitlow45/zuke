"use client";

import { eachLetter, HAS_MARKS, lettersOf } from "@/lib/accents";
import type { CardAccent } from "@/lib/cardAccent";
import { isJapanese, toHiragana } from "@/lib/japanese";
import { heights } from "@/lib/pitch";
import { isLearnersMark, lookupKey } from "@/lib/spelling";
import { syllables, TONE_LINES, type Tone } from "@/lib/tones";
import { linesOf, wrap, type Line } from "./cardText";

/** Draws how a word is said onto the answer of its card, wherever the deck has put the word. */

/** Anything up to what stands between a word and its reading, or between two forms of a word. */
const WORD = /[^\s/／|｜・·、,，;；:：()（）[\]【】「」〔〕<>＜＞~〜～=＝→\-\u2013\u2014]+/gu;
/** With more words than this, or an end like this, it is a sentence. An accent belongs to the word alone. */
const WORDS_MOST = 4, SENTENCE = /[。．？！?!]|…$/u;

const part = (name: string, ...inside: (string | Node)[]) => { const el = document.createElement("span"); el.className = name; el.append(...inside); return el; };

const isShown = (line: Line) => { const el = line.pieces[0]!.node.parentElement!; return el.getClientRects().length > 0 && !el.closest("details:not([open])"); };

/** The end of a line in the block it is in, with the line break that ends it. */
function endOf({ block, pieces }: Line): ChildNode {
  let at: ChildNode = pieces.at(-1)!.node;
  while (at.parentElement && at.parentElement !== block) at = at.parentElement;
  const next = at.nextSibling?.nodeType === Node.TEXT_NODE && !at.nextSibling.nodeValue!.trim() ? at.nextSibling.nextSibling : at.nextSibling;
  return next?.nodeName === "BR" ? next : at;
}

/**
 * A line of its own under the word, for a card that has nothing to draw on.
 * `stays` says that the answer begins with all of the question, where nothing
 * may move then. `of` is the word, for a card that does not show it by itself.
 */
function addRow(body: HTMLElement, under: Line | undefined, of: string | null, stays: boolean, inside: (string | Node)[]): void {
  const answer = body.querySelector("hr#answer"), row = document.createElement("div");
  row.className = "zuke-said";
  if (!under && of) row.append(part("zuke-of", of));
  row.append(...inside);
  const isAsked = stays && under && answer && answer.compareDocumentPosition(under.block) & Node.DOCUMENT_POSITION_PRECEDING;
  if (under && !isAsked) endOf(under).after(row);
  else if (answer) answer.after(row);
  else body.append(row);
}

// ------------------------------------------------------------------ Japanese

/** The kana with a line over what is said high, and a hook where the voice falls. */
function drawn(kana: string, fall: number): (string | Node)[] {
  const { low, high, after } = heights(kana, fall), line = part("zuke-high", high);
  if (fall) line.dataset.falls = "";
  return [low, line, after];
}

/** The words of a line that has only some, and where they are in it. */
function wordsIn({ text }: Line): { text: string; at: number }[] {
  if (SENTENCE.test(text)) return [];
  const words = [...text.matchAll(WORD)].map((m) => ({ text: m[0], at: m.index }));
  return words.filter((w) => isJapanese(w.text)).length > WORDS_MOST ? [] : words;
}

/**
 * On the reading, where the card shows it. Otherwise the reading goes on a line
 * of its own: small, since the kana over kanji leave no room for a line, and are
 * often cut off before the end of the word.
 */
function drawPitch(body: HTMLElement, { word, kana, fall }: Extract<CardAccent, { kana: string }>, stays: boolean): void {
  const lines = linesOf(body).filter(isShown), said = toHiragana(kana);
  for (const line of lines) {
    const at = wordsIn(line).find((w) => toHiragana(w.text) === said)?.at;
    if (at === undefined) continue;
    const { low, high } = heights(kana, fall), start = at + low.length;
    // They can be in several pieces, when a part of them has a color of its own.
    const over = wrap(line, start, start + high.length, (text) => part("zuke-high", text));
    if (fall && over.length) over.at(-1)!.dataset.falls = "";
    return;
  }
  addRow(body, lines.find((l) => wordsIn(l).some((w) => w.text === word)), word === kana ? null : word, stays, drawn(kana, fall));
}

// ------------------------------------------------------------ all the others

/** What can stand inside a word or a phrase, on the card or in the dictionary. */
const BETWEEN = /^[\s'’ʼ\-\u2010-\u2013]$/u;
type Place = { text: string; at: number };
const lettersAt = (text: string): Place[] => [...text.matchAll(/\P{M}\p{M}*/gu)].map((m) => ({ text: m[0], at: m.index }));
const isLetter = (letter: Place | undefined) => letter !== undefined && /^[^\P{L}\p{Script=Han}]/u.test(letter.text);
const isAlone = ({ text }: Line, phrase: string) => !SENTENCE.test(text) && [...text.matchAll(WORD)].length <= WORDS_MOST + phrase.split(/[\s-]+/).length;

/** Where these letters stand together on a line, and are not a part of a longer word. */
function find(line: Line, count: number, isSame: (letter: string, i: number) => boolean): Place[] | null {
  const have = lettersAt(line.text);
  for (let start = 0; start < have.length; start++) {
    if (isLetter(have[start - 1])) continue;
    const found: Place[] = [];
    let i = start;
    while (found.length < count) {
      while (found.length && have[i] && BETWEEN.test(have[i]!.text)) i++;
      if (!have[i] || !isSame(have[i]!.text, found.length)) break;
      found.push(have[i++]!);
    }
    if (count && found.length === count && !isLetter(have[i])) return found;
  }
  return null;
}

const isUpper = (letter: string) => letter !== letter.toLowerCase();

/** On the word itself, letter by letter. A mark takes no room, and neither does a line under a letter. */
function drawSaid(body: HTMLElement, { word, said }: Extract<CardAccent, { said: string }>, language: string, stays: boolean): void {
  const lines = linesOf(body).filter(isShown), letters = eachLetter(said, language).filter((l) => !BETWEEN.test(l.text)), marks = HAS_MARKS.has(language);
  const bare = marks ? letters.map((l) => lookupKey(l.text, language)) : letters.map((l) => l.text);
  // A capital at the start is only how a deck writes it. Anywhere else it is another word, as Weg and weg are.
  const isSame = (letter: string, i: number) => (marks ? lookupKey(letter, language) === bare[i] : letter.normalize("NFC") === bare[i] || (i === 0 && letter.normalize("NFC").toLowerCase() === bare[i]));
  const found = lines.flatMap((line) => { const places = isAlone(line, word) && find(line, bare.length, isSame); return places ? [{ line, places }] : []; });
  // Many decks print the marks themselves.
  if (marks && found.some((f) => f.places.some((p) => isLearnersMark(p.text, language)))) return;
  if (!found[0]) return addRow(body, undefined, null, stays, lettersOf(said, language).map(({ text, mark, under }) => (mark || under ? part(mark ? "zuke-mark" : "zuke-under", text) : text)));
  const { line, places } = found[0];
  letters.forEach((letter, i) => {
    const { text, at } = places[i]!;
    if (letter.mark) wrap(line, at, at + text.length, () => part("zuke-mark", isUpper(text) ? letter.text.toLocaleUpperCase(language) : letter.text));
    // One line under both letters of a vowel that has two.
    if (!letter.under || letters[i - 1]?.under) return;
    let last = i;
    while (letters[last + 1]?.under) last++;
    wrap(line, at, places[last]!.at + places[last]!.text.length, (inside) => part("zuke-under", inside));
  });
}

const SVG = "http://www.w3.org/2000/svg";
function contour(text: string, { line }: Tone): HTMLElement {
  const svg = document.createElementNS(SVG, "svg"), path = document.createElementNS(SVG, "path");
  for (const [name, value] of Object.entries({ viewBox: "0 0 10 10", preserveAspectRatio: "none", "aria-hidden": "true" })) svg.setAttribute(name, value);
  path.setAttribute("d", TONE_LINES[line]);
  path.setAttribute("vector-effect", "non-scaling-stroke");
  svg.append(path);
  return part("zuke-tone", text, svg);
}

/** Over the syllables of the reading, or of the word where its letters are the reading. */
function drawTones(body: HTMLElement, { word, reading }: Extract<CardAccent, { reading: string }>, language: string, stays: boolean): void {
  const parts = syllables(word, reading, language);
  if (!parts) return;
  const lines = linesOf(body).filter(isShown), spoken = parts.flatMap(({ text, tone }) => (tone ? [{ tone, letters: lettersAt(text.normalize("NFC").toLowerCase()).map((l) => l.text) }] : []));
  const letters = spoken.flatMap((s) => s.letters), bare = (letter: string) => letter.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  for (const line of lines) {
    const places = isAlone(line, reading) ? find(line, letters.length, (letter, i) => letter.normalize("NFC").toLowerCase() === letters[i]) : null;
    if (!places) continue;
    let at = 0;
    const ranges = spoken.map(({ tone, letters: { length } }) => { const first = places[at]!, last = places[(at += length) - 1]!; return { tone, start: first.at, end: last.at + last.text.length }; });
    // A syllable in several pieces has no place for one line.
    if (!ranges.every(({ start, end }) => line.pieces.some(({ node, from }) => from <= start && from + node.data.length >= end))) break;
    for (const { tone, start, end } of ranges) wrap(line, start, end, (text) => contour(text, tone));
    return;
  }
  // The card says it with other tones than the dictionary, so it is left at that.
  if (language !== "vi" && lines.some((l) => isAlone(l, reading) && find(l, letters.length, (letter, i) => bare(letter) === bare(letters[i]!))?.some((p) => bare(p.text) !== p.text.toLowerCase()))) return;
  const written = lettersAt(word).filter((l) => !BETWEEN.test(l.text));
  addRow(body, lines.find((l) => isAlone(l, word) && find(l, written.length, (letter, i) => letter === written[i]!.text)), language === "vi" ? null : word, stays, parts.map(({ text, tone }) => (tone ? contour(text, tone) : text)));
}

export function drawAccent(body: HTMLElement, accent: CardAccent, language: string, stays: boolean): void {
  if ("kana" in accent) drawPitch(body, accent, stays);
  else if ("said" in accent) drawSaid(body, accent, language, stays);
  else drawTones(body, accent, language, stays);
}
