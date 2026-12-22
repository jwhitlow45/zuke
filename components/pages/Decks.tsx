"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { ConnectionView } from "@/lib/connections";
import type { DeckView } from "@/lib/decks";
import { plural, together } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { AUTOMATIC } from "@/lib/sources/types";
import { C } from "@/lib/theme";
import { api } from "../api";
import { Icon, ICON } from "../Icon";
import { LanguageSelect } from "../LanguageSelect";
import { Filling, Quiet, Soon } from "../Lively";
import { Card, Field, Notice } from "../ui";
import { useAction } from "../useAction";
import { useFocusFirst } from "../useFocusFirst";

/** Anki puts one deck inside another by the name alone. */
const leafOf = (name: string) => name.split("::").at(-1)!;

const NESTING = <>Two colons put a deck inside another, as{"\u00a0"}in Japanese::Verbs.</>;

/** What deleting does differs in each app, and none of them ask again. */
function consequence(type: string, deck: DeckView, inside: number): string {
  if (type === "mochi") return `It moves to the trash in Mochi, where it can be restored.${kept(deck)}`;
  if (type === "jpdb") return `jpdb deletes the deck and its list of ${plural(deck.cards ?? 0, "word")}. This cannot be undone.${kept(deck)}`;
  const cards = deck.cards === 0 ? "The deck" : `The deck${inside ? `, the ${plural(inside, "deck")} inside it,` : ""} and ${plural(deck.cards ?? 0, "card")} with all their reviews`;
  return `${cards} will be gone from Anki on every device. This cannot be undone. Time already logged stays.${kept(deck)}`;
}

const kept = (deck: DeckView) => (deck.words ? ` ${deck.words === 1 ? "Its saved word stays" : `Its ${plural(deck.words, "saved word")} stay`} in Zuke, without${"\u00a0"}cards.` : "");
const wordsIn = (c: ConnectionView, deck: DeckView) => `/words?${new URLSearchParams({ c: c.id, deck: deck.id, from: "decks" })}`;

/** `languages` is given for a new deck, whose reviews count from the start as the language it is for. */
function NameForm({ anki, start = "", action, languages = [], around, onSave, onDone }: {
  anki: boolean; start?: string; action: string; languages?: string[];
  /** The language of the deck a name would put this one in. */
  around?: (name: string) => string | null;
  onSave: (name: string, language?: string) => Promise<void>; onDone: () => void;
}) {
  const [name, setName] = useState(start);
  const [chosen, setChosen] = useState<string | null>(null);
  const language = chosen ?? around?.(name) ?? languages[0];
  const { busy, error, run } = useAction();
  const first = useFocusFirst();
  return (
    <form ref={first} style={{ display: "grid", gap: 10 }} onSubmit={(e) => { e.preventDefault(); void run(async () => { await onSave(name, language); onDone(); }); }}>
      <Field label="Name" help={anki ? NESTING : undefined}><input className="field" required maxLength={120} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      {/* Nothing to choose with one language. It can still be changed on the deck itself. */}
      {languages.length > 1 && <Field label="Counts as"><LanguageSelect mine={languages} value={language} onChange={(e) => setChosen(e.target.value)} /></Field>}
      {error && <Notice tone="error">{error}</Notice>}
      <div style={{ display: "flex", gap: 8 }}>
        <button className="button small primary" disabled={busy || !name.trim() || name === start}>{action}</button>
        <button type="button" className="button small quiet" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

type Change = (path: string, body: object, method?: string) => Promise<void>;

function Row({ connection: c, deck, inside, languages, onChange }: { connection: ConnectionView; deck: DeckView; inside: number; languages: string[]; onChange: Change }) {
  const anki = c.type === "anki";
  const [open, setOpen] = useState(false);
  const [doing, setDoing] = useState<"rename" | "delete" | null>(null);
  const { busy, error, run } = useAction();
  const depth = anki ? deck.name.split("::").length - 1 : 0;
  const facts = [
    // One that follows the deck around it needs no saying.
    deck.language && !deck.follows && together(`Counts as ${languageName(deck.language)}`), deck.saved && together("Saved words go here"),
    deck.cards !== null && `${plural(deck.cards, anki ? "card" : "word")}${deck.due ? together(`, ${deck.due.toLocaleString("en")} due`) : ""}`,
    deck.words > 0 && plural(deck.words, "saved word"),
  ].filter(Boolean);
  const count = (language: string) => {
    const { [deck.id]: _, ...others } = (c.config.decks as Record<string, string> | undefined) ?? {};
    return run(() => onChange(`connections/${c.id}`, { config: { decks: language ? { ...others, [deck.id]: language } : others } }, "PATCH"));
  };
  const text = (
    <>
      <span className={open ? undefined : "one-line"} style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{leafOf(deck.name)}</span>
      {facts.length > 0 && <span style={{ fontSize: 14, color: C.muted }}>{facts.join("\u00a0\u00b7 ")}</span>}
    </>
  );
  const box = { width: "100%", border: 0, background: "none", textAlign: "left", padding: "7px 0", display: "grid", lineHeight: 1.4 } as const;
  return (
    <li style={{ borderTop: `1px solid ${C.line}`, paddingLeft: depth * 16 }}>
      {/* Nothing about the app's own decks can be changed, except in Anki what they count as. */}
      {deck.builtIn && !anki ? <div style={box}>{text}</div> : <button type="button" className="tap-row" aria-expanded={open} style={box} onClick={() => { setOpen(!open); setDoing(null); }}>{text}</button>}
      {open && (
        <div style={{ paddingBottom: 12, display: "grid", gap: 10 }}>
          {error && <Notice tone="error">{error}</Notice>}
          {doing === "rename" ? (
            <NameForm anki={anki} start={deck.name} action="Rename" onSave={(name) => onChange(`decks/${c.id}/rename`, { deck: deck.id, name })} onDone={() => setDoing(null)} />
          ) : doing === "delete" ? (
            <>
              <Notice tone="error">{consequence(c.type, deck, inside)}</Notice>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="button small danger" disabled={busy} onClick={() => run(() => onChange(`decks/${c.id}/remove`, { deck: deck.id }))}>{busy ? "Deleting" : "Delete deck"}</button>
                <button type="button" className="button small" disabled={busy} onClick={() => setDoing(null)}>Keep</button>
              </div>
            </>
          ) : (
            <>
              {deck.words > 0 && (
                <div><Link className="button small" href={wordsIn(c, deck)}><Icon d={ICON.words} size={16} />{deck.words === 1 ? "See its saved word" : `See its ${plural(deck.words, "saved word")}`}</Link></div>
              )}
              {anki && (
                <label style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: 12, alignItems: "center" }}>
                  <span style={{ fontSize: 14, fontWeight: 600 }}>Counts as</span>
                  <LanguageSelect mine={languages} disabled={busy} extra={[{ value: "", label: deck.follows ? `Same as ${leafOf(deck.follows)}` : "Not counted" }]} value={deck.follows ? "" : (deck.language ?? "")} onChange={(e) => void count(e.target.value)} />
                </label>
              )}
              {!deck.builtIn && (
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <button type="button" className="button small" onClick={() => setDoing("rename")}><Icon d={ICON.edit} size={16} />Rename</button>
                  {deck.needed ? <span style={{ fontSize: 14, color: C.muted, textWrap: "pretty" }}>Saved words go here, so it cannot be{"\u00a0"}deleted.</span> : <button type="button" className="button small danger" onClick={() => setDoing("delete")}><Icon d={ICON.trash} size={16} />Delete</button>}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

function Shelf({ connection: c, languages, alone }: { connection: ConnectionView; languages: string[]; alone: boolean }) {
  const router = useRouter();
  const [decks, setDecks] = useState<DeckView[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const { busy, error, run } = useAction();
  const load = useCallback(() => api<{ decks: DeckView[] }>(`decks/${c.id}`).then((r) => { setDecks(r.decks); setProblem(null); }, (err: Error) => setProblem(err.message)), [c.id]);
  useEffect(() => void load(), [load]);
  const change: Change = async (path, body, method = "POST") => {
    await api(path, { method, body });
    // What the page knows about the connection changes too, such as which deck counts as what.
    router.refresh();
    await load();
  };
  const wordDeck = String(c.config.wordDeck ?? "");
  const anki = c.type === "anki";
  const known = wordDeck === "" || (anki && wordDeck === AUTOMATIC) || decks?.some((d) => d.id === wordDeck);
  return (
    <Card style={{ paddingBottom: decks?.length ? 8 : 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 40 }}>
        <h2 style={{ fontSize: 17, flex: 1, minWidth: 0 }} className="one-line">{c.mine || alone ? c.name : `${c.name}, ${c.username}`}</h2>
        {decks && !adding && <button type="button" className="button small" onClick={() => setAdding(true)}><Icon d={ICON.plus} size={16} />New deck</button>}
      </div>
      {!decks && !problem && <Soon><Filling size={56} label={`Asking ${c.name}`} /></Soon>}
      {problem && (
        <div style={{ display: "grid", gap: 10, justifyItems: "start", marginTop: 8 }}>
          <Notice tone="error">{problem}</Notice>
          <button type="button" className="button small" disabled={busy} onClick={() => run(load)}>Try again</button>
        </div>
      )}
      {decks && !problem && (
        <>
          {adding && <div style={{ margin: "4px 0 14px" }}><NameForm anki={anki} action="Create" languages={anki ? languages : []} around={(name) => decks.filter((d) => d.language && name.startsWith(`${d.name}::`)).at(-1)?.language ?? null} onSave={(name, language) => change(`decks/${c.id}/create`, { name, language })} onDone={() => setAdding(false)} /></div>}
          <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 40, fontSize: 14 }}>
            <span style={{ flex: "none" }}>Saved words go{"\u00a0"}to</span>
            <span className="plain-select">
              <select aria-label={`Where ${c.name} puts saved words`} disabled={busy} value={wordDeck} onChange={(e) => { const to = e.target.value; void run(() => change(`connections/${c.id}`, { config: { wordDeck: to } }, "PATCH")); }}>
                <option value="">Nowhere</option>
                {anki && <option value={AUTOMATIC}>A{"\u00a0"}deck per language</option>}
                {!known && <option value={wordDeck}>{anki ? wordDeck : "A deck that is gone"}</option>}
                {decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </span>
          </div>
          {error && <div style={{ marginBottom: 10 }}><Notice tone="error">{error}</Notice></div>}
          <ul>{decks.map((d) => <Row key={d.id} connection={c} deck={d} inside={anki ? decks.filter((o) => o.name.startsWith(`${d.name}::`)).length : 0} languages={languages} onChange={change} />)}</ul>
        </>
      )}
    </Card>
  );
}

/** The decks in every connected flash card app. Each app answers for itself, so one that is closed does not hide the others. */
export function Decks({ connections, languages }: { connections: ConnectionView[]; languages: string[] }) {
  if (connections.length === 0) return <Card><Quiet>Connect Anki, jpdb, or{"\u00a0"}Mochi in <Link href="/sources">Sources</Link>, and their decks show up{"\u00a0"}here.</Quiet></Card>;
  return <div className="columns">{connections.map((c) => <Shelf key={c.id} connection={c} languages={languages} alone={connections.length === 1} />)}</div>;
}
