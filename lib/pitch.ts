/**
 * Pitch accent, the melody of a Japanese word as it is said in Tokyo. One number says it all: after which of its
 * sounds the voice falls, and 0 when it does not. はし is chopsticks with a 1, a bridge with a 2, and an edge with a 0.
 */

/** The sounds of a word in kana, each as long as the others: きょう is きょ and う. */
export const sounds = (kana: string): string[] => kana.match(/.[ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ]*/gu) ?? [];

/** A word in the pieces the voice says at one height each. The first sound is low unless the voice falls right after it. */
export function heights(kana: string, fall: number): { low: string; high: string; after: string } {
  const all = sounds(kana);
  const from = fall === 1 ? 0 : 1;
  const to = fall || all.length;
  return { low: all.slice(0, from).join(""), high: all.slice(from, to).join(""), after: all.slice(to).join("") };
}
