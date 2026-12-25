"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import type { ConnectionView } from "@/lib/connections";
import type { DeckView } from "@/lib/decks";
import { branches, type Branch } from "@/lib/deckTree";
import { plural, together } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { AUTOMATIC } from "@/lib/sources/types";
import { C } from "@/lib/theme";
import { voicesOf, type VoiceState, type VoiceView } from "@/lib/voiceCounts";
import { api } from "../api";
import { Icon, ICON } from "../Icon";
import { LanguageSelect } from "../LanguageSelect";
import { Filling, Quiet, Soon } from "../Lively";
import { Action, Actions, OpenRow, Pick, RemoveTool, Tool } from "../Tools";
import { Card, Field, Notice, RowMark } from "../ui";
import { Unfold } from "../Unfold";
import { useAction } from "../useAction";
import { useFocusFirst } from "../useFocusFirst";

/** Anki puts one deck inside another by the name alone. */
const leafOf = (name: string) => name.split("::").at(-1)!;

const NESTING = <>Japanese::Verbs puts Verbs inside{"\u00a0"}Japanese.</>;

/** What deleting does differs in each app, and none of them ask again. */
function consequence(type: string, deck: DeckView, inside: number): string {
  if (type === "mochi") return `It moves to the trash in Mochi, where it can be restored.${kept(deck)}`;
  if (type === "jpdb") return `jpdb deletes the deck and its list of ${plural(deck.cards ?? 0, "word")}. This cannot be undone.${kept(deck)}`;
  const cards = deck.cards === 0 ? "The deck" : `The deck${inside ? `, the ${plural(inside, "deck")} inside it,` : ""} and ${plural(deck.cards ?? 0, "card")} with all their reviews`;
  return `${cards} will be deleted from Anki on every device. This cannot be undone. ${deck.words ? `Logged time and ${savedIn(deck)}` : "Logged time stays."}`;
}

const savedIn = (deck: DeckView) => `${deck.words === 1 ? "the deck's saved word" : `the deck's ${plural(deck.words, "saved word")}`} stay in\u00a0Zuke.`;
const kept = (deck: DeckView) => (deck.words ? ` ${deck.words === 1 ? "Its saved word stays" : `Its ${plural(deck.words, "saved word")} stay`} in\u00a0Zuke.` : "");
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

/** Recordings of people saying the words, on the cards that are in the deck already. Off, the ones on them stay until they are taken off. */
function Voices({ deck, voices, onChange }: { deck: DeckView; voices: VoiceView; onChange: (action: "voices" | "remove-voices", body: object) => Promise<void> }) {
  const { error, run } = useAction();
  // The switch goes where it was put at once, and not only after Anki answered.
  const [turned, setTurned] = useState<boolean | null>(null);
  const on = turned ?? voices.on, all = voices.on && !voices.looking ? voices.cards : deck.cards;
  const turn = async (to: boolean) => { setTurned(to); await run(() => onChange("voices", { on: to })); setTurned(null); };
  return (
    <>
      <label className="panel-line">
        {/* On a narrow screen the count wraps first, and the name only after that. */}
        <span style={{ flex: "0 1 auto" }}>Voice recordings</span>
        <span className="picked" style={{ flex: "0 1000 auto", minWidth: "min-content", gap: 10, marginRight: 0 }}>
          {on && all !== null && <span role="status" style={{ textAlign: "end", lineHeight: 1.2 }}>{together(`${voices.on ? voices.done.toLocaleString("en") : 0} of`)} {together(plural(all, "card"))}</span>}
          <input type="checkbox" role="switch" className="switch" checked={on} disabled={turned !== null} onChange={(e) => void turn(e.target.checked)} />
        </span>
      </label>
      {!on && !voices.on && voices.ours > 0 && (
        <div className="panel-line">
          <span style={{ color: C.muted }}>Still on {together(plural(voices.ours, "card"))}</span>
          {voices.busy ? null : <span className="tools"><RemoveTool of="Voice recordings" onRemove={() => void run(() => onChange("remove-voices", {}))} /></span>}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </>
  );
}

/** Whether cards made from now on get the sentence as it was said in the video. */
function VideoAudio({ on: set, onChange }: { on: boolean; onChange: (on: boolean) => Promise<void> }) {
  const { error, run } = useAction();
  const [turned, setTurned] = useState<boolean | null>(null);
  const [changed, setChanged] = useState(false);
  const turn = async (to: boolean) => { setTurned(to); setChanged(true); await run(() => onChange(to)); setTurned(null); };
  return (
    <div style={{ marginBlock: 0 }}>
      <label className="panel-line"><span style={{ flex: "0 1 auto" }}>Audio from videos</span><input type="checkbox" role="switch" className="switch" checked={turned ?? set} disabled={turned !== null} onChange={(e) => void turn(e.target.checked)} /></label>
      <Unfold open={changed && turned === null && !error}><p role="status" style={{ paddingBottom: 12, marginTop: -4, fontSize: 14, color: C.muted }}>Cards already made stay as they{"\u00a0"}are.</p></Unfold>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

function Row({ connection: c, deck, branch: { depth, through, parent }, inside, languages, voices, onChange, onVoices }: {
  connection: ConnectionView; deck: DeckView; branch: Branch; inside: number; languages: string[]; voices: VoiceView | null; onChange: Change; onVoices: (action: string, body: object) => Promise<void>;
}) {
  const anki = c.type === "anki";
  const [open, setOpen] = useState(false);
  const [doing, setDoing] = useState<"rename" | "delete" | "why" | null>(null);
  const { busy, error, run } = useAction();
  const facts = [
    // An open row says the rest underneath. One that follows the deck around it needs no saying at all.
    deck.language && !deck.follows && !open && together(`Counts as ${languageName(deck.language)}`),
    deck.cards !== null && `${plural(deck.cards, anki ? "card" : "word")}${deck.due ? together(`, ${deck.due.toLocaleString("en")} due`) : ""}`,
    deck.words > 0 && !open && plural(deck.words, "saved word"),
  ].filter(Boolean);
  /** What a change to it means for reviews from before, said only once somebody makes one. */
  const [recounted, setRecounted] = useState(false);
  const count = (language: string) => {
    setRecounted(true);
    const { [deck.id]: _, ...others } = (c.config.decks as Record<string, string> | undefined) ?? {};
    return run(() => onChange(`connections/${c.id}`, { config: { decks: language ? { ...others, [deck.id]: language } : others } }, "PATCH"));
  };
  const head = (
    <>
      {/* The deck that saved words go to carries the mark they are saved with. */}
      <span className="deck-mark" data-on={deck.saved || undefined} role={deck.saved ? "img" : undefined} aria-label={deck.saved ? "Saved words go here" : undefined} title={deck.saved ? "Saved words go here" : undefined}><Icon d={deck.saved ? ICON.save : ICON.deck} size={17} /></span>
      <span style={{ minWidth: 0 }}>
        <span className={open ? undefined : "one-line"} style={{ display: "block", fontWeight: 600, overflowWrap: "anywhere" }}>{leafOf(deck.name)}</span>
        {facts.length > 0 && <span style={{ display: "block", fontSize: 13, color: C.muted }}>{facts.join("\u00a0\u00b7 ")}</span>}
      </span>
      {(!deck.builtIn || anki) && <RowMark d={ICON.more} />}
    </>
  );
  const inset = { "--level": depth } as CSSProperties;
  const lines = (
    <>
      {through.map((level) => <span key={level} className="deck-line" aria-hidden style={{ "--level": level } as CSSProperties} />)}
      {depth > 0 && <span className="deck-line bend" aria-hidden style={{ "--level": depth - 1 } as CSSProperties} />}
      {parent && <span className="deck-line down" aria-hidden />}
    </>
  );
  const columns = "30px minmax(0, 1fr) auto";
  // Nothing about the app's own decks can be changed, except in Anki what they count as.
  if (deck.builtIn && !anki) return <li style={inset}>{lines}<div className="row-button" style={{ gridTemplateColumns: columns, gap: 10, alignItems: "center" }}>{head}</div></li>;
  const same = deck.follows && `Same as ${leafOf(deck.follows)}`;
  return (
    <OpenRow open={open} onToggle={() => { setOpen(!open); setDoing(null); }} columns={columns} style={inset} behind={lines} head={head}>
      <div className="panel">
        {error && <Notice tone="error">{error}</Notice>}
        {doing === "rename" ? (
          <NameForm anki={anki} start={deck.name} action="Rename" onSave={(name) => onChange(`decks/${c.id}/rename`, { deck: deck.id, name })} onDone={() => setDoing(null)} />
        ) : doing === "delete" ? (
          // Asked in words rather than with a second tap, because in most apps nothing brings a deck back.
          <div style={{ display: "grid", gap: 10 }}>
            <p role="alert" style={{ fontSize: 15, color: C.danger, textWrap: "pretty" }}>{consequence(c.type, deck, inside)}</p>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="button small danger" disabled={busy} onClick={() => run(() => onChange(`decks/${c.id}/remove`, { deck: deck.id }))}>{busy ? "Deleting" : "Delete deck"}</button>
              <button type="button" className="button small quiet" disabled={busy} onClick={() => setDoing(null)}>Keep</button>
            </div>
          </div>
        ) : (
          <>
            {anki && (
              <div style={{ marginBlock: 0 }}>
                <Pick label="Counts as" value={same || (deck.language ? languageName(deck.language) : "Not counted")}>
                  <LanguageSelect className="" mine={languages} disabled={busy} extra={[{ value: "", label: same || "Not counted" }]} value={deck.follows ? "" : (deck.language ?? "")} onChange={(e) => void count(e.target.value)} />
                </Pick>
                <Unfold open={recounted && !busy}><p role="status" style={{ paddingBottom: 12, marginTop: -4, fontSize: 14, color: C.muted }}>{deck.language ? <>Past reviews count{"\u00a0"}too.</> : <>Time already logged still{"\u00a0"}counts.</>}</p></Unfold>
              </div>
            )}
            {deck.words > 0 && <Link className="panel-line" href={wordsIn(c, deck)}><span>Saved words</span><span className="picked">{deck.words.toLocaleString("en")}<Icon d={ICON.forward} size={16} weight={2.4} /></span></Link>}
            {deck.audio !== null && <VideoAudio on={deck.audio} onChange={(on) => onChange(`decks/${c.id}/audio`, { deck: deck.id, on })} />}
            {voices && <Voices deck={deck} voices={voices} onChange={(action, body) => onVoices(action, { deck: deck.id, ...body })} />}
            {!deck.builtIn && (
              // Faded rather than gone, so that tapping it can say why.
              <Actions tools={<Tool name="Delete" icon={ICON.trash} className="remove" aria-disabled={deck.needed || undefined} onClick={() => setDoing(deck.needed && doing === "why" ? null : deck.needed ? "why" : "delete")} />}>
                <Action icon={ICON.edit} onClick={() => setDoing("rename")}>Rename</Action>
              </Actions>
            )}
            {doing === "why" && <p role="status" style={{ fontSize: 14, color: C.muted, textWrap: "pretty" }}>Saved words go here, so it cannot be{"\u00a0"}deleted.</p>}
          </>
        )}
      </div>
    </OpenRow>
  );
}

/** How often the number of cards with a recording is brought up to date while it still changes. */
const COUNT_MS = 4000;

function Shelf({ connection: c, languages, alone }: { connection: ConnectionView; languages: string[]; alone: boolean }) {
  const router = useRouter();
  const [decks, setDecks] = useState<DeckView[] | null>(null);
  const [voices, setVoices] = useState<VoiceState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const { busy, error, run } = useAction();
  const load = useCallback(() => api<{ decks: DeckView[]; voices: VoiceState | null }>(`decks/${c.id}`).then((r) => { setDecks(r.decks); setVoices(r.voices); setProblem(null); }, (err: Error) => setProblem(err.message)), [c.id]);
  useEffect(() => void load(), [load]);
  const change: Change = async (path, body, method = "POST") => {
    await api(path, { method, body });
    // What the page knows about the connection changes too, such as which deck counts as what.
    router.refresh();
    await load();
  };
  const wordDeck = String(c.config.wordDeck ?? "");
  const anki = c.type === "anki";
  // Counted again from what Zuke has stored, so the app with the decks is not asked each time.
  const count = useCallback(() => api<{ voices: VoiceState | null }>(`decks/${c.id}/voices`).then((r) => setVoices(r.voices)), [c.id]);
  const changeVoices = async (action: string, body: object) => { await api(`decks/${c.id}/${action}`, { body }); await count(); };
  const keyed = decks?.map((d) => ({ name: d.name, key: d.key ?? d.id })) ?? [];
  const spoken = decks?.map((d, i) => (voices && d.voices ? voicesOf(keyed[i]!, keyed, voices, anki) : null)) ?? [];
  const busyVoices = spoken.some((v) => v?.busy);
  useEffect(() => {
    if (!busyVoices) return;
    const again = setInterval(() => { if (!document.hidden) count().catch(() => {}); }, COUNT_MS);
    return () => clearInterval(again);
  }, [busyVoices, count]);
  const known = wordDeck === "" || (anki && wordDeck === AUTOMATIC) || decks?.some((d) => d.id === wordDeck);
  // Only Anki puts decks inside others. Two colons in another app are a part of the name.
  const tree = decks ? (anki ? branches(decks.map((d) => d.name)) : decks.map(() => ({ depth: 0, through: [], parent: false }))) : [];
  return (
    <Card style={{ paddingBottom: decks?.length ? 8 : 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 40 }}>
        <h2 style={{ fontSize: 17, flex: 1, minWidth: 0 }} className="one-line">{c.mine || alone ? c.name : `${c.name}, ${c.username}`}</h2>
        {decks && !adding && <Action icon={ICON.plus} onClick={() => setAdding(true)}>New deck</Action>}
      </div>
      {!decks && !problem && <Soon><Filling size={56} label={`Asking ${c.name}`} /></Soon>}
      {problem && (
        <div style={{ display: "grid", gap: 10, justifyItems: "start", marginTop: 8 }}>
          <Notice tone="error">{problem}</Notice>
          <Action icon={ICON.again} disabled={busy} onClick={() => run(load)}>Try again</Action>
        </div>
      )}
      {decks && !problem && (
        <>
          {adding && <div style={{ margin: "4px 0 14px" }}><NameForm anki={anki} action="Create" languages={anki ? languages : []} around={(name) => decks.filter((d) => d.language && name.startsWith(`${d.name}::`)).at(-1)?.language ?? null} onSave={(name, language) => change(`decks/${c.id}/create`, { name, language })} onDone={() => setAdding(false)} /></div>}
          <div className="panel" style={{ marginBottom: 6 }}>
            <Pick label="Saved words go to" value={wordDeck === "" ? "No deck" : anki && wordDeck === AUTOMATIC ? "A deck per language" : (decks.find((d) => d.id === wordDeck)?.name ?? (anki ? wordDeck : "A deck that is gone"))}>
              <select disabled={busy} value={wordDeck} onChange={(e) => { const to = e.target.value; void run(() => change(`connections/${c.id}`, { config: { wordDeck: to } }, "PATCH")); }}>
                <option value="">No deck</option>
                {anki && <option value={AUTOMATIC}>A{"\u00a0"}deck per language</option>}
                {!known && <option value={wordDeck}>{anki ? wordDeck : "A deck that is gone"}</option>}
                {decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Pick>
          </div>
          {error && <div style={{ marginBottom: 10 }}><Notice tone="error">{error}</Notice></div>}
          <ul className="rows first-plain decks">{decks.map((d, i) => <Row key={d.id} connection={c} deck={d} branch={tree[i]!} inside={anki ? decks.filter((o) => o.name.startsWith(`${d.name}::`)).length : 0} languages={languages} voices={spoken[i] ?? null} onChange={change} onVoices={changeVoices} />)}</ul>
        </>
      )}
    </Card>
  );
}

/** The decks in every connected flash card app. Each app answers for itself, so one that is closed does not hide the others. */
export function Decks({ connections, languages }: { connections: ConnectionView[]; languages: string[] }) {
  if (connections.length === 0) return <Card><Quiet>Connect Anki, jpdb, or{"\u00a0"}Mochi in <Link href="/sources">Sources</Link> to see their decks{"\u00a0"}here.</Quiet></Card>;
  return <div className="columns">{connections.map((c) => <Shelf key={c.id} connection={c} languages={languages} alone={connections.length === 1} />)}</div>;
}
