"use client";

import Link from "next/link";
import { useEffect, type CSSProperties } from "react";
import { branches, leafOf } from "@/lib/deckTree";
import { KINDS, total } from "@/lib/due";
import { plural, together } from "@/lib/format";
import type { StudyRef } from "@/lib/study";
import { C } from "@/lib/theme";
import { allowSounds } from "../cardSounds";
import { deckOptions } from "../deckOptions";
import { DeckLines } from "../DeckLines";
import { Icon, ICON } from "../Icon";
import { Filling, Quiet, Tiny } from "../Lively";
import { putDeckAway } from "../places";
import { SwipeRow } from "../SwipeRow";
import { Action } from "../Tools";
import { Card, Chevron, Facts, Notice, PageTitle } from "../ui";
import { useDue } from "../useDue";

const SETUP = "https://github.com/jwhitlow45/zuke/blob/main/docs/flashcards.md#anki-without-a-computer";

/** One app, which says by itself what is due. */
function App({ app }: { app: StudyRef }) {
  const { now, error } = useDue(app.id);
  const decks = now?.decks ?? [], tree = branches(decks.map((d) => d.name));
  const sum = decks.filter((d) => !decks.some((o) => d.name.startsWith(`${o.name}::`))).reduce((n, d) => n + total(d), 0);
  const columns = `30px minmax(0, 1fr)${now?.open ? "" : " auto"}`;
  const quiet = { display: "inline-flex", alignItems: "center", gap: 4, fontSize: 14, color: C.muted };
  return (
    <Card title={app.name} aside={now?.syncing ? <span role="status" style={quiet}>Syncing</span> : decks.length > 0 && <span style={quiet}>{sum > 0 ? together(`${sum.toLocaleString("en")} due`) : <>Nothing{"\u00a0"}due<Tiny size={18} share={1} /></>}</span>} style={decks.length ? { paddingBottom: 8 } : undefined}>
      {error ? <Notice tone="error">{error}{now?.setup && <> <a href={SETUP} target="_blank" rel="noreferrer">Set{"\u00a0"}it{"\u00a0"}up</a></>}</Notice>
        : !now ? <Filling size={56} label={`Asking ${app.name}`} />
        : decks.length === 0 ? (now.syncing ? <Filling size={56} label={`Syncing ${app.name}`} /> : <Quiet>No decks{"\u00a0"}yet.</Quiet>) : (
        <>
          <ul className="rows decks">
            {decks.map((deck, i) => {
              const branch = tree[i]!, due = total(deck) > 0;
              const what = (
                <>
                  <span className="deck-mark" data-on={due || undefined}><Icon d={ICON.deck} size={17} /></span>
                  <Facts
                    name={<span style={due ? { fontWeight: 600 } : { color: C.muted }}>{leafOf(deck.name)}{!due && <span className="sr-only">, nothing due</span>}</span>}
                    facts={KINDS.filter(([kind]) => deck[kind] > 0).map(([kind, name]) => together(`${deck[kind].toLocaleString("en")} ${name}`)).join("\u00a0\u00b7 ")}
                  />
                </>
              );
              return (
                <li key={deck.id} style={{ "--level": branch.depth } as CSSProperties}>
                  <SwipeRow options={deckOptions(app, deck, now.open !== null)}>
                    <DeckLines branch={branch} />
                    {now.open ? <div className="row-button" style={{ gridTemplateColumns: columns, gap: 10, alignItems: "center" }}>{what}</div>
                      : <Link href={`/cards?${new URLSearchParams({ c: app.id, deck: deck.id })}`} onClick={allowSounds} className="row-button tap-row" style={{ gridTemplateColumns: columns, gap: 10, alignItems: "center", textDecoration: "none" }}>{what}<Chevron /></Link>}
                  </SwipeRow>
                </li>
              );
            })}
          </ul>
          {now.open && <div className="actions"><Action after={ICON.away} href={now.open} target="_blank" rel="noreferrer">Study in {app.name}</Action></div>}
        </>
      )}
    </Card>
  );
}

/** The decks of every connected app that can say what is due in them. */
export function Flashcards({ apps, words }: { apps: StudyRef[]; words: number }) {
  useEffect(putDeckAway, []);
  return (
    <>
      <PageTitle back="/watch" aside={words > 0 && <Action icon={ICON.words} href="/words?from=cards">{plural(words, "word")}</Action>}>Flashcards</PageTitle>
      <div className="columns">
        {apps.length ? apps.map((app) => <App key={app.id} app={app} />)
          : <Card><Quiet>Connect Anki, jpdb, or WaniKani in <Link href="/sources">Sources</Link> to study their cards{"\u00a0"}here.</Quiet></Card>}
      </div>
    </>
  );
}
