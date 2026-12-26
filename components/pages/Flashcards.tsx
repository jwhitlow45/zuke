"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { dueDecks } from "@/lib/deckTree";
import { KINDS, total } from "@/lib/due";
import { plural, together } from "@/lib/format";
import type { StudyDue, StudyRef } from "@/lib/study";
import { C } from "@/lib/theme";
import { api } from "../api";
import { allowSounds } from "../cardSounds";
import { DeckLines } from "../DeckLines";
import { Icon, ICON } from "../Icon";
import { Filling, Quiet } from "../Lively";
import { putDeckAway } from "../places";
import { Action } from "../Tools";
import { Card, Chevron, Facts, Notice, PageTitle } from "../ui";

/** While an app gets what was done on other devices, what is due can still change. */
const LOOK_AGAIN_MS = 2000;
/** Coming back to the page after this long, it is looked up again. */
const OLD_MS = 60_000;

const SETUP = "https://github.com/jwhitlow45/zuke#anki-without-a-computer";

/** One app, which says by itself what is due. Some take a while to, and those that are quicker need not wait. */
function App({ app, alone }: { app: StudyRef; alone: boolean }) {
  const [now, setNow] = useState<StudyDue | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const load = useCallback(() => api<StudyDue>(`study/${app.id}`).then((r) => { setNow(r); setFailed(null); }, (err: Error) => setFailed(err.message)), [app.id]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!now?.syncing) return;
    const again = setTimeout(() => void load(), LOOK_AGAIN_MS);
    return () => clearTimeout(again);
  }, [now, load]);
  useEffect(() => {
    let hidden = 0;
    const change = () => { if (document.hidden) hidden = Date.now(); else if (Date.now() - hidden > OLD_MS) void load(); };
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, [load]);

  const decks = now?.decks ?? [], due = dueDecks(decks), error = failed ?? now?.error;
  // That there is nothing in the lessons or the reviews of WaniKani goes without saying.
  const rest = app.type === "wanikani" ? 0 : decks.filter((d) => total(d) === 0).length;
  const sum = decks.filter((d) => !decks.some((o) => d.name.startsWith(`${o.name}::`))).reduce((n, d) => n + total(d), 0);
  const columns = `30px minmax(0, 1fr)${now?.open ? "" : " auto"}`;
  return (
    <Card title={app.name} aside={now?.syncing ? <span role="status" style={{ fontSize: 14, color: C.muted }}>Syncing</span> : sum > 0 && <span style={{ fontSize: 14, color: C.muted }}>{together(`${sum.toLocaleString("en")} due`)}</span>} style={due.length ? { paddingBottom: 8 } : undefined}>
      {error ? <Notice tone="error">{error}{now?.setup && <> <a href={SETUP} target="_blank" rel="noreferrer">Set{"\u00a0"}it{"\u00a0"}up</a></>}</Notice>
        : !now ? <Filling size={56} label={`Asking ${app.name}`} />
        : due.length === 0 ? (now.syncing ? <Filling size={56} label={`Syncing ${app.name}`} /> : <Quiet full>{alone ? "Nothing left to study today." : "Nothing left here today."}</Quiet>) : (
        <>
          <ul className="rows decks">
            {due.map(({ deck, label, branch }) => {
              const what = (
                <>
                  <span className="deck-mark"><Icon d={ICON.deck} size={17} /></span>
                  <Facts name={<strong style={{ fontWeight: 600 }}>{label}</strong>} facts={KINDS.filter(([kind]) => deck[kind] > 0).map(([kind, name]) => together(`${deck[kind].toLocaleString("en")} ${name}`)).join("\u00a0\u00b7 ")} />
                </>
              );
              return (
                <li key={deck.id} style={{ "--level": branch.depth } as CSSProperties}>
                  <DeckLines branch={branch} />
                  {now.open ? <div className="row-button" style={{ gridTemplateColumns: columns, gap: 10, alignItems: "center" }}>{what}</div>
                    : <Link href={`/cards?${new URLSearchParams({ c: app.id, deck: deck.id })}`} onClick={allowSounds} className="row-button tap-row" style={{ gridTemplateColumns: columns, gap: 10, alignItems: "center", textDecoration: "none" }}>{what}<Chevron /></Link>}
                </li>
              );
            })}
            {rest > 0 && <li className="decks-rest">Nothing due in {plural(rest, "other deck")}</li>}
          </ul>
          {now.open && <div className="actions"><Action after={ICON.away} href={now.open} target="_blank" rel="noreferrer">Study in {app.name}</Action></div>}
        </>
      )}
    </Card>
  );
}

/** What there is to study today in every connected app that says so. */
export function Flashcards({ apps }: { apps: StudyRef[] }) {
  useEffect(putDeckAway, []);
  return (
    <>
      <PageTitle back="/watch">Flashcards</PageTitle>
      <div className="columns">
        {apps.length ? apps.map((app) => <App key={app.id} app={app} alone={apps.length === 1} />)
          : <Card><Quiet>Connect Anki, jpdb, or WaniKani in <Link href="/sources">Sources</Link> to study their cards{"\u00a0"}here.</Quiet></Card>}
      </div>
    </>
  );
}
