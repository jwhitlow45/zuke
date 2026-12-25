/** The names of Japanese word forms and what they mean, apart from the rules in lib/conjugation.ts so a page can show them without loading those. */

export const FORMS = {
  negative: { name: "negative" },
  "negative-old": { name: "negative", means: "Literary. Same as ない." },
  "negative-n": { name: "negative", means: "Casual or regional. Same as ない." },
  "negative-hen": { name: "negative", means: "Kansai speech. Same as ない." },
  without: { name: "without doing" },
  past: { name: "past" },
  te: { name: "te form", means: "Connects to what comes next." },
  stem: { name: "stem", means: "Connects to what comes next." },
  polite: { name: "polite" },
  passive: { name: "passive", means: "Something is done to someone. Also used to show respect." },
  "passive-potential": { name: "passive or potential", means: "Something is done to someone, or can be done. Also used to show respect." },
  potential: { name: "potential", means: "Can do it." },
  causative: { name: "causative", means: "Make or let someone do it." },
  "causative-short": { name: "causative", means: "Make or let someone do it. Short for せる." },
  naide: { name: "without doing" },
  volitional: { name: "volitional", means: "Let's, or I will." },
  "volitional-short": { name: "volitional", means: "Let's, or I will. The last う is left off." },
  "shall-we": { name: "shall we", means: "Said quickly, for うか." },
  "volitional-negative": { name: "negative volitional", means: "Will not, or probably not. Literary." },
  "command-yo": { name: "command or volitional", means: "A literary command, or let's with the last う left off." },
  probably: { name: "probably" },
  command: { name: "command" },
  "command-soft": { name: "command", means: "Parents and teachers say this." },
  "command-na": { name: "command", means: "Casual. Short for なさい." },
  "command-polite": { name: "polite command" },
  prohibition: { name: "do not", means: "A blunt command." },
  if: { name: "if" },
  "if-short": { name: "if", means: "Casual." },
  tara: { name: "if, when" },
  tari: { name: "tari form", means: "Lists some things among others." },
  "if-not": { name: "if not", means: "Literary. Same as なければ." },
  must: { name: "if not, must", means: "On its own it means must." },
  "must-full": { name: "must", means: "“If not, it won't do.”" },
  adverb: { name: "adverb form", means: "Describes a verb." },
  noun: { name: "noun form", means: "Like -ness." },
  "before-noun": { name: "before a noun", means: "Also before の and ん." },
  "want-to": { name: "want to" },
  "wants-to": { name: "wants to", means: "Said of someone else." },
  "acts-like": { name: "seems to feel", means: "Said of someone else." },
  looks: { name: "looks like, about to" },
  "looks-adj": { name: "looks" },
  "too-much": { name: "too much" },
  easy: { name: "easy to" },
  hard: { name: "hard to" },
  while: { name: "while doing" },
  "way-of": { name: "way of doing" },
  start: { name: "start to" },
  "start-suddenly": { name: "suddenly start to" },
  continue: { name: "keep doing" },
  finish: { name: "finish doing" },
  "about-to": { name: "about to, or toward", means: "開きかける is starting to open. 笑いかける is smiling at someone." },
  "all-of-it": { name: "do completely", means: "Until nothing is left." },
  crazy: { name: "do like crazy", means: "Casual." },
  possible: { name: "possible", means: "It can happen. Written style." },
  "to-the-end": { name: "do to the end" },
  "each-other": { name: "do to each other" },
  again: { name: "do over" },
  cannot: { name: "cannot", means: "Polite, or written style." },
  might: { name: "might", means: "Something bad that could well happen." },
  yagaru: { name: "dares to", means: "Rude." },
  should: { name: "should" },
  seems: { name: "seems, I hear" },
  rough: { name: "rough speech" },
  "suru-verb": { name: "する verb", means: "Turns the noun into a verb." },
  "suru-verb-humble": { name: "する verb", means: "Humble. Turns the noun into a verb." },
  copula: { name: "is" },
  dearu: { name: "である", means: "Written style. Same as だ." },
  ongoing: { name: "ongoing", means: "Is doing it, or is in that state." },
  "ongoing-short": { name: "ongoing", means: "Is doing it, or is in that state. Short for ている." },
  "ongoing-humble": { name: "ongoing", means: "Humble or regional ている." },
  "ongoing-respectful": { name: "ongoing", means: "Respectful ている." },
  result: { name: "has been done", means: "And is still that way." },
  completely: { name: "completely", means: "Or unfortunately." },
  "completely-short": { name: "completely", means: "Or unfortunately. Short for てしまう." },
  "in-advance": { name: "in advance" },
  "in-advance-short": { name: "in advance", means: "Short for ておく." },
  try: { name: "try" },
  "going-on": { name: "go on", means: "Away from here, or from now on." },
  "going-on-short": { name: "go on", means: "Away from here, or from now on. Short for ていく." },
  coming: { name: "come", means: "Toward here, or up to now." },
  "for-me": { name: "do for me", means: "Someone does the favor for me." },
  "for-me-respectful": { name: "do for me", means: "Respectful, with お in front." },
  "for-others": { name: "do for someone" },
  "have-done": { name: "have someone do" },
  "want-done": { name: "want someone to" },
  please: { name: "please" },
  "please-respectful": { name: "please", means: "Respectful, with お in front." },
  humble: { name: "humble", means: "With お in front." },
  "humble-potential": { name: "can do", means: "Humble, with お in front." },
  "te-wa": { name: "ては form", means: "Often before だめ or いけない: must not." },
  "te-wa-short": { name: "ては form", means: "Often before だめ or いけない: must not. Short for ては." },
  "te-mo": { name: "even if" },
  "must-not": { name: "must not" },
} as const satisfies Record<string, { name: string; means?: string }>;
export type Form = keyof typeof FORMS;

/** Where a word parts from what others of its kind do. */
export const IRREGULAR = {
  iku: "Other く verbs take い here, as in 書いて.",
  aru: "ある has no あらない.",
  ii: "いい changes as よい.",
  tou: "Other う verbs take っ here, as in 買って.",
  kureru: "Other verbs like it add ろ.",
  honorific: "Other る verbs take り here.",
  "honorific-command": "Other る verbs take れ here.",
  suru: "Irregular verb.",
  dekiru: "できる is another verb, used as the potential of する.",
  "kuru-ko": "来 is read こ here.",
  "kuru-ki": "来 is read き here.",
  "nai-sa": "ない and いい add さ here.",
  "ra-dropped": "ら is left out of られる.",
  n: "Said quickly, it becomes ん.",
  "su-serareru": "Other す verbs make される here.",
} as const;
export type Irregular = keyof typeof IRREGULAR;
/** Whether it is about one form of a word rather than about the whole word. */
export const aboutOneForm = (note: Irregular) => !["suru", "kuru-ko", "kuru-ki", "ii"].includes(note);

export type Step = {
  form: Form;
  /** The word as it is after this step, and where the part that is new or changed begins. */
  text: string; from: number;
  /** What came off, what the word's own ending became, and what was added. */
  cut: string; sound: string; add: string;
  note?: Irregular;
};
/** A piece of the text and the step it came from, or null for the word itself. */
export type Piece = { text: string; form: Form | null };
/** `term` is the dictionary form, in the spelling the text used. */
export type Conjugation = { term: string; steps: Step[]; pieces: Piece[] };

/** Any word can be said this way, so these do not make it an irregular one. */
const EVERYDAY: Irregular[] = ["n", "ra-dropped"];

/** How much of what a step replaces it puts right back: the 来 of 来る, which stays as it is though it is read differently. */
function unchanged({ cut, sound }: Step): number {
  let same = 0;
  while (same < sound.length && cut[same] === sound[same]) same++;
  return same;
}

/** What happened to the letters: "く becomes か, plus ない." */
function change(step: Step): string {
  const same = unchanged(step);
  const cut = step.cut.slice(same), sound = step.sound.slice(same), { add } = step;
  if (!cut) return `Add\u00a0${sound + add}.`;
  if (sound) return `${cut}\u00a0becomes\u00a0${sound}${add && `, plus\u00a0${add}`}.`;
  return add ? `${cut}\u00a0becomes\u00a0${add}.` : `${cut}\u00a0comes\u00a0off.`;
}

/** The word after one step. `changed` is the part that was not so before, and `why` and `irregular` say how it came about. */
export type BreakdownStep = { same: string; changed: string; name: string; why: string; irregular: string };
export type Breakdown = { pieces: { text: string; name: string }[]; steps: BreakdownStep[] };

/** The words for it, the same in the dictionary and on a flashcard. The first step is the dictionary form. */
export function breakdown({ term, steps, pieces }: Conjugation): Breakdown {
  // Only the first step changes the word itself. What comes after is at work on endings.
  const note = steps[0]!.note, irregular = note && !EVERYDAY.includes(note);
  return {
    pieces: pieces.map((p) => ({ text: p.text, name: p.form ? FORMS[p.form].name : irregular ? "irregular" : "" })),
    steps: [{ same: term, changed: "", name: "dictionary form", why: "", irregular: "" }, ...steps.map((s) => {
      const form: { name: string; means?: string } = FORMS[s.form], from = s.from + unchanged(s);
      return { same: s.text.slice(0, from), changed: s.text.slice(from), name: form.name, why: `${form.means ? `${form.means} ` : ""}${change(s)}`, irregular: s.note ? IRREGULAR[s.note] : "" };
    })],
  };
}
