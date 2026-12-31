"use client";

import { splitWords } from "@/lib/known";

/** Finds the words on a card, so that they can be tapped as in a transcript. */

/** Text that is not part of a sentence, or does something of its own when tapped. */
const NOT_READ = "rt, rp, a, summary, button, audio, video, svg";
const INLINE = /^(inline|ruby|contents|none)/;

type Piece = { node: Text; from: number };
export type Line = { text: string; block: Element; pieces: Piece[] };

/** Anything up to what stands between a word and its reading, or between two forms of a word. */
const WORD = /[^\s/／|｜・·、,，;；:：()（）[\]【】［］「」『』〔〕<>＜＞~〜～=＝→\-\u2013\u2014]+/gu;
/** With more words than this, or an end like this, a line is a sentence. */
export const WORDS_MOST = 4, SENTENCE = /[。．？！?!]|…$/u;
export type Word = { text: string; at: number };
export const wordsOf = (text: string): Word[] => [...text.matchAll(WORD)].map((m) => ({ text: m[0], at: m.index }));

/** The lines of text on a card. One ends where a block, a line break, or the rule over the answer does, whatever tags are in it. */
export function linesOf(body: HTMLElement): Line[] {
  const lines: Line[] = [];
  let open: Line | null = null;
  const blockOf = (node: Node): Element => {
    let el = node.parentElement!;
    while (el !== body && INLINE.test(getComputedStyle(el).display)) el = el.parentElement!;
    return el;
  };
  const walk = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (node instanceof Element) { if (node.localName === "br" || node.localName === "hr") open = null; continue; }
    const text = node as Text, block = blockOf(text);
    if (text.parentElement!.closest(NOT_READ)) continue;
    if (!open || open.block !== block) lines.push(open = { text: "", block, pieces: [] });
    open.pieces.push({ node: text, from: open.text.length });
    // One space for each, so that places in the line stay what they are.
    open.text += text.data.replace(/\s/g, " ");
  }
  return lines.filter((l) => l.text.trim());
}

/** Puts a part of a line into elements of its own, one for each piece of text it is in. That part is done then, and the rest of the line can still be cut. */
export function wrap(line: Line, start: number, end: number, make: (text: string) => HTMLElement): HTMLElement[] {
  const made: HTMLElement[] = [];
  line.pieces = line.pieces.flatMap((piece) => {
    const { node, from } = piece, cut = Math.max(start - from, 0), stop = Math.min(end - from, node.data.length);
    if (cut >= stop) return [piece];
    const before = document.createTextNode(node.data.slice(0, cut)), after = document.createTextNode(node.data.slice(stop)), el = make(node.data.slice(cut, stop));
    node.replaceWith(before, el, after);
    made.push(el);
    return [{ node: before, from }, { node: after, from: from + stop }].filter((p) => p.node.data);
  });
  return made;
}

/** Wraps every word and gives back the lines they are in. */
export function markWords(body: HTMLElement, language: string, segmenter: Intl.Segmenter | null): { text: string }[] {
  const spoken = linesOf(body);
  spoken.forEach((line, number) => {
    const words = splitWords(line.text, language, segmenter).filter((p) => p.isWord);
    for (const { node, from } of line.pieces) {
      const inside = words.filter((w) => w.index < from + node.data.length && w.index + w.text.length > from);
      if (!inside.length) continue;
      const made = document.createDocumentFragment();
      let done = 0;
      for (const w of inside) {
        const [start, end] = [Math.max(0, w.index - from), Math.min(node.data.length, w.index + w.text.length - from)];
        if (start > done) made.append(node.data.slice(done, start));
        const el = document.createElement("zuke-word");
        el.dataset.line = String(number);
        el.dataset.index = String(w.index);
        el.dataset.from = String(from + start);
        el.textContent = node.data.slice(start, end);
        made.append(el);
        done = end;
      }
      if (done < node.data.length) made.append(node.data.slice(done));
      node.replaceWith(made);
    }
  });
  return spoken.map(({ text }) => ({ text }));
}

/** Marks a part of a line, and nothing else. One end can be in the middle of what was taken for a word, which is then cut in two. */
export function showMatch(body: HTMLElement, line: number | null, range: [number, number] | null, looking: boolean): void {
  for (const el of body.querySelectorAll("zuke-word[data-active]")) for (const name of ["active", "looking", "goes-on", "went-on"]) el.removeAttribute(`data-${name}`);
  if (line === null || !range) return;
  let before: HTMLElement | null = null;
  for (const word of body.querySelectorAll<HTMLElement>(`zuke-word[data-line="${line}"]`)) {
    let el = word;
    const at = Number(el.dataset.from), text = el.textContent ?? "";
    const [from, to] = [Math.max(0, range[0] - at), Math.min(text.length, range[1] - at)];
    if (from >= to) continue;
    const part = (start: number, end?: number) => { const cut = el.cloneNode() as HTMLElement; cut.textContent = text.slice(start, end); cut.dataset.from = String(at + start); return cut; };
    if (to < text.length) el.after(part(to));
    if (from > 0) { const rest = part(from, to); el.textContent = text.slice(0, from); el.after(rest); el = rest; } else if (to < text.length) el.textContent = text.slice(0, to);
    el.dataset.active = "";
    if (looking) el.dataset.looking = "";
    // A word is in several pieces where the card has tags inside it, and looks like one all the same.
    if (before) { before.dataset.goesOn = ""; el.dataset.wentOn = ""; }
    before = el;
  }
}
