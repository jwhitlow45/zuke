"use client";

import type { CardPitch } from "@/lib/cardPitch";
import { isJapanese, toHiragana } from "@/lib/japanese";
import { heights } from "@/lib/pitch";
import { linesOf, type Line } from "./cardText";

/** Draws the pitch accent of a word onto the answer of its card, wherever the deck has put the word. */

/** Anything up to what stands between a word and its reading, or between two forms of a word. */
const WORD = /[^\s/／|｜・·、,，;；:：()（）[\]【】「」〔〕<>＜＞~〜～=＝→\-\u2013\u2014]+/gu;
/** With more words than this, or an end like this, it is a sentence. An accent belongs to the word alone. */
const WORDS_MOST = 4, SENTENCE = /[。．？！?!]|…$/u;

const part = (name: string, text = "") => { const el = document.createElement("span"); el.className = name; el.append(text); return el; };

/** The kana with a line over what is said high, and a hook where the voice falls. */
function drawn(kana: string, fall: number): DocumentFragment {
  const { low, high, after } = heights(kana, fall), made = document.createDocumentFragment(), line = part("zuke-high", high);
  if (fall) line.dataset.falls = "";
  made.append(low, line, after);
  return made;
}

/** The words of a line that has only some, and where they are in it. */
function wordsIn({ text }: Line): { text: string; at: number }[] {
  if (SENTENCE.test(text)) return [];
  const words = [...text.matchAll(WORD)].map((m) => ({ text: m[0], at: m.index }));
  return words.filter((w) => isJapanese(w.text)).length > WORDS_MOST ? [] : words;
}

const isShown = (line: Line) => { const el = line.pieces[0]!.node.parentElement!; return el.getClientRects().length > 0 && !el.closest("details:not([open])"); };

/** Puts the kana in place of the letters from `at` on. They can be in several pieces, when a part of them has a color of its own. */
function drawOver(line: Line, at: number, { kana, fall }: CardPitch): void {
  const { low, high } = heights(kana, fall), start = at + low.length, end = start + high.length;
  const inside = line.pieces.filter(({ node, from }) => from < end && from + node.data.length > start);
  inside.forEach(({ node, from }, i) => {
    const [cut, stop] = [Math.max(0, start - from), Math.min(node.data.length, end - from)], over = part("zuke-high", node.data.slice(cut, stop));
    if (fall && i === inside.length - 1) over.dataset.falls = "";
    node.replaceWith(...[node.data.slice(0, cut), over, node.data.slice(stop)].filter(Boolean));
  });
}

/** The end of a line in the block it is in, with the line break that ends it. */
function endOf({ block, pieces }: Line): ChildNode {
  let at: ChildNode = pieces.at(-1)!.node;
  while (at.parentElement && at.parentElement !== block) at = at.parentElement;
  const next = at.nextSibling?.nodeType === Node.TEXT_NODE && !at.nextSibling.nodeValue!.trim() ? at.nextSibling.nextSibling : at.nextSibling;
  return next?.nodeName === "BR" ? next : at;
}

/**
 * On the reading, where the card shows it. Otherwise the reading goes on a line
 * of its own under the word: small, since the kana over kanji leave no room for
 * a line, and are often cut off before the end of the word. `stays` says that
 * the answer begins with all of the question, where nothing may move then.
 */
export function drawPitch(body: HTMLElement, pitch: CardPitch, stays: boolean): void {
  const lines = linesOf(body).filter(isShown), kana = toHiragana(pitch.kana);
  for (const line of lines) {
    const word = wordsIn(line).find((w) => toHiragana(w.text) === kana);
    if (word) return drawOver(line, word.at, pitch);
  }
  const answer = body.querySelector("hr#answer"), line = lines.find((l) => wordsIn(l).some((w) => w.text === pitch.word)), row = document.createElement("div");
  row.className = "zuke-pitch";
  // A card can ask for a sentence and not show the word by itself.
  if (!line && pitch.word !== pitch.kana) row.append(part("zuke-of", pitch.word));
  row.append(drawn(pitch.kana, pitch.fall));
  const isAsked = stays && line && answer && answer.compareDocumentPosition(line.block) & Node.DOCUMENT_POSITION_PRECEDING;
  if (line && !isAsked) endOf(line).after(row);
  else if (answer) answer.after(row);
  else body.append(row);
}
