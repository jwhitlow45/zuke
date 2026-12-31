import { changeLanguages, parseLanguages, setLanguages, setLook, type User } from "./auth";
import { readBar } from "./bar";
import { isRange } from "./categories";
import { query } from "./db";
import { askDueSoon } from "./dueCounts";
import { InvalidInput } from "./entries";
import { LAYOUT_NAMES, setLayout } from "./layouts";
import { dismissRelease } from "./releases";
import { rememberLook } from "./session";
import { setCounting } from "./stats";
import { isLook } from "./themes";
import { isTimezone } from "./time";

/** What is either on or off, by the name of its column. */
const SWITCHES = ["show_uncounted", "count_english_subtitles", "ask_subtitles", "recaps", "highlight_everywhere"] as const;

/** Changes what `input` names and leaves the rest. Each part can be sent alone, since each has a screen of its own. `token` is of the session, for a theme that only this device has. */
export async function changeSettings(user: User, token: string, input: Record<string, unknown>): Promise<void> {
  if (input.languages !== undefined) await setLanguages(user.id, parseLanguages(input.languages));
  if (input.changes !== undefined) await changeLanguages(user.id, input.changes);
  if (input.counting !== undefined) await setCounting(user.id, input.counting);
  for (const page of LAYOUT_NAMES) if (input[page] !== undefined) await setLayout(user.id, page, input[page]);
  if (input.bar !== undefined) {
    const bar = readBar(input.bar);
    if (!bar) throw new InvalidInput("Choose from what is in Settings.");
    await query("UPDATE users SET bar = COALESCE(bar, '{}') || $2::jsonb WHERE id = $1", [user.id, JSON.stringify(bar)]);
    if (bar.order?.includes("cards")) await askDueSoon(user.id);
  }
  if (input.dismissed_release !== undefined) await dismissRelease(user, input.dismissed_release);
  if (input.today_range !== undefined) {
    if (!isRange(input.today_range)) throw new InvalidInput("Choose 7, 30, or 90 days, or a year.");
    await query("UPDATE users SET today_range = $2 WHERE id = $1", [user.id, input.today_range]);
  }
  if (input.theme !== undefined || input.appearance !== undefined || input.graph_colors !== undefined || typeof input.same_theme === "boolean") {
    const look = { theme: input.theme ?? user.theme, appearance: input.appearance ?? user.appearance, graph_colors: input.graph_colors ?? user.graph_colors };
    if (!isLook(look)) throw new InvalidInput("Choose a theme from the list.");
    await setLook(user.id, token, look, typeof input.same_theme === "boolean" ? input.same_theme : user.same_theme);
    await rememberLook(user.id, look);
  }
  if (input.timezone !== undefined || input.day_start_hour !== undefined) {
    const hour = Number(input.day_start_hour);
    if (!isTimezone(input.timezone)) throw new InvalidInput("Choose a time zone.");
    if (!Number.isInteger(hour) || hour < 0 || hour > 12) throw new InvalidInput("The day can start between midnight and noon.");
    await query("UPDATE users SET timezone = $2, day_start_hour = $3 WHERE id = $1", [user.id, input.timezone, hour]);
  }
  // Last, since these are never refused. One that is sent along with something that is stays as it was.
  for (const name of SWITCHES) if (typeof input[name] === "boolean") await query(`UPDATE users SET ${name} = $2 WHERE id = $1`, [user.id, input[name]]);
}
