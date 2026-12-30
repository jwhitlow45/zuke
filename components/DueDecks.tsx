"use client";

import { outermost, within } from "@/lib/deckGroups";
import { total } from "@/lib/due";
import { together } from "@/lib/format";
import type { StudyDecks } from "@/lib/study";
import { DeckRow, dueIn } from "./DeckRow";
import { ICON } from "./Icon";
import { Action } from "./Tools";
import { Card, Notice } from "./ui";
import { isDone, useDue } from "./useDue";
import { useSectionRoom } from "./useSectionRoom";

/** A heading with nothing under it. Its own room below would put it above the middle of the card. */
export const ALONE = { paddingBottom: 6 };
/** Of each group. */
const MOST = 5;
const ALONE_IN_ROW = { depth: 0, through: [], parent: false };

/** Everything there is to study, with the decks that have something due. `place` tells its room apart from the one on another page. */
export function DueDecks({ name, cards, place = "flashcards" }: { name: string; cards: StudyDecks; place?: string }) {
  const { told, arranged } = useDue(cards), all = arranged.groups.flatMap((g) => g.decks);
  const due = dueIn(all), ready = cards.apps.every((app) => isDone(told[app.id]));
  const { box, room } = useSectionRoom<HTMLUListElement>(place, ready);
  const rows = arranged.groups.flatMap((g) => {
    // One inside another is studied with it.
    const waiting = outermost(g.decks.filter((d) => total(d.deck) > 0), within);
    // An order somebody made is kept. The one of an app goes by names, so there the fullest come first.
    return (cards.groups ? waiting : waiting.sort((a, b) => total(b.deck) - total(a.deck))).slice(0, MOST);
  });
  return (
    <Card title={name} style={due || (!ready && room) ? { paddingBottom: 8 } : ALONE} aside={<Action after={ICON.forward} href="/cards">{due > 0 ? together(`${due.toLocaleString("en")} due`) : ready ? "Nothing\u00a0due" : "All\u00a0decks"}</Action>}>
      <ul ref={box} className="rows first-plain" style={{ marginTop: -4, minHeight: ready ? undefined : room }}>
        {cards.apps.flatMap((app) => { const error = told[app.id]?.error; return error ? [<li key={app.id}><Notice tone="error">{app.name}: {error}</Notice></li>] : []; })}
        {rows.map((d) => <li key={d.ref}><DeckRow of={{ ...d, branch: ALONE_IN_ROW }} open={told[d.app.id]!.now!.open} /></li>)}
      </ul>
    </Card>
  );
}
