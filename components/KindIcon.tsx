import { CATEGORIES, CATEGORY_LABELS, type Category } from "@/lib/categories";
import { CATEGORY_COLOR, muted, ON_CATEGORY } from "@/lib/theme";

const GLYPH: Record<Category, string> = {
  /** A screen, with the play mark filled in separately. */
  watching: "M4.5 4h15A2.5 2.5 0 0 1 22 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 17.5v-11A2.5 2.5 0 0 1 4.5 4z",
  listening: "M3 18v-5a9 9 0 0 1 18 0v5M3 14.5h3.5v6H5a2 2 0 0 1-2-2zM21 14.5h-3.5v6H19a2 2 0 0 0 2-2z",
  reading: "M12 6C9.8 4.4 6.5 3.8 2 3.8v14.4c4.5 0 7.8.6 10 2.2 2.2-1.6 5.5-2.2 10-2.2V3.8C17.5 3.8 14.2 4.4 12 6zM12 6v14.4",
  study: "M12 4L1.5 9.5 12 15l10.5-5.5zM5.5 12v5c2 1.9 4.2 2.8 6.5 2.8s4.5-.9 6.5-2.8v-5",
  speaking: "M5 3.5h14A2.5 2.5 0 0 1 21.5 6v8a2.5 2.5 0 0 1-2.5 2.5h-6.5L7 21v-4.5H5A2.5 2.5 0 0 1 2.5 14V6A2.5 2.5 0 0 1 5 3.5z",
};

/** From corner to corner. */
const ACROSS = "M1 1L23 23";

/**
 * What kind of immersion something is. Its tile is the color the kind has in the
 * graph and in what fills up, so it says the same as the colored dots of before
 * without needing a key. The name goes beside it for screen readers, or in view
 * where the kinds are chosen or explained. `leftOut` is for time that does not
 * count, and looks it: in the color it has in the graph, and crossed out.
 */
export function KindIcon({ kind, size = 22, leftOut }: { kind: Category; size?: number; leftOut?: boolean }) {
  const color = CATEGORY_COLOR[kind];
  return (
    <svg className="kind-icon" data-kind={kind} width={size} height={size} viewBox="0 0 24 24" aria-hidden style={{ "--tile": leftOut ? muted(color) : color, "--glyph": leftOut ? color : ON_CATEGORY[kind] } as React.CSSProperties}>
      <rect width="24" height="24" rx="7" fill="var(--tile)" />
      <g transform="translate(4.8 4.8) scale(.6)" fill="none" stroke="var(--glyph)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d={GLYPH[kind]} />
        {kind === "watching" && <path d="M9.8 8.5v7l5.8-3.5z" fill="var(--glyph)" strokeWidth="1.5" />}
        {/* Apart from the drawing on one side only. With a gap on both, too little of it is left to tell the kinds from each other. */}
        {leftOut && <><path d={ACROSS} stroke="var(--tile)" transform="translate(1.7 -1.7)" /><path d={ACROSS} /></>}
      </g>
    </svg>
  );
}

/** One of the five kinds, each with its color. `value` is empty while nothing is chosen, and a tap on the chosen one is passed on too. */
export function KindTiles({ value, onPick }: { value?: Category; onPick: (kind: Category) => void }) {
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <legend className="sr-only">Kind</legend>
      <div className="kinds">
        {CATEGORIES.map((c) => <button type="button" key={c} aria-pressed={value === c} onClick={() => onPick(c)}><KindIcon kind={c} size={26} />{CATEGORY_LABELS[c]}</button>)}
      </div>
    </fieldset>
  );
}
