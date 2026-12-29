import type { Line } from "./transcripts";

/** Reads subtitle files into the lines of a transcript, and finds the line to show. No server code: the page uses it too. */

/** How long a line stays up after its time is over, so a short one can still be read. */
const LINGER = 1;
/** How many lines back one can still be running. Further back it is a watermark, or its end is wrong. */
const STILL_RUNNING = 8;

/** The number of the line to show at a moment, or -1. A long line comes back once a sign shown during it is gone. */
export function lineAt(lines: Line[], now: number): number {
  const latest = lines.findLastIndex((l) => l.start <= now + 0.15);
  let last = -1, until = now - LINGER;
  for (let i = latest; i >= 0 && i > latest - STILL_RUNNING; i--) {
    const end = Math.max(lines[i]!.end, lines[i]!.start);
    if (now < end) return i;
    if (end > until) { last = i; until = end; }
  }
  return last;
}

/** Lyrics that nobody has timed have lines that all begin and end at zero. */
const stamp = (seconds: number) => new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23).replace(".", ",");
/** The lines as a file. Moved by `shift`, those from before the start are left out. */
export function writeSrt(lines: Line[], shift = 0): string {
  return lines
    .map(({ start, end, text }) => ({ start: Math.max(0, start + shift), end: end + shift, text: text.replace(/\s*\n\s*/g, "\n").replaceAll("-->", "->").trim() }))
    .filter((l) => l.end > l.start && l.text)
    .map((l, i) => `${i + 1}\n${stamp(l.start)} --> ${stamp(l.end)}\n${l.text}\n`).join("\n");
}

export const isTimed = (lines: Pick<Line, "end">[]) => lines.some((l) => l.end > 0);

const clock = (text: string): number => {
  const [, h, m, s, part] = /(?:(\d{1,4}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?/.exec(text) ?? [];
  return s === undefined ? Number.NaN : Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(`0.${part ?? 0}`);
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", nbsp: " ", quot: '"', apos: "'", lrm: "", rlm: "" };

export function entity(whole: string, name: string): string {
  if (!name.startsWith("#")) return ENTITIES[name] ?? whole;
  const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code < 0xd800 || code > 0xdfff && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}

/** Leaves out styles in braces, and the shapes that some of them have drawn in place of text, such as the box behind a sign. In one pass, since a pattern for a whole shape takes hours on a long line full of braces. */
function withoutStyles(text: string): string {
  const parts = text.split("}"), last = parts.pop()!;
  let kept = "", drawing = false;
  for (const part of parts) {
    const from = part.indexOf("{"), style = from < 0 ? "" : part.slice(from);
    if (!drawing) kept += from < 0 ? `${part}}` : part.slice(0, from);
    if (/\\p[1-9]/.test(style)) drawing = true;
    else if (style.includes("\\p0")) drawing = false;
  }
  return drawing ? kept : kept + last;
}

export function plainText(text: string): string {
  return withoutStyles(text)
    // How a word is read, which would otherwise stand in the line as a second copy of it.
    .replace(/<(rt|rp)\b[^<>]*>[^<]*(?:<\/\1>|(?=<\/ruby>))/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    // A tag starts with a letter, or is the time of a word. Anything else in brackets was written to be read, such as <3 or <<ナレーター>>.
    .replace(/<\/?[a-z][^<>]*>|<[\d:]+\.\d+>/gi, "")
    .replace(/&(#?\w+);/g, entity)
    // Postgres cannot store this one.
    .replace(/\0/g, "")
    .replace(/\\h/g, " ")
    .replace(/(?:\s|\\[Nn])+/g, " ")
    .trim();
}

/** In order, without blanks or the copies that styled subtitles stack for outlines and shadows. */
export function tidy(lines: Line[]): Line[] {
  const sorted = lines.filter((l) => l.text && l.start >= 0 && l.end > l.start).sort((a, b) => a.start - b.start || a.end - b.end);
  return sorted.filter((l, i) => !sorted.slice(Math.max(0, i - 6), i).some((o) => o.text === l.text && l.start < o.end + 0.05));
}

/** What follows the timing fields of an ASS event. The text comes last, because it may hold commas itself. */
export function assText(event: string, fieldsBefore: number): string {
  let from = 0;
  for (let i = 0; i < fieldsBefore; i++) {
    from = event.indexOf(",", from) + 1;
    if (from === 0) return "";
  }
  return plainText(event.slice(from));
}

function readAss(text: string): Line[] {
  const events = text.slice(text.indexOf("[Events]"));
  const names = /^Format:(.*)$/m.exec(events)?.[1]?.split(",").map((n) => n.trim()) ?? ["Layer", "Start", "End", "Style", "Name", "MarginL", "MarginR", "MarginV", "Effect", "Text"];
  const start = names.indexOf("Start"), end = names.indexOf("End");
  return [...events.matchAll(/^Dialogue:(.*)$/gm)].map(([, event]) => {
    const fields = event!.split(",");
    return { start: clock(fields[start] ?? ""), end: clock(fields[end] ?? ""), text: assText(event!, names.length - 1) };
  });
}

/** SubRip and WebVTT, which differ only in what surrounds the cues. */
function readCues(text: string): Line[] {
  const cues: { times: string; rows: string[]; open: boolean }[] = [];
  for (const row of text.split("\n")) {
    const last = cues.at(-1);
    if (row.includes("-->")) {
      // Some files leave no blank line between cues, so the number of this one was taken for text of the last.
      if (last?.open && /^\s*\d+\s*$/.test(last.rows.at(-1) ?? "")) last.rows.pop();
      cues.push({ times: row, rows: [], open: true });
    } else if (last?.open) {
      if (row.trim()) last.rows.push(row);
      else last.open = false;
    }
  }
  return cues.map(({ times, rows }) => {
    const [from, to] = times.split("-->");
    return { start: clock(from!), end: clock(to!), text: plainText(rows.join("\n")) };
  });
}

export function readSubtitles(file: string): Line[] {
  const text = file.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  return tidy(/^\[Events\]/m.test(text) ? readAss(text) : readCues(text));
}

/** The encodings older files are in, and what only the right one is full of. Each can often be read as another, as nonsense. */
type Older = [encoding: string, own: RegExp];
const HIRAGANA = /\p{Script=Hiragana}/gu;
const JAPANESE: Older[] = [["shift_jis", HIRAGANA], ["euc-jp", HIRAGANA]];
/** The commonest words, which are written the same in China, Taiwan, and Hong Kong. */
const CHINESE = /[的是我你他不在一有了好大人]/g;
/** The commonest syllables. By the web's standard, this encoding has rarer ones for nearly any two bytes, those of a Japanese file too. */
const KOREAN = /[가고나는다도로를리사아어에은을의이지하한]/g;
/** Whole words, since any byte at all is a letter in this one. */
const CYRILLIC: Older[] = [["windows-1251", /[а-џґ]{3,}/g]];
const OLDER: Record<string, Older[]> = {
  zh: [["gb18030", CHINESE], ["big5", CHINESE]], yue: [["big5", CHINESE], ["gb18030", CHINESE]],
  ko: [["euc-kr", KOREAN]], ru: CYRILLIC, uk: CYRILLIC, bg: CYRILLIC, sr: CYRILLIC,
};

/** Older subtitle files are often in an encoding of their own, and nothing in the file says so. `language` is what it should be in. */
export function decodeSubtitles(bytes: Uint8Array, language?: string | null): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  const read = (encoding: string) => {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  };
  const utf8 = read("utf-8");
  if (utf8 !== null) return utf8;
  const tried = (encodings: Older[]) => encodings.flatMap(([encoding, own]) => { const text = read(encoding); return text === null ? [] : [{ text, count: text.match(own)?.length ?? 0 }]; });
  // A guess at another language needs something to show for it. Japanese does not, as before.
  const others = tried(OLDER[language ?? ""] ?? []).filter((t) => t.count > 0);
  const best = [...tried(JAPANESE), ...others].sort((a, b) => b.count - a.count)[0];
  return best?.text ?? new TextDecoder("windows-1252").decode(bytes);
}
