/**
 * The melody of words in languages where every syllable has a tone: which one
 * each has, worked out from how the word is written in Latin letters. No server
 * code, since it is drawn in the browser.
 */

export type Tone = {
  /** Which line is drawn, a key of `TONE_LINES`. */
  line: keyof typeof TONE_LINES;
  /** What people who learn the language call it. */
  name: string;
  /** What it is said as beside its neighbors, where that is another one. */
  as?: string;
};
export type Syllable = { text: string; /** Missing for what stands between syllables. */ tone?: Tone };

/** Drawn into a box of 10 by 10 that is stretched over the syllable. */
export const TONE_LINES = {
  high: "M0,1.5 H10", middle: "M0,5 H10", low: "M0,7 Q5,9.5 10,9.5", rising: "M0,7.5 Q5,6.5 10,1", falling: "M0,1 Q6,3 10,9.5",
  dipping: "M0,5 C2.5,11 6.5,11 10,3.5", highRising: "M0,4 Q6,3.5 10,0.5", sinking: "M0,5.5 Q5,8 10,9", broken: "M0,5 L4.2,7.5 M5.8,4.5 L10,0.5", cut: "M0,5 Q4,7 5.5,9.5", light: "M4.4,6 H5.6",
} as const;

const tone = (line: Tone["line"], name: string, as?: string): Tone => ({ line, name, ...(as && { as }) });

// ---------------------------------------------------------------- Mandarin

/** A syllable in pinyin, once its marks are gone. An n or g begins the next one when a vowel follows. */
const PINYIN = /(?:zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])?(?:iang|iong|uang|iao|ian|uan|üan|uai|ang|eng|ing|ong|iai|ie|ia|iu|io|uo|ua|ui|un|ün|üe|ue|ai|ei|ao|ou|an|en|in|er|a|o|e|i|u|ü)r?/y;
const NAMES = ["neutral", "1st", "2nd", "3rd", "4th"], MARKS = ["\u0304", "\u0301", "\u030C", "\u0300"];

function pinyin(reading: string, word: string): Syllable[] | null {
  // Each letter with its mark, so that places stay the same without the marks.
  const letters = reading.normalize("NFC").match(/\P{M}\p{M}*/gu) ?? [];
  const bare = letters.map((l) => l.normalize("NFD").replace(/[\u0300\u0301\u0304\u030C]/g, "").normalize("NFC").toLowerCase()).join("");
  if (bare.length !== letters.length) return null;
  const parts: { text: string; at: number }[] = [];
  for (let i = 0; i < bare.length;) {
    if (/[\s'’-]/.test(bare[i]!)) { parts.push({ text: letters[i++]!, at: -1 }); continue; }
    const length = longest(bare, i);
    if (!length) return null;
    const text = letters.slice(i, i + length).join("");
    parts.push({ text, at: Math.max(0, MARKS.findIndex((m) => text.normalize("NFD").includes(m)) + 1) });
    i += length;
  }
  const said = parts.filter((p) => p.at >= 0), characters = [...word].filter((c) => /\p{Script=Han}/u.test(c));
  // 哪兒 is one syllable, nǎr. Anything else that does not add up was cut in the wrong places.
  const joined = said.filter((p) => /r$/.test(p.text) && !/^er$/i.test(p.text.normalize("NFD").replace(/\p{M}/gu, ""))).length;
  if (said.length !== characters.length - joined) return null;
  const tones = inSpeech(said.map((p) => p.at), characters);
  if (!tones) return null;
  let n = 0;
  return parts.map((p) => (p.at < 0 ? { text: p.text } : { text: p.text, tone: tones[n++]! }));
}

/** The longest syllable at `at` that leaves something a syllable can begin with. */
function longest(bare: string, at: number): number {
  PINYIN.lastIndex = at;
  let length = PINYIN.exec(bare)?.[0].length ?? 0;
  // xiānà is xiā and nà. Without an apostrophe, a vowel takes the letter before it along.
  while (length > 1 && /[aeiouü]/.test(bare[at + length] ?? "") && /[ngr]/.test(bare[at + length - 1]!)) length--;
  return length;
}

/** What tones become beside each other. A 3rd before another 3rd is said as a 2nd. With three in a row that depends on what belongs together, so there nothing is drawn. */
function inSpeech(tones: number[], characters: string[]): Tone[] | null {
  if (tones.some((t, i) => t === 3 && tones[i + 1] === 3 && tones[i + 2] === 3)) return null;
  const even = tones.length === characters.length;
  return tones.map((t, i) => {
    const next = tones[i + 1];
    let as = t;
    if (t === 3 && next === 3) as = 2;
    else if (even && characters[i] === "不" && t === 4 && next === 4) as = 2;
    else if (even && characters[i] === "一" && t === 1 && !isNumber(characters, i) && next !== undefined && next > 0) as = next === 4 ? 2 : 4;
    const line = as === 0 ? "light" : as === 1 ? "high" : as === 2 ? "rising" : as === 4 ? "falling" : next === undefined ? "dipping" : "low";
    return tone(line, NAMES[t]!, as === t ? undefined : NAMES[as]);
  });
}

/** 一 keeps its tone where it counts something: 十一, 第一次, 一月. */
const isNumber = (characters: string[], i: number) => /[第十百千万萬零〇二三四五六七八九初]/.test(characters[i - 1] ?? "") || /[月號号二三四五六七八九十]/.test(characters[i + 1] ?? "");

// ---------------------------------------------------------- Thai, Vietnamese

const THAI: [mark: string, tone: Tone][] = [["\u0300", tone("low", "low")], ["\u0302", tone("falling", "falling")], ["\u0301", tone("highRising", "high")], ["\u030C", tone("rising", "rising")]];
/** As in Hanoi. In Saigon, hỏi and ngã are one tone. */
const VIETNAMESE: [mark: string, tone: Tone][] = [["\u0300", tone("sinking", "huyền")], ["\u0301", tone("rising", "sắc")], ["\u0309", tone("dipping", "hỏi")], ["\u0303", tone("broken", "ngã")], ["\u0323", tone("cut", "nặng")]];

function marked(text: string, marks: [string, Tone][], plain: Tone, is: (bare: string, apart: string) => boolean): Syllable[] | null {
  const parts = text.normalize("NFC").split(/([\s\u2013-]+)/).filter(Boolean).map((part): Syllable | null => {
    if (/^[\s\u2013-]+$/.test(part)) return { text: part };
    const apart = part.normalize("NFD");
    return is(marks.reduce((left, [mark]) => left.replace(mark, ""), apart).normalize("NFC").toLowerCase(), apart) ? { text: part, tone: marks.find(([m]) => apart.includes(m))?.[1] ?? plain } : null;
  });
  return parts.every((p) => p !== null) ? parts : null;
}

/** One group of vowels between consonants a syllable can begin and end with. A foreign word such as "internet" has more. */
const VIETNAMESE_SYLLABLE = /^(?:ngh|ng|nh|gh|gi|kh|ph|qu|th|tr|ch|[bcdđghklmnpqrstvx])?[aăâeêioôơuưy]{1,3}(?:ng|nh|ch|[cmnpt])?$/;
const THAI_SYLLABLE = /^[^\s\d….()]*[aeiouɔəɛʉ][^\s\d….()]*$/;
/** A syllable cut off by p, t, c, or ch has one of two tones, and a mark for it. Without one it is foreign, such as chat. */
const isVietnamese = (bare: string, apart: string) => VIETNAMESE_SYLLABLE.test(bare) && (!/(?:[cpt]|ch)$/.test(bare) || /[\u0301\u0323]/.test(apart)) && !(apart.length > 1 && apart === apart.toUpperCase());

/** The syllables of a word with their tones, from its reading, or from the word itself in Vietnamese. Null when they cannot be told for certain. */
export function syllables(word: string, reading: string | null, language: string): Syllable[] | null {
  if (language === "vi") return marked(word, VIETNAMESE, tone("high", "ngang"), isVietnamese);
  if (!reading) return null;
  if (language === "th") return marked(reading, THAI, tone("middle", "mid"), (bare) => THAI_SYLLABLE.test(bare));
  return language === "zh" ? pinyin(reading, word) : null;
}
