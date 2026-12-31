/**
 * Language codes and names.
 *
 * Every source spells languages its own way: Plex says "eng", Jellyfin "jpn",
 * YouTube "ja-JP", a spreadsheet "Japanese". Everything is reduced to one short
 * code here, at the edge, so the rest of the app compares plain strings.
 */

/** What the pickers offer. Any other valid code still works if a source sends it. */
export const LANGUAGE_CODES = [
  "ja", "ko", "zh", "yue", "es", "fr", "de", "it", "pt", "ru", "en", "ar", "bg", "ca", "cs", "da",
  "el", "et", "fa", "fi", "ga", "he", "hi", "hr", "hu", "id", "is", "ka", "la", "lt", "lv", "mn", "ms",
  "nl", "no", "pl", "ro", "sk", "sl", "sq", "sr", "sv", "sw", "ta", "te", "th", "tl", "tr", "uk", "ur", "vi",
] as const;

/** No file exists for Cantonese, and Japanese has a better dictionary of its own. English is left out because the definitions are in English. */
const WITHOUT_WIKTIONARY = new Set(["ja", "yue", "en"]);
export const hasWiktionary = (language: string) => !WITHOUT_WIKTIONARY.has(language) && (LANGUAGE_CODES as readonly string[]).includes(language);
export const hasDictionary = (language: string) => language === "ja" || hasWiktionary(language);

/** Written as one unbroken run, so the end of a word has to be found by looking it up. */
export const writtenWithoutSpaces = (language: string) => ["ja", "zh", "yue", "th"].includes(language);

const CYRILLIC = /\p{Script=Cyrillic}/u, ARABIC = /\p{Script=Arabic}/u, CHINESE = /\p{Script=Han}/u;
/** The letters of each language that is not written in Latin ones. Several share theirs. */
export const LETTERS: Record<string, RegExp> = {
  ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u, zh: CHINESE, yue: CHINESE, ko: /\p{Script=Hangul}/u, th: /\p{Script=Thai}/u,
  ru: CYRILLIC, uk: CYRILLIC, bg: CYRILLIC, sr: CYRILLIC, mn: CYRILLIC, ar: ARABIC, fa: ARABIC, ur: ARABIC, he: /\p{Script=Hebrew}/u,
  // Single ones are in the formulas of every other language.
  el: /\p{Script=Greek}{3}/u,
  hi: /\p{Script=Devanagari}/u, bn: /\p{Script=Bengali}/u, ta: /\p{Script=Tamil}/u, te: /\p{Script=Telugu}/u, ka: /\p{Script=Georgian}/u, hy: /\p{Script=Armenian}/u,
};
export const usesLatinScript = (language: string) => !Object.hasOwn(LETTERS, language);

const english = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

/** Codes that mean "no language information" rather than a language. */
const UNKNOWN = new Set(["und", "unk", "unknown", "mis", "mul", "zxx", "qaa", "c."]);

const byName = new Map<string, string>();
for (const code of LANGUAGE_CODES) {
  const name = english.of(code);
  if (name) byName.set(name.toLowerCase(), code);
  const native = new Intl.DisplayNames([code], { type: "language", fallback: "none" }).of(code);
  if (native) byName.set(native.toLowerCase(), code);
}
byName.set("mandarin", "zh").set("tagalog", "tl").set("filipino", "tl");

// Latin names need word boundaries, or they would match inside other words.
// Compiled once: this runs for every track of everything that is played.
const namePatterns = [...byName].map(([name, code]) => ({
  code,
  pattern: /^[\p{Script=Latin}\s]+$/u.test(name) ? new RegExp(`(^|[^\\p{L}])${name}($|[^\\p{L}])`, "u") : new RegExp(name, "u"),
}));

export function languageName(code: string | null | undefined): string {
  if (!code) return "Unknown";
  // Safari calls it Tagalog. A page whose text differs between server and browser gets drawn twice.
  if (code === "tl") return "Filipino";
  try {
    return english.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Any spelling of a language to its short code, or null when it is not one. */
export function normalizeLanguage(input: string | null | undefined): string | null {
  const value = input?.trim().toLowerCase().replace(/_/g, "-");
  if (!value || UNKNOWN.has(value)) return null;
  const named = byName.get(value);
  if (named) return named;
  try {
    // Canonicalizing also folds three letter codes: "jpn" and "chi" become "ja" and "zh".
    const code = new Intl.Locale(Intl.getCanonicalLocales(value)[0]!).language;
    if (code === "nb" || code === "nn") return "no";
    if (code === "fil") return "tl";
    return english.of(code) ? code : null;
  } catch {
    return null;
  }
}

/**
 * The language a track's own title names, such as "Japanese 2.0" or "日本語".
 *
 * Whoever muxed the file typed this by hand, so it is better evidence than the
 * language tag, which many tools fill in with "eng" by default. Two different
 * languages in one title ("English subs for Japanese") say nothing certain.
 */
export function languageNamedIn(text: string | null | undefined): string | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  const found = new Set(namePatterns.filter((n) => n.pattern.test(lower)).map((n) => n.code));
  return found.size === 1 ? [...found][0]! : null;
}

/** The language of a track or of subtitles: the one their title names, or else their tag. */
export const trackLanguage = (track: { title?: string | null; language?: string | null }) => languageNamedIn(track.title) ?? normalizeLanguage(track.language);

/** Only the scripts that belong to a single language. Han alone could be Chinese or Japanese. */
export function languageOfScript(text: string | null | undefined): string | null {
  if (!text) return null;
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "ja";
  if (/\p{Script=Hangul}/u.test(text)) return "ko";
  if (/\p{Script=Thai}/u.test(text)) return "th";
  if (/\p{Script=Greek}/u.test(text)) return "el";
  if (/\p{Script=Hebrew}/u.test(text)) return "he";
  return null;
}

/** Countries whose productions are overwhelmingly in one language. Others are left out on purpose. */
const COUNTRY_LANGUAGE: Record<string, string> = {
  japan: "ja", jp: "ja", "south korea": "ko", "korea, republic of": "ko", kr: "ko", china: "zh", cn: "zh",
  taiwan: "zh", tw: "zh", france: "fr", fr: "fr", germany: "de", de: "de", austria: "de", italy: "it", it: "it",
  spain: "es", es: "es", mexico: "es", argentina: "es", colombia: "es", brazil: "pt", br: "pt", portugal: "pt",
  russia: "ru", ukraine: "uk", poland: "pl", sweden: "sv", norway: "no", denmark: "da", finland: "fi",
  netherlands: "nl", turkey: "tr", thailand: "th", vietnam: "vi", indonesia: "id", iran: "fa", greece: "el",
  "united states of america": "en", "united states": "en", usa: "en", us: "en", "united kingdom": "en", uk: "en",
  gb: "en", australia: "en", "new zealand": "en",
  // Two letter codes, as in the first part of a song's ISRC.
  at: "de", mx: "es", ar: "es", co: "es", pt: "pt", ru: "ru", ua: "uk", pl: "pl", se: "sv", no: "no", dk: "da",
  fi: "fi", nl: "nl", tr: "tr", th: "th", vn: "vi", id: "id", ir: "fa", gr: "el", au: "en", nz: "en",
};

/** The one language a country makes nearly everything in, from its name or two letter code. Null for the rest. */
export function languageOfCountry(country: string | null | undefined): string | null {
  const key = country?.trim().toLowerCase();
  return key && Object.hasOwn(COUNTRY_LANGUAGE, key) ? COUNTRY_LANGUAGE[key]! : null;
}

export type OriginalClues = {
  /** A language the media server states outright. */
  language?: string | null;
  titles?: (string | null | undefined)[];
  countries?: string[];
  genres?: string[];
};

/** Best guess at the language something was made in, strongest evidence first. */
export function guessOriginalLanguage(clues: OriginalClues): string | null {
  const stated = normalizeLanguage(clues.language);
  if (stated) return stated;
  for (const title of clues.titles ?? []) {
    const script = languageOfScript(title);
    if (script) return script;
  }
  const countries = (clues.countries ?? []).map(languageOfCountry);
  const anime = (clues.genres ?? []).some((g) => g.trim().toLowerCase() === "anime");
  if (anime && (countries.length === 0 || countries.includes("ja"))) return "ja";
  return countries[0] ?? null;
}
