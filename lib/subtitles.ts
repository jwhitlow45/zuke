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

const clock = (text: string): number => {
  const [, h, m, s, part] = /(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?/.exec(text) ?? [];
  return s === undefined ? Number.NaN : Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(`0.${part ?? 0}`);
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", nbsp: " ", quot: '"', apos: "'", lrm: "", rlm: "" };

function entity(whole: string, name: string): string {
  if (!name.startsWith("#")) return ENTITIES[name] ?? whole;
  const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code < 0xd800 || code > 0xdfff && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}

export function plainText(text: string): string {
  return text
    // Shapes drawn with text commands, such as the box behind a sign.
    .replace(/\{[^}]*\\p[1-9][^}]*\}.*?(?=\{[^}]*\\p0[^}]*\}|$)/gs, "")
    // How a word is read, which would otherwise stand in the line as a second copy of it.
    .replace(/<(rt|rp)\b[^<>]*>[^<]*(?:<\/\1>|(?=<\/ruby>))/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    // A tag starts with a letter, or is the time of a word. Anything else in brackets was written to be read, such as <3 or <<ナレーター>>.
    .replace(/\{[^}]*\}|<\/?[a-z][^<>]*>|<[\d:]+\.\d+>/gi, "")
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

/** Older Japanese subtitle files are often in Shift JIS or EUC-JP, and nothing in the file says so. */
export function decodeSubtitles(bytes: Uint8Array): string {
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
  // Each can often be read as the other, as nonsense. Only the right one has hiragana in it.
  const hiragana = (text: string) => text.match(/\p{Script=Hiragana}/gu)?.length ?? 0;
  const japanese = ["shift_jis", "euc-jp"].map(read).filter((t) => t !== null).sort((a, b) => hiragana(b) - hiragana(a))[0];
  return japanese ?? new TextDecoder("windows-1252").decode(bytes);
}
