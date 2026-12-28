/**
 * Which letters of a word are stressed, from how it is transcribed. A stress mark
 * in IPA stands before a syllable of sounds, and the letters for it have to be
 * found: /teˈlɛ.fo.no/ is telefono with its second e. All ways in which the
 * vowels can stand for the sounds are tried, and only one place may come out.
 */

/** Vowel letters and the sounds they can have: `+` for one that the voice glides through, and an empty one where the letter can be silent. */
type Letters = Record<string, string>;

const LETTERS: Record<string, Letters> = {
  it: { a: "a", à: "a", e: "e ɛ", è: "ɛ e", é: "e", i: "i j+ i+", ì: "i", í: "i", o: "o ɔ", ò: "ɔ o", ó: "o", u: "u w+ u+", ù: "u", ú: "u" },
  ro: { a: "a", ă: "ə", â: "ɨ", î: "ɨ", e: "e e+ ɛ", i: "i j+ i+", o: "o o+ ɔ", u: "u w+ u+" },
  tl: { a: "a ɐ", e: "ɛ e ɪ i", i: "i ɪ ɛ j+ i+", o: "o ɔ ʊ u", u: "u ʊ o w+ u+", y: "j+ i+", w: "w+ u+" },
  de: {
    aa: "a", ee: "e", oo: "o", ie: "i ɪ", ei: "ai", ai: "ai", ey: "ai", ay: "ai", au: "au", eu: "ɔi ɔy", äu: "ɔi ɔy", ou: "u",
    a: "a ɑ", ä: "ɛ e æ", e: "e ɛ ə ɐ", é: "e", i: "ɪ i j+ i+", o: "ɔ o o+", ö: "œ ø", u: "ʊ u u+ w+", ü: "ʏ y y+", y: "ʏ y i ɪ j+", j: "j+",
  },
  nl: {
    aa: "a", ee: "e", oo: "o", uu: "y", ie: "i", oe: "u", eu: "ø", ui: "œy ʌy", ij: "ɛi ə", ei: "ɛi", ou: "ʌu ɔu ɑu", au: "ʌu ɔu ɑu", ai: "ai ɑi ɛ",
    a: "ɑ a", e: "ɛ e ə", é: "e", ë: "ə ɛ e", è: "ɛ", i: "ɪ i ə j+ i+", ï: "i ɪ", o: "ɔ o", ö: "ø o ɔ", u: "ʏ ɵ y ə u w+", ü: "y ʏ", y: "i ɪ j+", j: "j+ i+", w: "w+ u+",
  },
};
export const hasIpaStress = (language: string) => language in LETTERS;

const VOWELS = "aɑɐæeɛəɜiɪɨoɔøœuʊʉyʏɵʌɒ";
/** Written with another letter for the same thing, by one editor or the other. */
const SAME: Record<string, string> = { ɜ: "ɛ", ʉ: "ʏ", ɒ: "ɔ" };
const SECOND = new Set("ɪiʊuʏy"), NO_SYLLABLE = "\u032F", ITS_OWN = /[\u0329\u030D]/;

type Sound = { vowel: string; glides: boolean; stressed: boolean };

/** The vowels of a transcription in order, or nothing when it is a part of one, or of several words. */
function vowelsIn(ipa: string): Sound[] | null {
  const said = ipa.trim().replace(/^[/[]+|[/\]]+$/g, "");
  if (/^[-\u2010-\u2014]|[-\u2010-\u2014]$|\s|\u203F/.test(said) || said.split("ˈ").length !== 2) return null;
  const found: Sound[] = [];
  let next = false;
  for (const [cluster] of said.normalize("NFD").matchAll(/\P{M}\p{M}*/gu)) {
    const letter = cluster[0]!;
    if (letter === "ˈ") next = true;
    // The r of werden, which German turns into the end of a vowel.
    else if (letter === "ɐ" && cluster.includes(NO_SYLLABLE)) continue;
    else if (letter === "j" || letter === "w") found.push({ vowel: letter, glides: true, stressed: false });
    else if (VOWELS.includes(letter) || ITS_OWN.test(cluster)) {
      const vowel = VOWELS.includes(letter) ? SAME[letter] ?? letter : "ə", glides = cluster.includes(NO_SYLLABLE);
      found.push({ vowel, glides, stressed: next && !glides });
      if (!glides) next = false;
    }
  }
  return next ? null : found;
}

/** Where the letters of the stressed vowel begin and end. Null when it cannot be told, and for a word with one vowel, which needs no telling. */
export function stressedLetters(word: string, transcriptions: string[], language: string): [from: number, to: number] | null {
  const letters = LETTERS[language], spelled = word.normalize("NFC").toLowerCase();
  if (!letters || spelled.length !== word.length || /[\s'’.-]/.test(word)) return null;
  const places = new Set<string>();
  for (const ipa of transcriptions.flatMap((t) => (t.includes("(") ? [t.replace(/[()]/g, ""), t.replace(/\([^)]*\)/g, "")] : [t]))) {
    const sounds = vowelsIn(ipa);
    if (!sounds || sounds.filter((s) => !s.glides).length < 2) continue;
    const walk = (at: number, said: number, place: string | null): void => {
      if (at === spelled.length) { if (said === sounds.length && place) places.add(place); return; }
      const takes = (length: number) => {
        for (const sound of letters[spelled.slice(at, at + length)]!.split(" ")) {
          const [first, second] = [sounds[said], sounds[said + 1]];
          if (sound.endsWith("+")) { if (first?.glides && first.vowel === sound[0]) walk(at + length, said + 1, place); continue; }
          if (!first || first.glides || first.vowel !== sound[0]) continue;
          const here = first.stressed ? `${at},${at + length}` : place;
          if (sound.length === 1) walk(at + length, said + 1, here);
          else if (second && SECOND.has(second.vowel) && !second.stressed && near(second.vowel, sound[1]!)) walk(at + length, said + 2, here);
        }
      };
      const two = spelled.slice(at, at + 2), one = spelled[at]!;
      if (two.length === 2 && two in letters) takes(2);
      if (!(one in letters)) return walk(at + 1, said, place);
      takes(1);
      if (canBeSilent(language, spelled, at)) walk(at + 1, said, place);
    };
    walk(0, 0, null);
  }
  // The ei of klein can be taken for an e and an i as well, which is the same place.
  const found = [...places].map((p) => p.split(",").map(Number) as [number, number]), [longest] = found.toSorted((a, b) => b[1] - b[0] - (a[1] - a[0]));
  return longest && found.every(([from, to]) => from >= longest[0] && to <= longest[1]) ? longest : null;
}

const near = (a: string, b: string) => a === b || ("ɪi".includes(a) && "ɪiyʏ".includes(b)) || ("ʊu".includes(a) && "ʊu".includes(b)) || ("ʏy".includes(a) && "yʏi".includes(b));

/** The i of ciao only softens the c, the u of Quelle belongs to the q, and the last i of a Romanian plural is hardly there. */
function canBeSilent(language: string, word: string, at: number): boolean {
  const [before, letter, after] = [word[at - 1], word[at], word[at + 1]];
  if (letter === "j" || letter === "w") return true;
  if (letter === "u") return before === "q" || (language === "nl" && after === "w");
  if (language === "it") return letter === "i" && (before === "c" || before === "g" || word.slice(at - 2, at) === "gl") && after !== undefined && "aeiouàèéìòóù".includes(after);
  if (language === "ro") return (letter === "i" && (after === undefined || "aou".includes(after))) || (letter === "e" && (before === "c" || before === "g") && after !== undefined && "ao".includes(after));
  return false;
}
