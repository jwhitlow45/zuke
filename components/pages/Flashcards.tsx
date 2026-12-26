"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { dueDecks } from "@/lib/deckTree";
import { plural, together } from "@/lib/format";
import type { StudyApp } from "@/lib/study";
import { C } from "@/lib/theme";
import { api } from "../api";
import { allowSounds } from "../cardSounds";
import { DeckLines } from "../DeckLines";
import { Icon, ICON } from "../Icon";
import { Filling, Quiet, Soon } from "../Lively";
import { putDeckAway } from "../places";
import { Card, Chevron, Facts, Notice, PageTitle } from "../ui";
import { KINDS, total } from "./Study";

/** While an app gets what was done on other devices, what is due can still change. */
const LOOK_AGAIN_MS = 2000;
/** Coming back to the page after this long, it is looked up again. */
const OLD_MS = 60_000;

const SETUP = "https://github.com/jwhitlow45/zuke#anki-without-a-computer";

function App({ app, alone }: { app: StudyApp; alone: boolean }) {
  const due = dueDecks(app.decks), rest = app.decks.filter((d) => total(d) === 0).length;
  const sum = app.decks.filter((d) => !app.decks.some((o) => d.name.startsWith(`${o.name}::`))).reduce((n, d) => n + total(d), 0);
  return (
    <Card title={app.name} aside={app.syncing ? <span role="status" style={{ fontSize: 14, color: C.muted }}>Syncing</span> : sum > 0 && <span style={{ fontSize: 14, color: C.muted }}>{together(`${sum.toLocaleString("en")} due`)}</span>} style={due.length ? { paddingBottom: 8 } : undefined}>
      {app.error ? <Notice tone="error">{app.error}{app.setup && <> <a href={SETUP} target="_blank" rel="noreferrer">Set{"\u00a0"}it{"\u00a0"}up</a></>}</Notice> : due.length === 0 ? (
        app.syncing ? <Filling size={56} label={`Syncing ${app.name}`} /> : <Quiet full>{alone ? "Nothing left to study today." : "Nothing left here today."}</Quiet>
      ) : (
        <ul className="rows decks">
          {due.map(({ deck, label, branch }) => (
            <li key={deck.id} style={{ "--level": branch.depth } as CSSProperties}>
              <DeckLines branch={branch} />
              <Link href={`/cards?${new URLSearchParams({ c: app.id, deck: deck.id })}`} onClick={allowSounds} className="row-button tap-row" style={{ gridTemplateColumns: "30px minmax(0, 1fr) auto", gap: 10, alignItems: "center", textDecoration: "none" }}>
                <span className="deck-mark"><Icon d={ICON.deck} size={17} /></span>
                <Facts name={<strong style={{ fontWeight: 600 }}>{label}</strong>} facts={KINDS.filter(([kind]) => deck[kind] > 0).map(([kind, name]) => together(`${deck[kind].toLocaleString("en")} ${name}`)).join("\u00a0\u00b7 ")} />
                <Chevron />
              </Link>
            </li>
          ))}
          {rest > 0 && <li className="decks-rest">Nothing due in {plural(rest, "other deck")}</li>}
        </ul>
      )}
    </Card>
  );
}

/** What there is to study today in every connected app that lets Zuke ask. */
export function Flashcards({ connected }: { connected: boolean }) {
  const [apps, setApps] = useState<StudyApp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api<{ apps: StudyApp[] }>("study").then((r) => { setApps(r.apps); setError(null); }, (err: Error) => setError(err.message)), []);
  useEffect(() => { putDeckAway(); if (connected) void load(); }, [connected, load]);
  useEffect(() => {
    if (!apps?.some((a) => a.syncing)) return;
    const again = setTimeout(() => void load(), LOOK_AGAIN_MS);
    return () => clearTimeout(again);
  }, [apps, load]);
  useEffect(() => {
    let hidden = 0;
    const change = () => { if (document.hidden) hidden = Date.now(); else if (connected && Date.now() - hidden > OLD_MS) void load(); };
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, [connected, load]);
  return (
    <>
      <PageTitle back="/watch">Flashcards</PageTitle>
      <div className="columns">
        {error && <Notice tone="error">{error}</Notice>}
        {!connected ? <Card><Quiet>Connect Anki or WaniKani in <Link href="/sources">Sources</Link> to study their cards{"\u00a0"}here.</Quiet></Card>
          : apps ? apps.map((app) => <App key={app.id} app={app} alone={apps.length === 1} />)
            : !error && <Soon><Filling label="Looking at what is due" /></Soon>}
      </div>
    </>
  );
}
