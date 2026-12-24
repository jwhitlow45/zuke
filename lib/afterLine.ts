import type { Line } from "./transcripts";

/** What happens once a line of the transcript was said. */
export type AfterLine = "continue" | "pause" | "repeat";

/** The line being listened to, whether its end has been dealt with, and where the video was last seen. */
export type Listening = { line: number; done: boolean; seen: number };

/** A player says where it is only every so often, and at double speed that is further apart. More than this is a jump. */
const JUMP = 1.2;
/** Subtitles often go a moment before the voice does. */
const LINGER = 0.2;
/** Lines this close together are said at once, such as two people on two rows, and end together. */
const TOGETHER = 0.3;

const lineStarted = (lines: Line[], time: number) => lines.findLastIndex((l) => l.start <= time + 0.05);

/** Where to stop after a line: before the first word of the next one, even where subtitles overlap. */
export function endOfLine(lines: Line[], i: number): number {
  const { start } = lines[i]!;
  const next = lines.findIndex((l, n) => n > i && l.start > start + TOGETHER);
  const said = Math.max(...lines.slice(i, next < 0 ? undefined : next).map((l) => l.end)) + LINGER;
  return next < 0 ? said : Math.min(said, lines[next]!.start - 0.05);
}

export const jumped = (before: Listening | null, time: number) => !before || Math.abs(time - before.seen) > JUMP;

/** Follows the video while it plays, and says when a line has just ended. */
export function listen(lines: Line[], before: Listening | null, time: number): { now: Listening; ended: boolean } {
  if (!before || jumped(before, time)) {
    const line = lineStarted(lines, time);
    // Landing in the silence after a line is not hearing it.
    return { now: { line, done: line < 0 || time >= endOfLine(lines, line), seen: time }, ended: false };
  }
  const { line, done } = before;
  if (!done && time >= endOfLine(lines, line)) return { now: { line, done: true, seen: time }, ended: true };
  const next = done ? lineStarted(lines, time) : line;
  return { now: { line: next, done: done && next === line, seen: time }, ended: false };
}
