"use client";

import Link from "next/link";
import { useEffect, useState, type CSSProperties } from "react";
import type { ShownGroup } from "@/lib/deckGroups";
import { plural, together } from "@/lib/format";
import type { StudyDeck } from "@/lib/sources/types";
import type { StudyDecks, StudyRef } from "@/lib/study";
import { C } from "@/lib/theme";
import { DeckRow, dueIn } from "../DeckRow";
import { DecksEdit } from "../DecksEdit";
import { ICON } from "../Icon";
import { Filling, Quiet, Tiny } from "../Lively";
import { putDeckAway } from "../places";
import { Action, Tool } from "../Tools";
import { Card, Notice, PageTitle } from "../ui";
import { isDone, useDue, type Told } from "../useDue";
import { useLayout } from "../useLayout";
import { useSectionRoom } from "../useSectionRoom";

const SETUP = "https://github.com/jwhitlow45/zuke/blob/main/docs/flashcards.md#anki-without-a-computer";

type Group = ShownGroup<StudyRef, StudyDeck>;
type AllTold = Record<string, Told>;

/** Whether it has anything to show. What an app cannot say goes into its own group, and so does that it has no decks. */
const isThere = ({ app, decks, waits }: Group, told: AllTold) => decks.length > 0 || waits.length > 0 || (app !== null && isDone(told[app.id]) && !told[app.id]!.now?.decks.length);

function GroupCard({ group: { app, name, decks, waits }, told }: { group: Group; told: AllTold }) {
  const own = app && told[app.id], error = own?.error, due = dueIn(decks);
  const waiting = waits.filter((a) => !told[a.id]?.error), syncing = [...decks.map((d) => d.app), ...waiting].some((a) => told[a.id] && !isDone(told[a.id]));
  const asks = waiting[0] && `${told[waiting[0].id] ? "Syncing" : "Asking"} ${waiting[0].name}`;
  const quiet = { display: "inline-flex", alignItems: "center", gap: 4, fontSize: 14, color: C.muted };
  return (
    <Card title={name} aside={syncing ? <span role="status" style={quiet}>Syncing</span> : decks.length > 0 && <span style={quiet}>{asks ?? (due > 0 ? together(`${due.toLocaleString("en")} due`) : <>Nothing{"\u00a0"}due<Tiny size={18} share={1} /></>)}</span>} style={decks.length ? { paddingBottom: 8 } : undefined}>
      {error && <Notice tone="error">{name !== app!.name && `${app!.name}: `}{error}{own.now?.setup && <> <a href={SETUP} target="_blank" rel="noreferrer">Set{"\u00a0"}it{"\u00a0"}up</a></>}</Notice>}
      {decks.length > 0 ? <ul className="rows decks">{decks.map((d) => <li key={d.ref} style={{ "--level": d.branch.depth } as CSSProperties}><DeckRow of={d} open={told[d.app.id]!.now!.open} /></li>)}</ul>
        : asks ? <Filling size={56} label={asks} /> : !error && <Quiet>No decks{"\u00a0"}yet.</Quiet>}
    </Card>
  );
}

/** The decks of every connected app that can say what is due in them. */
export function Flashcards({ cards: { apps, groups }, words }: { cards: StudyDecks; words: number }) {
  useEffect(putDeckAway, []);
  const [editing, setEditing] = useState(false);
  const { layout, change, problem } = useLayout("decks", groups);
  const { told, decks, arranged } = useDue({ apps, groups: layout }), shown = arranged.groups.filter((g) => isThere(g, told));
  // As tall as it was from the start, so that the way back from a deck leads to where it was in the list.
  const ready = !editing && apps.every((app) => isDone(told[app.id])), { box, room } = useSectionRoom<HTMLDivElement>("decks", ready);
  return (
    <>
      <PageTitle back="/watch" aside={
        <span className="library-links">
          {words > 0 && !editing && <Action icon={ICON.words} href="/words?from=cards">{plural(words, "word")}</Action>}
          {apps.length > 0 && <span className="tools title-tools"><Tool name={editing ? "Done" : "Edit groups"} icon={editing ? ICON.check : ICON.edit} aria-pressed={editing} onClick={() => setEditing(!editing)} /></span>}
        </span>
      }>Flashcards</PageTitle>
      {editing ? (
        <>
          {problem && <div style={{ marginBottom: 12 }}><Notice tone="error">{problem}</Notice></div>}
          <DecksEdit arranged={arranged} layout={layout} apps={apps} decks={decks} onChange={change} />
        </>
      ) : (
        <div ref={box} className="columns" style={{ alignContent: "start", minHeight: ready ? undefined : room }}>
          {shown.map((g) => <GroupCard key={g.id} group={g} told={told} />)}
          {!shown.length && <Card><Quiet>{apps.length ? "No decks on this\u00a0page." : <>Connect Anki, jpdb, or WaniKani in <Link href="/sources">Sources</Link> to study their cards{"\u00a0"}here.</>}</Quiet></Card>}
        </div>
      )}
    </>
  );
}
