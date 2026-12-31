/**
 * Where the text a dictionary matched sits in the line it was looked up from.
 *
 * The dictionary compares a tidied copy of the line: Japanese in NFKC, other
 * languages with runs of spaces made one and punctuation at the ends of words
 * dropped. It can also leave off a small word in front, such as the l' of
 * l'homme. So the match is found again in the line as written, rather than
 * assumed to start where it was tapped.
 */

/** A letter with the marks that belong to it, which only become one character together: ﾊﾞ is バ. */
const LETTER = /.[\p{M}ﾞﾟ]*/gsu;
const tidy = (c: string) => (/\s/u.test(c) ? " " : c.normalize("NFKC").toLowerCase());

/** How far into the line the match may start: past a quote, or a word like l' or dell'. */
const MOST_SKIPPED = 5;

/** `from` is where the lookup started. Null when the match cannot be found as written. */
export function matchedRange(text: string, from: number, matched: string): [number, number] | null {
  const want = (matched.match(LETTER) ?? []).map(tidy).join("").replace(/ +/g, " ").trim();
  if (!want) return null;
  let tidied = "";
  // Where in the line each tidied character came from, and where it ended.
  const starts: number[] = [];
  const ends: number[] = [];
  for (const { 0: c, index } of text.slice(from).matchAll(LETTER)) {
    if (tidied.length >= want.length + MOST_SKIPPED) break;
    const i = from + index;
    const t = tidy(c);
    if (!(t === " " && (tidied.endsWith(" ") || tidied === ""))) {
      // Counted in the same units as indexOf below, which a character outside the basic plane takes two of.
      for (let k = 0; k < t.length; k++) { starts.push(i); ends.push(i + c.length); }
      tidied += t;
    }
  }
  const at = tidied.indexOf(want);
  if (at < 0 || at > MOST_SKIPPED) return null;
  return [starts[at]!, ends[at + want.length - 1]!];
}

/** The first units of a text and the last ones, without half of a character that takes two of them. No address can hold such a half. */
export const firstOf = (text: string, units: number) => text.slice(0, units).replace(/[\ud800-\udbff]$/, "");
export const lastOf = (text: string, units: number) => text.slice(-units).replace(/^[\udc00-\udfff]/, "");

/** Splits the parts of a line where `from` and `to` fall inside them, so a match can be marked exactly. */
export function cut<T extends { text: string; index: number }>(parts: T[], from: number, to: number): T[] {
  return parts.flatMap((p) => {
    const end = p.index + p.text.length;
    const edges = [p.index, ...[from, to].filter((at) => at > p.index && at < end), end];
    return edges.slice(0, -1).map((at, i) => ({ ...p, index: at, text: p.text.slice(at - p.index, edges[i + 1]! - p.index) }));
  });
}
