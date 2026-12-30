import Link from "next/link";
import { within, outermost, type PlacedDeck } from "@/lib/deckGroups";
import { KINDS, total } from "@/lib/due";
import { together } from "@/lib/format";
import type { StudyDeck } from "@/lib/sources/types";
import type { StudyRef } from "@/lib/study";
import { C } from "@/lib/theme";
import { allowSounds } from "./cardSounds";
import { deckOptions } from "./deckOptions";
import { DeckLines } from "./DeckLines";
import { Icon, ICON } from "./Icon";
import { SwipeRow } from "./SwipeRow";
import { Chevron, Facts, RowMark } from "./ui";

export type CardDeck = PlacedDeck<StudyRef, StudyDeck>;

/** How many cards are due in all of them together. */
export const dueIn = (decks: CardDeck[]) => outermost(decks, within).reduce((sum, { deck }) => sum + total(deck), 0);

/** A deck and what is due in it. A tap studies it, in its own app if Zuke cannot: `open` is where. */
export function DeckRow({ of: { app, deck, label, branch }, open }: { of: CardDeck; open: string | null }) {
  const due = total(deck) > 0, look = { className: "row-button tap-row", style: { gridTemplateColumns: "30px minmax(0, 1fr) auto", gap: 10, alignItems: "center", textDecoration: "none" } };
  const inside = (
    <>
      <span className="deck-mark" data-on={due || undefined}><Icon d={ICON.deck} size={17} /></span>
      <Facts
        name={<span style={due ? { fontWeight: 600 } : { color: C.muted }}>{label}{!due && <span className="sr-only">, nothing due</span>}</span>}
        facts={KINDS.filter(([kind]) => deck[kind] > 0).map(([kind, name]) => together(`${deck[kind].toLocaleString("en")} ${name}`)).join("\u00a0\u00b7 ")}
      />
      {open ? <RowMark d={ICON.away} /> : <Chevron />}
    </>
  );
  return (
    <SwipeRow options={deckOptions(app, deck, open !== null)}>
      <DeckLines branch={branch} />
      {open ? <a href={open} target="_blank" rel="noreferrer" title={`Study in ${app.name}`} {...look}>{inside}</a> : <Link href={`/cards?${new URLSearchParams({ c: app.id, deck: deck.id })}`} onClick={allowSounds} {...look}>{inside}</Link>}
    </SwipeRow>
  );
}
