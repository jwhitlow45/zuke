import type { Line } from "./transcripts";

/** Reads subtitle files into the lines of a transcript. */

const clock = (text: string): number => {
  const [, h, m, s, part] = /(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?/.exec(text) ?? [];
  return s === undefined ? Number.NaN : Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(`0.${part ?? 0}`);
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", nbsp: " ", quot: '"', lrm: "", rlm: "" };

export function plainText(text: string): string {
  return text
    // Shapes drawn with text commands, such as the box behind a sign.
    .replace(/\{[^}]*\\p[1-9][^}]*\}.*?(?=\{[^}]*\\p0[^}]*\}|$)/gs, "")
    .replace(/\{[^}]*\}|<[^>]*>/g, "")
    .replace(/&(\w+);/g, (whole, name: string) => ENTITIES[name] ?? whole)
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
  return text.split(/\n[ \t]*\n+/).flatMap((block) => {
    const rows = block.split("\n");
    const at = rows.findIndex((r) => r.includes("-->"));
    if (at < 0) return [];
    const [from, to] = rows[at]!.split("-->");
    return [{ start: clock(from!), end: clock(to!), text: plainText(rows.slice(at + 1).join("\n")) }];
  });
}

export function readSubtitles(file: string): Line[] {
  const text = file.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  return tidy(/^\[Events\]/m.test(text) ? readAss(text) : readCues(text));
}

/** Older Japanese subtitle files are often in Shift JIS, and nothing in the file says so. */
export function decodeSubtitles(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  for (const encoding of ["utf-8", "shift_jis"]) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
      // Not that one.
    }
  }
  return new TextDecoder("windows-1252").decode(bytes);
}
