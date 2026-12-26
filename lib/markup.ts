import { type BookLine } from "./bookText";
import type { Effort } from "./effort";
import type { Ruby } from "./furigana";
import { entity } from "./subtitles";

/**
 * Takes the pages of an EPUB apart into lines. What comes out is text, readings,
 * and names of pictures. No part of the markup ever reaches a browser.
 */

/** Names that older books use for letters. Everything else is written as it is these days. */
const NAMED: Record<string, string> = {
  mdash: "\u2014", ndash: "–", hellip: "…", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„", laquo: "«", raquo: "»", middot: "·", bull: "•", copy: "©", reg: "®", trade: "™", deg: "°", iexcl: "¡", iquest: "¿",
  szlig: "ß", aelig: "æ", AElig: "Æ", oelig: "œ", OElig: "Œ", oslash: "ø", Oslash: "Ø", aring: "å", Aring: "Å", eth: "ð", thorn: "þ", ordf: "ª", ordm: "º", shy: "", ensp: " ", emsp: " ", thinsp: " ", zwnj: "\u200c", zwj: "\u200d",
};
const ACCENTS: Record<string, string> = { acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", tilde: "\u0303", cedil: "\u0327", caron: "\u030c" };
const letters = (text: string) => text.replace(/&(#?\w{1,30});/g, (whole, name: string) => {
  const known = entity(whole, name);
  if (known !== whole) return known;
  const [, letter, accent] = /^([A-Za-z])(acute|grave|circ|uml|tilde|cedil|caron)$/.exec(name) ?? [];
  return NAMED[name] ?? (letter ? (letter + ACCENTS[accent!]).normalize("NFC") : whole);
});

export type Tag = { name: string; closes: boolean; empty: boolean; attributes: Record<string, string> };
type Token = string | Tag;

const ATTRIBUTE = /([^\s=/"'<>]{1,60})\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;

/** Where a tag ends. A > inside quotes does not end it. */
function tagEnd(markup: string, from: number): number {
  const next = /[>"']/g;
  next.lastIndex = from;
  for (let found = next.exec(markup); found; found = next.exec(markup)) {
    if (found[0] === ">") return found.index;
    const closed = markup.indexOf(found[0], found.index + 1);
    // One quote too many is a mistake in the book, and not the start of the rest of it.
    if (closed >= 0) next.lastIndex = closed + 1;
  }
  return -1;
}

/** The tags and the text between them, in order, without a parser's idea of what belongs inside what. */
export function* tokens(markup: string, effort: Effort): Generator<Token> {
  let at = 0;
  while (at < markup.length) {
    effort.step();
    const open = markup.indexOf("<", at);
    effort.text((open < 0 ? markup.length : open) - at);
    if (open < 0) return yield letters(markup.slice(at));
    if (open > at) yield letters(markup.slice(at, open));
    const special = markup.startsWith("<!--", open) ? "-->" : markup.startsWith("<![CDATA[", open) ? "]]>" : null;
    if (special) {
      const end = markup.indexOf(special, open);
      if (end < 0) return;
      if (special === "]]>") yield markup.slice(open + 9, end);
      at = end + 3;
      continue;
    }
    const name = /^<(\/?)([A-Za-z][\w:.-]{0,60})/.exec(markup.slice(open, open + 64));
    if (!name && !/^<[!?]/.test(markup.slice(open, open + 2))) {
      yield "<";
      at = open + 1;
      continue;
    }
    const end = tagEnd(markup, open + 1);
    if (end < 0) return;
    if (name) {
      const inside = markup.slice(open + name[0].length, end);
      const written = [...inside.slice(0, 20_000).matchAll(ATTRIBUTE)];
      effort.step(written.length);
      const attributes = Object.fromEntries(written.map((m) => [m[1]!.toLowerCase(), letters(m[2] ?? m[3] ?? m[4] ?? "")]));
      // Some books name every tag with a prefix, such as opf:item.
      yield { name: name[2]!.toLowerCase().replace(/^.*:/, ""), closes: name[1] === "/", empty: inside.endsWith("/"), attributes };
    }
    at = end + 1;
  }
}

/** What the first tag of this name holds, as plain text. */
export function textIn(markup: string, name: string, effort: Effort): string | null {
  let inside = false, text = "";
  for (const token of tokens(markup, effort)) {
    if (typeof token === "string") { if (inside) text += token; }
    else if (token.name === name) { if (inside) break; inside = !token.closes && !token.empty; }
  }
  return text.replace(/\s+/g, " ").trim() || null;
}

const BLOCKS = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "ul", "ol", "dl", "dt", "dd", "blockquote", "section", "article", "aside", "header", "footer", "figure", "figcaption", "table", "tr", "pre", "body", "hr", "br"]);
const HIDDEN = new Set(["head", "script", "style", "template", "rp", "title", "desc", "metadata"]);
const HEADING = /^h[1-6]$/;

const CJK = "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3000-\\u303f\\uff00-\\uffef]";
/** Where a book breaks its own lines says nothing. Between Japanese letters there is no space either. */
const BETWEEN = new RegExp(`(?<=${CJK}) | (?=${CJK})`, "gu");
/** Postgres cannot store the first, and the rest are nothing to read. */
const UNSEEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u00ad\ufeff\u200b]/g;

/** No paragraph is this long. Whatever is gets cut, since a whole book in one takes a gigabyte to tidy up. */
const LONGEST_LINE = 100_000;

/** `pictures` hold the address as the book has it. `ids` say which line each named spot is on, for a table of contents that leads there. */
export type Marked = { lines: (Omit<BookLine, "picture"> & { src?: string })[]; ids: Map<string, number> };

/** The lines of one page of a book. */
export async function readMarkup(markup: string, effort: Effort): Promise<Marked> {
  const lines: Marked["lines"] = [], ids: Marked["ids"] = new Map();
  // In pieces, since asking a long text for its end after each of them would take ever longer.
  let written: string[] = [], length = 0, spaced = true;
  let rubies: Ruby[] = [], hidden: string | null = null, heading = false, gap = false, paragraph = 0;
  /** The ruby being read: where the word under it began, each part of it that has a tag of its own, and the reading so far. */
  let base: { from: number; parts: [from: number, to: number][] } | null = null, reading: string | null = null;

  const addPiece = (more: string) => {
    let clean = more.replace(UNSEEN, "").replace(/[ \t\r\n\u00a0]+/g, " ");
    if (spaced) clean = clean.trimStart();
    if (!clean) return;
    written.push(clean);
    length += clean.length;
    spaced = clean.endsWith(" ");
  };
  const push = (line: Marked["lines"][number]) => { effort.keep(); lines.push({ ...line, ...(gap && lines.length > 0 && { gap: true as const }) }); gap = false; };
  const endLine = () => {
    // Spaces go now that the letters on both sides are known, and the readings move along.
    const removed: number[] = [];
    const clean = written.join("").replace(BETWEEN, (_, at: number) => { removed.push(at); return ""; }).trimEnd();
    // Both are in order, so one pass is enough.
    let gone = 0;
    const moved = (at: number) => { while (removed[gone]! < at) gone++; return at - gone; };
    const over = rubies.flatMap(([from, length, kana]): Ruby[] => {
      const [a, b] = [moved(from), moved(from + length)];
      return b > a && b <= clean.length && kana !== clean.slice(a, b) ? [[a, b - a, kana]] : [];
    });
    if (clean) push({ text: clean, ...(over.length && { rubies: over }), ...(heading && { heading: true as const }) });
    written = [];
    length = 0;
    spaced = true;
    rubies = [];
    base = reading = null;
    return Boolean(clean);
  };
  const add = (more: string) => {
    for (let from = 0, to; from < more.length; from = to) {
      to = from + LONGEST_LINE;
      // Never through one of the characters that take two units.
      if (/[\uDC00-\uDFFF]/.test(more[to] ?? "")) to++;
      addPiece(more.slice(from, to));
      if (length >= LONGEST_LINE) endLine();
    }
  };
  const endReading = () => {
    if (!base || reading === null) return;
    const kana = reading.replace(UNSEEN, "").replace(/\s+/g, "");
    reading = null;
    // Either the parts of the word have tags of their own, and the readings follow in the same order, or this one belongs to all since the last.
    const [from, to] = base.parts.shift() ?? [base.from, length];
    base.from = length;
    if (!kana || to <= from) return;
    effort.keep();
    rubies.push([from, to - from, kana]);
  };

  for (const token of tokens(markup, effort)) {
    if (effort.isDue) await effort.rest();
    if (typeof token === "string") {
      if (hidden) continue;
      if (reading !== null) reading += token;
      else add(token);
      continue;
    }
    const { name, closes, empty, attributes } = token;
    if (hidden) { if (closes && name === hidden) hidden = null; continue; }
    if (HIDDEN.has(name)) { if (!closes && !empty) hidden = name; continue; }
    if (BLOCKS.has(name)) {
      const ended = endLine();
      if (name === "p" && !closes) paragraph = lines.length;
      // A blank line, however a book makes one.
      if (name === "hr" || (name === "br" && !ended) || (name === "p" && closes && lines.length === paragraph)) gap = true;
      if (HEADING.test(name)) heading = !closes;
    }
    if (!closes && attributes.id) { effort.keep(); ids.set(attributes.id, lines.length); }
    if (["ruby", "rb", "rt", "rtc"].includes(name)) endReading();
    if (name === "ruby") base = closes ? null : { from: length, parts: [] };
    else if (name === "rb" && base) {
      if (!closes) base.parts.push([length, length]);
      else if (base.parts.length) base.parts.at(-1)![1] = length;
    } else if (name === "rt" && base && !closes) reading = "";
    else if ((name === "img" || name === "image") && !closes) {
      const src = attributes.src ?? attributes.href ?? attributes["xlink:href"];
      // One inside a line is a letter that the fonts of its time did not have.
      if (src && !length && !/gaiji/i.test(attributes.class ?? "")) { endLine(); push({ text: "", src }); }
      else if (attributes.alt) add(attributes.alt);
    }
  }
  endLine();
  return { lines, ids };
}
