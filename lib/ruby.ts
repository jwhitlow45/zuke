import { toHiragana } from "./japanese";

/** The small kana above kanji, and which kanji they are for. No server code, since flashcards are drawn in the browser. */

/** `length` letters from `at` on are read `kana`. */
export type Ruby = [at: number, length: number, kana: string];

export const KANJI = /[\p{Script=Han}々〆ヶ]/u;
const RUNS = /[\p{Script=Han}々〆ヶ]+|[^\p{Script=Han}々〆ヶ]+/gu;

/** Puts a reading over the kanji only: たべもの over 食べ物 is た over 食 and もの over 物. */
export function spread(surface: string, reading: string, at = 0): Ruby[] {
  const kana = toHiragana(reading);
  if (!KANJI.test(surface) || !kana) return [];
  const found: Ruby[] = [];
  let i = 0, said = 0, kanji = "";
  for (const run of surface.match(RUNS)!) {
    if (KANJI.test(run)) kanji = run;
    else {
      // The first place is always right: what comes after can only take more. An expression made of the runs would try every way to divide a long reading.
      const own = toHiragana(run), last = i + run.length === surface.length;
      const next = !kanji ? said : last ? kana.length - own.length : kana.indexOf(own, said + 1);
      // Read as a whole, such as 五月雨.
      if (next < said + (kanji ? 1 : 0) || !kana.startsWith(own, next)) return [[at, surface.length, kana]];
      if (kanji) found.push([at + i - kanji.length, kanji.length, kana.slice(said, next)]);
      said = next + own.length;
      kanji = "";
    }
    i += run.length;
  }
  if (kanji ? said === kana.length : said < kana.length) return [[at, surface.length, kana]];
  return kanji ? [...found, [at + i - kanji.length, kanji.length, kana.slice(said)]] : found;
}

/** The most kana one kanji is read as, such as うけたまわ in 承る. */
const MOST = 6;

/** Whether this can be how it is read, going by the kana both have. One kanji can stand for anything. */
export function readsAs(text: string, kana: string): boolean {
  const said = toHiragana(kana);
  if (!KANJI.test(text)) return false;
  // Every place the reading can have come to, so that no long line is tried in every way.
  let ends = new Set([0]);
  for (const run of text.match(RUNS)!) {
    const next = new Set<number>(), own = toHiragana(run);
    for (const at of ends) {
      if (!KANJI.test(run)) { if (said.startsWith(own, at)) next.add(at + own.length); }
      else for (let to = at + run.length; to <= Math.min(said.length, at + run.length * MOST); to++) next.add(to);
    }
    ends = next;
  }
  return ends.has(said.length);
}
