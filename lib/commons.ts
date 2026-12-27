import { withoutTags } from "./cut";
import { languageName, normalizeLanguage } from "./languages";

/**
 * Recordings of single words on Wikimedia Commons: those of Lingua Libre, where
 * volunteers read out lists of words, and those made for Wiktionary. Files are
 * matched by name to the letter, and nothing is taken that only looks close.
 */

const API = "https://commons.wikimedia.org/w/api.php";

/** The three letter codes in Lingua Libre's file names. */
const CODES: Record<string, string> = {
  ja: "jpn", ko: "kor", zh: "cmn", es: "spa", fr: "fra", de: "deu", it: "ita", pt: "por", ru: "rus", ar: "ara", bg: "bul", ca: "cat", cs: "ces", da: "dan", el: "ell", et: "est", fa: "fas",
  fi: "fin", ga: "gle", he: "heb", hi: "hin", hr: "hrv", hu: "hun", id: "ind", is: "isl", ka: "kat", la: "lat", lt: "lit", lv: "lav", mn: "mon", ms: "msa", nl: "nld", no: "nob", pl: "pol",
  ro: "ron", sk: "slk", sl: "slv", sq: "sqi", sr: "srp", sv: "swe", sw: "swa", ta: "tam", te: "tel", th: "tha", tl: "tgl", tr: "tur", uk: "ukr", ur: "urd", vi: "vie",
};
export const onCommons = (language: string) => language in CODES;

/** Everything but letters and digits can mean something in a search. */
const exactly = (text: string) => text.replace(/[^\p{L}\p{N}\p{M} ]/gu, "\\$&");
const ENDINGS = "wav|ogg|oga|mp3|flac";

/** The longest search that Commons takes. */
const LONGEST = 300;
/** What it answers at once, together with who made each file. */
export const MOST_FILES = 50;

/** Names such as "LL-Q188 (deu)-Speaker-Haus.wav" and "De-Haus.ogg". Japanese ones can have the reading after the word. */
export const searchFor = (words: string[], language: string) =>
  `intitle:/^(LL-Q[0-9]+ \\(${CODES[language]}\\)-[^\\-]+|${language[0]!.toUpperCase()}${language.slice(1)})-(${words.map(exactly).join("|")})${language === "ja" ? "( ?[(（][^)）]+[)）])?" : ""}\\.(${ENDINGS})$/`;

/** As many of the lists of words as fit into one search. */
export function fitting(lists: string[][], language: string): number {
  let n = 1;
  while (n < lists.length && searchFor(lists.slice(0, n + 1).flat(), language).length <= LONGEST) n++;
  return n;
}

export const commonsSearch = (words: string[], language: string) => `${API}?${new URLSearchParams({
  action: "query", format: "json", formatversion: "2", generator: "search", gsrnamespace: "6", gsrlimit: String(MOST_FILES), gsrsearch: searchFor(words, language),
  prop: "imageinfo|revisions", rvprop: "content", rvslots: "main", iiprop: "url|size|user|extmetadata", iiextmetadatafilter: "LicenseShortName|Artist|Categories",
})}`;

export type CommonsFile = {
  /** What is said in it, and what the name adds in parentheses, such as how it is read. */
  word: string; note: string;
  url: string; page: string;
  /** Who says it, as far as that is an account there. */
  account: string | null;
  man: boolean;
  credit: string; license: string;
};

type Page = {
  title: string;
  imageinfo?: { url: string; size: number; user?: string; extmetadata?: Record<string, { value: string } | undefined> }[];
  revisions?: { slots?: { main?: { content?: string } } }[];
};
export type CommonsReply = { error?: { info?: string }; warnings?: Record<string, unknown>; continue?: unknown; query?: { pages?: Page[] } };

const LARGEST = 3 * 1024 * 1024;
const text = (html: string) => withoutTags(html).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();
/** One line of the form that Lingua Libre fills in on the page of a file. */
const said = (page: string, name: string) => new RegExp(`^[ \\t]*\\|[ \\t]*${name}[ \\t]*=[ \\t]*(.{0,300})$`, "m").exec(page)?.[1]?.trim() ?? "";

/** Reads one file, or null for one that is not certainly a word of this language, or does not say under which license it is. */
function readFile({ title, imageinfo, revisions }: Page, language: string): CommonsFile | null {
  const info = imageinfo?.[0], license = text(info?.extmetadata?.LicenseShortName?.value ?? "");
  if (!info || !license || info.size > LARGEST || !/^https:\/\/upload\.wikimedia\.org\//.test(info.url)) return null;
  const name = title.replace(/^File:/, "").normalize("NFC"), page = revisions?.[0]?.slots?.main?.content ?? "";
  const about = { url: info.url.split("?")[0]!, page: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`, license };
  const split = (whole: string) => { const [, word, note = ""] = /^(.*?)(?: ?[(（]([^)）]+)[)）])?$/.exec(whole.normalize("NFC").trim())!; return { word: word!, note }; };

  const libre = new RegExp(`^LL-Q\\d+ \\(${CODES[language]}\\)-(.+)\\.\\w+$`).exec(name)?.[1];
  if (libre) {
    const speaker = said(page, "speaker"), whole = said(page, "transcription").normalize("NFC");
    // A speaker's name and a word can both have a hyphen, so the page has the last word on where one ends.
    if (!speaker || !whole || !libre.endsWith(`-${whole}`) && !libre.startsWith(`${speaker.normalize("NFC")}-${whole}`)) return null;
    const { word, note } = split(whole);
    const account = /\[\[User:([^|\]]+)/i.exec(said(page, "author"))?.[1]?.replace(/_/g, " ") ?? null;
    return { ...about, word, note: note || said(page, "qualifier"), account: account === speaker ? account : null, man: said(page, "speakerGender") === "male", credit: speaker };
  }
  const own = new RegExp(`^${language}-(.+)\\.\\w+$`, "i").exec(name)?.[1];
  // "Hi-fi" is no Hindi, and "De-facto" no German.
  const known = `${info.extmetadata?.Categories?.value ?? ""} ${page}`;
  if (!own || !new RegExp(`\\b${languageName(language)}\\b`, "i").test(known) || !/pronunciation|pronounc|aussprache|prononciation/i.test(known)) return null;
  return { ...about, ...split(own), account: null, man: false, credit: text(info.extmetadata?.Artist?.value ?? "").replace(/^User:/, "") || info.user || "" };
}

/** The files in an answer. Throws when Commons could not look everywhere, which says nothing about what is there. */
export function readCommons(reply: CommonsReply, language: string): { files: CommonsFile[]; pages: number } {
  if (reply.error || /timed out|partial/i.test(JSON.stringify(reply.warnings ?? ""))) throw new Error("Wikimedia Commons could not finish the search.");
  const pages = reply.query?.pages ?? [];
  return { files: pages.flatMap((p) => readFile(p, language) ?? []), pages: pages.length };
}

// ---------------------------------------------------------------- speakers

/** Which languages somebody says they know, and the wiki they started on. */
export const aboutSpeaker = (account: string) => `${API}?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", meta: "babel|globaluserinfo", babuser: account, guiuser: account })}`;
export type SpeakerReply = { query?: { babel?: Record<string, string> | []; globaluserinfo?: { home?: string } } };

/** Everybody starts there, wherever they are from. */
const ANYWHERE = new Set(["en", "commons", "meta", "wikidata", "simple", "species", "incubator", "media"]);

/**
 * Lingua Libre takes recordings from learners too. Somebody who lists languages
 * on their page has to list this one as their own. For all others, their first
 * wiki should not be one in another language.
 */
export function isNative({ query }: SpeakerReply, language: string): boolean {
  const knows = Object.entries(query?.babel ?? {});
  if (knows.length) return knows.some(([code, level]) => normalizeLanguage(code) === language && level === "N");
  const home = /^([a-z]+)(?:_[a-z_]+)?wik/.exec(query?.globaluserinfo?.home ?? "")?.[1];
  return !home || home === language || ANYWHERE.has(home);
}
