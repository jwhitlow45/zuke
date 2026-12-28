"use client";

import { KANJI, readsAs, spread, type Ruby } from "@/lib/ruby";
import { linesOf, wrap, type Line } from "./cardText";

/** Kana that say how the kanji on a card are read: adding them where a deck has none, and covering those it has until they are wanted. */

const WORD = /[^\s/／|｜・·、,，;；:：()（）[\]【】［］「」『』〔〕<>＜＞~〜～=＝→\-\u2013\u2014]+/gu;
const KANA = /^[ぁ-ゖァ-ヺー゛゜]+$/;
/** With more words than this, or an end like this, it is a sentence, whose words are not put beside their readings. */
const WORDS_MOST = 4, SENTENCE = /[。．？！?!]|…$/u;
const OPENS = /^\s*[(（[【［〔「『<＜]\s*$/;

type Word = { text: string; at: number };
const wordsOf = (text: string): Word[] => [...text.matchAll(WORD)].map((m) => ({ text: m[0], at: m.index }));
const lettersIn = (text: string) => wordsOf(text).map((w) => w.text).join("");
const isList = (text: string, words: Word[]) => words.length <= WORDS_MOST && !SENTENCE.test(text);

/** Whether the end of a text is read like this. Before the word itself can stand anything, since nothing parts words in Japanese. */
const endsAs = (text: string, kana: string) => [...text.matchAll(/[\p{Script=Han}々〆ヶ]+/gu)].some((m) => readsAs(text.slice(m.index), kana));

/** Where kana on these lines say how kanji on one of them are read. */
function readingsOn(lines: Line[]): { line: Line; start: number; end: number }[] {
  const all = lines.map((line) => ({ line, words: wordsOf(line.text) }));
  const spelled = all.flatMap(({ line, words }) => (isList(line.text, words) ? words.map((w) => w.text) : [])).filter((w) => KANJI.test(w));
  const whole = lines.map((l) => lettersIn(l.text)).filter((l) => KANJI.test(l));
  return all.flatMap(({ line, words }) => {
    const part = ({ text, at }: Word) => ({ line, start: at, end: at + text.length });
    if (words.length && words.every((w) => KANA.test(w.text))) {
      const last = words.at(-1)!, kana = lettersIn(line.text);
      if (whole.some((w) => readsAs(w, kana))) return [{ line, start: words[0]!.at, end: last.at + last.text.length }];
      return words.filter((w) => spelled.some((s) => readsAs(s, w.text))).map(part);
    }
    return words.filter((w, i) => {
      const before = words[i - 1];
      if (!before || !KANA.test(w.text) || !KANJI.test(before.text)) return false;
      if (OPENS.test(line.text.slice(before.at + before.text.length, w.at))) return endsAs(before.text, w.text);
      return w.text.length > 1 && isList(line.text, words) && readsAs(before.text, w.text);
    }).map(part);
  });
}

export const cover = (...inside: (string | Node)[]) => { const el = document.createElement("span"); el.dataset.covered = ""; el.append(...inside); return el; };

/** Marks all kana that give a reading away. The styles of the card cover them. */
export function coverKana(body: HTMLElement): void {
  for (const rt of body.querySelectorAll<HTMLElement>("rt")) if (KANJI.test(rt.closest("ruby")?.textContent ?? "")) rt.dataset.covered = "";
  for (const { line, start, end } of readingsOn(linesOf(body))) wrap(line, start, end, (text) => cover(text));
}

// ------------------------------------------------------------------- adding

/** Lines are known by what is on them without the spaces, which decks put in where Anki needs them. */
const keyOf = (text: string) => text.replace(/\s+/g, "");
export type LineReadings = Map<string, Ruby[]>;

const BLOCK = /^(address|article|blockquote|br|dd|div|dl|dt|h[1-6]|hr|li|ol|p|pre|section|table|td|th|tr|ul)$/;

/** What a card says itself about how its lines are read, and which of them have kanji it says nothing about. For a card that is not on the screen yet. */
export function readingsIn(sides: ParentNode[]): { known: LineReadings; open: string[] } {
  const known: LineReadings = new Map(), lines = new Set<string>();
  for (const side of sides) {
    let text = "", rubies: Ruby[] = [];
    const end = () => { if (text) { lines.add(text); if (rubies.length) known.set(text, rubies); } text = ""; rubies = []; };
    const walk = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) { text += keyOf(node.nodeValue ?? ""); return; }
      if (!(node instanceof Element) || /^(rp|style|script|zuke-sound)$/.test(node.localName)) return;
      if (node.localName === "ruby") {
        const from = text.length, said = [...node.querySelectorAll("rt")].map((rt) => rt.textContent ?? "").join("");
        for (const child of node.childNodes) if (child.nodeName !== "RT") walk(child);
        if (KANJI.test(text.slice(from))) rubies.push([from, text.length - from, keyOf(said)]);
        return;
      }
      if (BLOCK.test(node.localName)) end();
      for (const child of node.childNodes) walk(child);
      if (BLOCK.test(node.localName)) end();
    };
    for (const child of side.childNodes) walk(child);
    end();
  }
  // A word and its reading, each on a line of its own.
  const kana = [...lines].filter((l) => KANA.test(l));
  for (const line of lines) {
    if (known.has(line) || !KANJI.test(line) || wordsOf(line).length > 1) continue;
    const [said, other] = kana.filter((k) => readsAs(line, k));
    if (said && !other) known.set(line, spread(line, said));
  }
  return { known, open: [...lines].filter((l) => KANJI.test(l) && !known.has(l)) };
}

/** Puts kana over the kanji of every line that has none, on it or beside it. */
export function addKana(body: HTMLElement, readings: LineReadings): void {
  const lines = linesOf(body), rule = body.querySelector("hr#answer");
  // The question at the top of an answer is as it was before, or it would jump. Readings under it do not count there.
  const isAsked = (line: Line) => rule !== null && Boolean(rule.compareDocumentPosition(line.pieces[0]!.node) & Node.DOCUMENT_POSITION_PRECEDING);
  const kanaOn = (some: Line[]) => readingsOn(some).flatMap(({ line, start, end }) => wordsOf(line.text.slice(start, end)));
  const asked = kanaOn(lines.filter(isAsked)), all = kanaOn(lines);
  for (const line of lines) {
    if (line.pieces.some((p) => p.node.parentElement!.closest("ruby"))) continue;
    const spelled = wordsOf(line.text).filter((w) => KANJI.test(w.text)), kana = isAsked(line) ? asked : all;
    if (!spelled.length || spelled.every((w) => kana.some((k) => readsAs(w.text, k.text)))) continue;
    const places = [...line.text.matchAll(/\S/g)].map((m) => m.index);
    for (const [at, length, said] of readings.get(keyOf(line.text)) ?? []) {
      const start = places[at], end = places[at + length - 1]! + 1;
      if (start === undefined || end - start !== length || !line.pieces.some(({ node, from }) => from <= start && from + node.data.length >= end)) continue;
      wrap(line, start, end, (text) => { const ruby = document.createElement("ruby"), rt = document.createElement("rt"); rt.textContent = said; ruby.append(text, rt); return ruby; });
    }
  }
}
