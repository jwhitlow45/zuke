"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { leafOf } from "@/lib/deckTree";
import { KINDS, total } from "@/lib/due";
import { together } from "@/lib/format";
import type { StudyRef } from "@/lib/study";
import { allowSounds } from "./cardSounds";
import { deckOptions } from "./deckOptions";
import { Icon, ICON } from "./Icon";
import { SwipeRow } from "./SwipeRow";
import { Action } from "./Tools";
import { Card, Facts, Notice } from "./ui";
import { useDue } from "./useDue";
import { useSectionRoom } from "./useSectionRoom";

/** A heading with nothing under it. Its own room below would put it above the middle of the card. */
export const ALONE = { paddingBottom: 6 };


type Told = { due: number; ready: boolean };

/** The decks of one app that have something due. One inside another is studied with it. */
function DueIn({ app, onTold }: { app: StudyRef; onTold: (id: string, told: Told) => void }) {
  const { now, error } = useDue(app.id);
  const decks = (now?.decks ?? []).filter((d) => total(d) > 0 && !now!.decks.some((o) => d.name.startsWith(`${o.name}::`)));
  const due = decks.reduce((n, d) => n + total(d), 0), ready = error !== null || (now !== null && !now.syncing);
  useEffect(() => onTold(app.id, { due, ready }), [app.id, due, ready, onTold]);
  if (error) return <li><Notice tone="error">{app.name}: {error}</Notice></li>;
  return decks.sort((a, b) => total(b) - total(a)).slice(0, 5).map((deck) => {
    const row = { className: "row-button tap-row", style: { gridTemplateColumns: "30px minmax(0, 1fr) auto", gap: 10, alignItems: "center", textDecoration: "none" } };
    const inside = (
      <>
        <span className="deck-mark" data-on><Icon d={ICON.deck} size={17} /></span>
        <Facts name={<span style={{ fontWeight: 600 }}>{leafOf(deck.name)}</span>} facts={KINDS.filter(([kind]) => deck[kind] > 0).map(([kind, name]) => together(`${deck[kind].toLocaleString("en")} ${name}`)).join("\u00a0\u00b7 ")} />
        <Icon d={now!.open ? ICON.away : ICON.forward} size={16} />
      </>
    );
    return (
      <li key={deck.id}>
        <SwipeRow options={deckOptions(app, deck, now!.open !== null)}>
          {now!.open ? <a href={now!.open} target="_blank" rel="noreferrer" {...row}>{inside}</a> : <Link href={`/cards?${new URLSearchParams({ c: app.id, deck: deck.id })}`} onClick={allowSounds} {...row}>{inside}</Link>}
        </SwipeRow>
      </li>
    );
  });
}

/** Everything there is to study, with the decks that have something due. `place` tells its room apart from the one on another page. */
export function DueDecks({ name, apps, place = "flashcards" }: { name: string; apps: StudyRef[]; place?: string }) {
  const [told, setTold] = useState<Record<string, Told>>({});
  const [hear] = useState(() => (id: string, what: Told) => setTold((all) => ({ ...all, [id]: what })));
  const all = Object.values(told), due = all.reduce((n, t) => n + t.due, 0), ready = all.length === apps.length && all.every((t) => t.ready);
  const { box, room } = useSectionRoom<HTMLUListElement>(place, ready);
  return (
    <Card title={name} style={due || (!ready && room) ? { paddingBottom: 8 } : ALONE} aside={<Action after={ICON.forward} href="/cards">{due > 0 ? together(`${due.toLocaleString("en")} due`) : ready ? "Nothing\u00a0due" : "All\u00a0decks"}</Action>}>
      <ul ref={box} className="rows first-plain" style={{ marginTop: -4, minHeight: ready ? undefined : room }}>{apps.map((app) => <DueIn key={app.id} app={app} onTold={hear} />)}</ul>
    </Card>
  );
}
