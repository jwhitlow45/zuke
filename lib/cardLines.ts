import { HAN } from "./cardText";
import { cut, withoutTags, withoutUnread } from "./cut";

/** What a flashcard says in a few lines of plain text, whatever its deck has made of it. */

const BLOCK = /^\/?(address|article|blockquote|br|center|dd|details|div|dl|dt|figure|h[1-6]|hr|li|ol|p|pre|section|summary|table|tr|ul)\b/i;
const NAMED: Record<string, string> = { nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
const decoded = (text: string) => text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, number?: string, hex?: string, name?: string) => {
  const code = number ? Number(number) : hex ? parseInt(hex, 16) : null;
  return code === null ? (NAMED[name!.toLowerCase()] ?? all) : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
});

/** Where a card is from says nothing about what is on it. */
const ADDRESS = /^https?:\/\/\S+$/i;
const written = (html: string) => cut(html.replace(/\s+/g, " "), /</, />/, (tag) => (BLOCK.test(tag) ? "\n" : "")).split("\n").map((line) => decoded(line).replace(/[\s\u200b]+/g, " ").trim()).map((line) => (ADDRESS.test(line) ? "" : line));

/** The kana over kanji in place of what they are over. */
const asRead = (html: string) => cut(html, /<ruby\b[^<>]*>/, /<\/ruby>/, (inside) => {
  let kana = "";
  const base = cut(inside, /<rt\b[^<>]*>/, /<\/rt>/, (over) => { kana += withoutTags(over); return ""; });
  return kana || base;
});

/** One word in kana, or the ways to read it. */
const KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー〜～、・,\s/／]+$/u;

export type CardLines = {
  /** The first line of its question. Null for one that is only a picture or a sound. */
  title: string | null;
  /** How that is read, where the answer says so. */
  reading: string | null;
  /** The first line that only the answer has, and what else is on the card. */
  answer: string | null; rest: string;
};

export function cardLines(front: string, back: string): CardLines {
  const [title = null, ...asked] = written(withoutUnread(front)).filter(Boolean);
  const plain = written(withoutUnread(back)), said = written(withoutUnread(asRead(back)));
  // Both have the same line breaks.
  const over = plain.findIndex((line, i) => line === title && said[i] !== line);
  const added = plain.filter((line, i) => line && line !== title && !asked.includes(line) && plain.indexOf(line) === i);
  const kana = over < 0 && title !== null && HAN.test(title) ? added.findIndex((line) => KANA.test(line)) : -1;
  const reading = over >= 0 ? said[over]! : kana >= 0 ? added.splice(kana, 1)[0]! : null;
  const [answer = null, ...more] = added;
  return { title, reading, answer, rest: (asked.length ? asked : more).join(" · ") };
}
