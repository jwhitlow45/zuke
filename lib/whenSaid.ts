import { writtenWithoutSpaces } from "./languages";
import type { Line } from "./transcripts";

/** When these lines are said, with a little air around them, but none of what is said before and after. */
export function whenSaid(lines: Line[], from: number, to: number, language: string): { start: number; end: number } {
  const { start } = lines[from]!, last = lines[to]!, next = lines[to + 1]?.start ?? Infinity;
  // Letters in a second: more than anybody says, and few enough for the slowest speaker.
  const [most, few] = writtenWithoutSpaces(language) ? [10, 4] : [25, 10];
  const letters = last.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  // Captions sometimes go away while the sentence is still being said.
  const end = letters / (last.end - last.start) > most ? Math.max(last.end, Math.min(next, last.start + letters / few)) : last.end;
  return { start: Math.max(0, start - 0.2, Math.min(start, lines[from - 1]?.end ?? 0)), end: Math.min(end + 0.3, Math.max(end, next)) };
}
