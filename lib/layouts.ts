import { query } from "./db";
import { readGroups } from "./deckGroups";
import { InvalidInput } from "./entries";
import { readSections, readToday } from "./sections";

/** Pages that everybody puts together for themselves, and where that is kept. */
const LAYOUTS = {
  library: { column: "library_sections", read: (input: unknown) => (Array.isArray(input) ? readSections(input) : null) },
  today: { column: "today_sections", read: (input: unknown) => (Array.isArray(input) ? readToday(input) : null) },
  decks: { column: "deck_groups", read: readGroups },
};
export type LayoutName = keyof typeof LAYOUTS;
export const LAYOUT_NAMES = Object.keys(LAYOUTS) as LayoutName[];

/** Null puts back what the page starts with. */
export async function setLayout(userId: string, page: LayoutName, input: unknown): Promise<void> {
  const { column, read } = LAYOUTS[page], layout = input === null ? null : read(input);
  if (input !== null && !layout) throw new InvalidInput("That is not how a page is put together.");
  await query(`UPDATE users SET ${column} = $2 WHERE id = $1`, [userId, layout && JSON.stringify(layout)]);
}
