"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { ConnectionView } from "@/lib/connections";
import type { DeckView } from "@/lib/decks";
import { ACCENT_LABELS } from "@/lib/accents";
import { isZukes, ACCENT_CARD_LABELS, ACCENT_CARDS, type AccentCards } from "@/lib/deckAccents";
import type { Choice } from "@/lib/deckChoices";
import { KANA_LABELS } from "@/lib/deckKana";
import { PLAY_LABELS } from "@/lib/deckPlay";
import { branches, leafOf, type Branch } from "@/lib/deckTree";
import { total } from "@/lib/due";
import { plural, together } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { BY_DECK, NESTED, WITH_CARDS } from "@/lib/sources/catalog";
import { UNCOUNTED } from "@/lib/sources/deckLanguages";
import { AUTOMATIC } from "@/lib/sources/types";
import type { StudyDue } from "@/lib/study";
import { C } from "@/lib/theme";
import { voicesOf, type VoiceState, type VoiceView } from "@/lib/voiceCounts";
import { Aloud } from "../Aloud";
import { api } from "../api";
import { allowSounds } from "../cardSounds";
import { DeckLines } from "../DeckLines";
import { Icon, ICON } from "../Icon";
import { LanguageSelect } from "../LanguageSelect";
import { Filling, Quiet, Soon } from "../Lively";
import { Action, Actions, OpenRow, Pick, RemoveTool, Tool } from "../Tools";
import { Card, Field, Notice, RowMark } from "../ui";
import { Unfold } from "../Unfold";
import { useAction } from "../useAction";
import { useFocusFirst } from "../useFocusFirst";

const NESTING = <>Japanese::Verbs puts Verbs inside{"\u00a0"}Japanese.</>;

/** What deleting does differs in each app, and none of them ask again. */
function consequence(type: string, deck: DeckView, inside: number): string {
  if (type === "mochi") return `${inside ? `It and the ${plural(inside, "deck")} inside it move to the trash in Mochi, where they` : "It moves to the trash in Mochi, where it"} can be restored.${kept(deck)}`;
  if (type === "jpdb") return `jpdb deletes the deck and its list of ${plural(deck.cards ?? 0, "word")}. This cannot be undone.${kept(deck)}`;
  if (deck.session) return "The deck will be deleted from Anki on every device. Its cards go back to their own\u00a0decks.";
  const cards = deck.cards === 0 ? `The deck${inside ? ` and the ${plural(inside, "deck")} inside it` : ""}` : `The deck${inside ? `, the ${plural(inside, "deck")} inside it,` : ""} and ${plural(deck.cards ?? 0, "card")} with all their reviews`;
  return `${cards} will be deleted from Anki on every device. This cannot be undone. ${deck.words ? `Logged time and ${savedIn(deck)}` : "Logged time stays."}`;
}

const savedIn = (deck: DeckView) => `${deck.words === 1 ? "the deck's saved word" : `the deck's ${plural(deck.words, "saved word")}`} stay in\u00a0Zuke.`;
const kept = (deck: DeckView) => (deck.words ? ` ${deck.words === 1 ? "Its saved word stays" : `Its ${plural(deck.words, "saved word")} stay`} in\u00a0Zuke.` : "");
const wordsIn = (c: ConnectionView, deck: DeckView) => `/words?${new URLSearchParams({ c: c.id, deck: deck.id, from: "decks" })}`;

/** `languages` is given for a new deck, whose reviews count from the start as the language it is for. */
function NameForm({ nested, start = "", action, languages = [], around, onSave, onDone }: {
  /** Whether the app has decks inside others. */
  nested: boolean; start?: string; action: string; languages?: string[];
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
      <Field label="Name" help={nested ? NESTING : undefined}><input className="field" required maxLength={120} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></Field>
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
function Voices({ deck, voices, japanese, onChange }: { deck: DeckView; voices: VoiceView; /** Whether its words can be Japanese, which have a second source. */ japanese: boolean; onChange: (action: "voices" | "remove-voices", body: object) => Promise<void> }) {
  const { error, run } = useAction();
  // The switch goes where it was put at once, and not only after Anki answered.
  const [turned, setTurned] = useState<boolean | null>(null);
  const on = turned ?? voices.on, all = voices.on && !voices.looking ? voices.cards : deck.cards;
  const turn = async (to: boolean) => { setTurned(to); await run(() => onChange("voices", { on: to })); setTurned(null); };
  return (
    <>
      <label className="panel-line" style={{ paddingBlock: 8 }}>
        {/* On a narrow screen the count wraps first, and the name only after that. */}
        <span style={{ flex: "0 1 auto" }}>Voice recordings<span className="switch-note">{japanese ? <>From the University of{"\u00a0"}Tokyo{"\u00a0"}(OJAD) and Wikimedia{"\u00a0"}Commons.</> : <>From Wikimedia{"\u00a0"}Commons.</>}</span></span>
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
  const turn = async (to: boolean) => { setTurned(to); await run(() => onChange(to)); setTurned(null); };
  return (
    <div style={{ marginBlock: 0 }}>
      <label className="panel-line" style={{ paddingBlock: 8 }}>
        <span style={{ flex: "0 1 auto" }}>Audio from videos<span className="switch-note">Only for words saved from a{"\u00a0"}video. Other cards stay as they{"\u00a0"}are.</span></span>
        <input type="checkbox" role="switch" className="switch" checked={turned ?? set} disabled={turned !== null} onChange={(e) => void turn(e.target.checked)} />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

/** When the cards do something in Zuke, such as play their audio. A deck inside another one follows it, until it is changed itself. */
function When<T extends string>({ label, choice: { own, around }, labels, onChange }: { label: string; choice: Choice<T>; labels: Record<T, string> & { usual: string }; onChange: (when: T | null) => Promise<void> }) {
  const { busy, error, run } = useAction();
  const same = around && `Same as ${leafOf(around.deck)}`;
  // Without a deck around it that says otherwise, as in Anki is what it is anyway.
  const choices = (Object.keys(labels) as T[]).filter((c) => around || c !== "usual");
  return (
    <div style={{ marginBlock: 0 }}>
      <Pick label={label} value={own ? labels[own] : same || labels.usual}>
        <select disabled={busy} value={own ?? ""} onChange={(e) => { const when = e.target.value; void run(() => onChange((when || null) as T | null)); }}>
          <option value="">{same || labels.usual}</option>
          {choices.map((c) => <option key={c} value={c}>{labels[c]}</option>)}
        </select>
      </Pick>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

/** Which cards show how their word is said. A deck with cards of both kinds has more than on and off. */
function Accents({ deck, accents: { kind, cards }, onChange }: { deck: DeckView; accents: NonNullable<DeckView["accents"]>; onChange: (cards: AccentCards) => Promise<void> }) {
  const { busy, error, run } = useAction();
  const [turned, setTurned] = useState<boolean | null>(null);
  const own = isZukes(deck.name), on = own ? "zuke" : "all", off = own ? "none" : "zuke";
  const turn = async (to: boolean) => { setTurned(to); await run(() => onChange(to ? on : off)); setTurned(null); };
  return (
    <div style={{ marginBlock: 0 }}>
      {!own && (deck.saved || deck.words > 0) ? (
        <Pick label={ACCENT_LABELS[kind]} value={ACCENT_CARD_LABELS[cards]}>
          <select disabled={busy} value={cards} onChange={(e) => { const to = e.target.value as AccentCards; void run(() => onChange(to)); }}>{ACCENT_CARDS.map((p) => <option key={p} value={p}>{ACCENT_CARD_LABELS[p]}</option>)}</select>
        </Pick>
      ) : <label className="panel-line"><span style={{ flex: "0 1 auto" }}>{ACCENT_LABELS[kind]}</span><input type="checkbox" role="switch" className="switch" checked={turned ?? (cards === "all" || cards === on)} disabled={turned !== null} onChange={(e) => void turn(e.target.checked)} /></label>}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

function Row({ connection: c, deck, branch, inside, wanted, languages, voices, onChange, onVoices }: {
  connection: ConnectionView; deck: DeckView; branch: Branch; inside: number; /** Whoever came here came for this deck. */ wanted: boolean; languages: string[]; voices: VoiceView | null; onChange: Change; onVoices: (action: string, body: object) => Promise<void>;
}) {
  const nested = NESTED.includes(c.type), byDeck = BY_DECK.includes(c.type) && !deck.session;
  /** What Zuke's own cards page knows the deck by, in the apps that are studied there. */
  const studied = c.type === "jpdb" ? deck.id : c.type === "anki" && c.ankiweb ? deck.key : undefined;
  const [open, setOpen] = useState(wanted);
  const row = useRef<HTMLLIElement>(null);
  // Apps above and below it take a while to say which decks they have, so it is brought back into view until somebody does something.
  useEffect(() => {
    if (!wanted) return;
    const moved = new ResizeObserver(() => row.current?.scrollIntoView({ block: "nearest" })), acts = new AbortController();
    const stop = () => { moved.disconnect(); acts.abort(); };
    moved.observe(row.current!.closest(".columns")!);
    for (const act of ["pointerdown", "wheel", "keydown"]) addEventListener(act, stop, { capture: true, passive: true, signal: acts.signal });
    return stop;
  }, [wanted]);
  const [doing, setDoing] = useState<"rename" | "delete" | "why" | null>(null);
  const { busy, error, run } = useAction();
  const facts = [
    // An open row says the rest underneath. One that follows the deck around it needs no saying at all.
    deck.language && !deck.follows && !open && together(`Counts as ${languageName(deck.language)}`),
    deck.cards !== null && `${plural(deck.cards, c.type === "jpdb" ? "word" : "card")}${deck.due ? together(`, ${deck.due.toLocaleString("en")} due`) : ""}`,
    deck.cards === null && Boolean(deck.due) && together(`${deck.due!.toLocaleString("en")} due`),
    deck.words > 0 && !open && plural(deck.words, "saved word"),
  ].filter(Boolean);
  /** What a change to it means for reviews from before, said only once somebody makes one. */
  const [recounted, setRecounted] = useState(false);
  const count = (language: string) => {
    setRecounted(true);
    const { [deck.id]: _, ...others } = (c.config.decks as Record<string, string> | undefined) ?? {};
    return run(() => onChange(`connections/${c.id}`, { config: { decks: language || !same ? { ...others, [deck.id]: language || UNCOUNTED } : others } }, "PATCH"));
  };
  const head = (
    <>
      {/* The deck that saved words go to carries the mark they are saved with. */}
      <span className="deck-mark" data-on={deck.saved || undefined} role={deck.saved ? "img" : undefined} aria-label={deck.saved ? "Saved words go here" : undefined} title={deck.saved ? "Saved words go here" : undefined}><Icon d={deck.saved ? ICON.save : ICON.deck} size={17} /></span>
      <span style={{ minWidth: 0 }}>
        <span className={open ? undefined : "one-line"} style={{ display: "block", fontWeight: 600, overflowWrap: "anywhere" }}>{leafOf(deck.name)}</span>
        {facts.length > 0 && <span style={{ display: "block", fontSize: 13, color: C.muted }}>{facts.join("\u00a0\u00b7 ")}</span>}
      </span>
      {(!deck.builtIn || byDeck) && <RowMark d={ICON.more} />}
    </>
  );
  const inset = { "--level": branch.depth } as CSSProperties;
  const lines = <DeckLines branch={branch} />;
  const columns = "30px minmax(0, 1fr) auto";
  // Nothing about the app's own decks can be changed, except what they count as.
  if (deck.builtIn && !byDeck) return <li style={inset}>{lines}<div className="row-button" style={{ gridTemplateColumns: columns, gap: 10, alignItems: "center" }}>{head}</div></li>;
  const same = deck.follows && `Same as ${leafOf(deck.follows)}`;
  return (
    <OpenRow ref={row} open={open} onToggle={() => { setOpen(!open); setDoing(null); }} columns={columns} style={inset} behind={lines} head={head}>
      <div className="panel">
        {error && <Notice tone="error">{error}</Notice>}
        {doing === "rename" ? (
          <NameForm nested={nested} start={deck.name} action="Rename" onSave={(name) => onChange(`decks/${c.id}/rename`, { deck: deck.id, name })} onDone={() => setDoing(null)} />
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
            {byDeck && (
              <div style={{ marginBlock: 0 }}>
                <Pick label="Counts as" value={same || (deck.language ? languageName(deck.language) : "Not counted")}>
                  <LanguageSelect className="" mine={languages} disabled={busy} extra={[{ value: "", label: same || "Not counted" }]} value={deck.follows ? "" : (deck.language ?? "")} onChange={(e) => void count(e.target.value)} />
                </Pick>
                <Unfold open={recounted && !busy}><Aloud style={{ paddingBottom: 12, marginTop: -4, fontSize: 14, color: C.muted }}>{deck.language ? <>Past reviews count{"\u00a0"}too.</> : <>Time already logged still{"\u00a0"}counts.</>}</Aloud></Unfold>
              </div>
            )}
            {c.mine && WITH_CARDS.includes(c.type) && deck.cards !== 0 && <Link className="panel-line" href={`/cards/all?${new URLSearchParams({ c: c.id, deck: deck.key ?? deck.id, from: "decks" })}`}><span>Cards</span><span className="picked"><Icon d={ICON.forward} size={16} weight={2.4} /></span></Link>}
            {deck.words > 0 && <Link className="panel-line" href={wordsIn(c, deck)}><span>Saved words</span><span className="picked">{deck.words.toLocaleString("en")}<Icon d={ICON.forward} size={16} weight={2.4} /></span></Link>}
            {deck.play && <When label="Play audio" choice={deck.play} labels={PLAY_LABELS} onChange={(when) => onChange(`decks/${c.id}/play`, { deck: deck.id, when })} />}
            {deck.kana && <When label="Kana" choice={deck.kana} labels={KANA_LABELS} onChange={(when) => onChange(`decks/${c.id}/kana`, { deck: deck.id, when })} />}
            {deck.accents && <Accents deck={deck} accents={deck.accents} onChange={(cards) => onChange(`decks/${c.id}/accents`, { deck: deck.id, cards })} />}
            {deck.audio !== null && <VideoAudio on={deck.audio} onChange={(on) => onChange(`decks/${c.id}/audio`, { deck: deck.id, on })} />}
            {voices && <Voices deck={deck} voices={voices} japanese={deck.language ? deck.language === "ja" : languages.includes("ja")} onChange={(action, body) => onVoices(action, { deck: deck.id, ...body })} />}
            {!deck.builtIn && (
              // Faded rather than gone, so that tapping it can say why.
              <Actions tools={<Tool name="Delete" icon={ICON.trash} className="remove" aria-disabled={deck.needed || undefined} onClick={() => setDoing(deck.needed && doing === "why" ? null : deck.needed ? "why" : "delete")} />}>
                <Action icon={ICON.edit} onClick={() => setDoing("rename")}>Rename</Action>
                {c.mine && studied && deck.cards !== 0 && <Action icon={ICON.deck} onClick={allowSounds} href={`/cards?${new URLSearchParams({ c: c.id, deck: studied })}`}>Study</Action>}
              </Actions>
            )}
            {doing === "why" && <Aloud style={{ fontSize: 14, color: C.muted, textWrap: "pretty" }}>Saved words go here, so it cannot be{"\u00a0"}deleted.</Aloud>}
          </>
        )}
      </div>
    </OpenRow>
  );
}

/** How often the number of cards with a recording is brought up to date while it still changes. */
const COUNT_MS = 4000;

function Shelf({ connection: c, languages, alone, wanted }: { connection: ConnectionView; languages: string[]; alone: boolean; wanted: string | null }) {
  const router = useRouter();
  const [decks, setDecks] = useState<DeckView[] | null>(null);
  const [voices, setVoices] = useState<VoiceState | null>(null);
  const [due, setDue] = useState<Record<string, number>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const { busy, error, run } = useAction();
  const load = useCallback(() => api<{ decks: DeckView[]; voices: VoiceState | null }>(`decks/${c.id}`).then((r) => { setDecks(r.decks); setVoices(r.voices); setProblem(null); }, (err: Error) => setProblem(err.message)), [c.id]);
  useEffect(() => void load(), [load]);
  // Anki says it along with its decks. Others take longer to, and the decks need not wait for it.
  const asksDue = c.mine && ["jpdb", "mochi"].includes(c.type);
  useEffect(() => { if (asksDue) api<StudyDue>(`study/${c.id}`).then((r) => setDue(Object.fromEntries(r.decks.map((d) => [d.id, total(d)]))), () => {}); }, [asksDue, c.id]);
  const change: Change = async (path, body, method = "POST") => {
    await api(path, { method, body });
    // What the page knows about the connection changes too, such as which deck counts as what.
    router.refresh();
    await load();
  };
  const wordDeck = String(c.config.wordDeck ?? "");
  const anki = c.type === "anki", nested = NESTED.includes(c.type), byDeck = BY_DECK.includes(c.type);
  // Counted again from what Zuke has stored, so the app with the decks is not asked each time.
  const count = useCallback(() => api<{ voices: VoiceState | null }>(`decks/${c.id}/voices`).then((r) => setVoices(r.voices)), [c.id]);
  const changeVoices = async (action: string, body: object) => { await api(`decks/${c.id}/${action}`, { body }); await count(); };
  const keyed = decks?.map((d) => ({ name: d.name, key: d.key ?? d.id })) ?? [];
  const spoken = decks?.map((d, i) => (voices && d.voices ? voicesOf(keyed[i]!, keyed, voices, nested) : null)) ?? [];
  const busyVoices = spoken.some((v) => v?.busy);
  useEffect(() => {
    if (!busyVoices) return;
    const again = setInterval(() => { if (!document.hidden) count().catch(() => {}); }, COUNT_MS);
    return () => clearInterval(again);
  }, [busyVoices, count]);
  const known = wordDeck === "" || wordDeck === AUTOMATIC || decks?.some((d) => d.id === wordDeck);
  /** Zuke makes these decks itself, with the first word. */
  const own = nested ? "A\u00a0deck per language" : "Zuke\u00a0deck";
  // Where decks are never inside others, two colons are a part of the name.
  const tree = decks ? (nested ? branches(decks.map((d) => d.name)) : decks.map(() => ({ depth: 0, through: [], parent: false }))) : [];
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
          {adding && <div style={{ margin: "4px 0 14px" }}><NameForm nested={nested} action="Create" languages={byDeck ? languages : []} around={(name) => decks.filter((d) => d.language && name.startsWith(`${d.name}::`)).at(-1)?.language ?? null} onSave={(name, language) => change(`decks/${c.id}/create`, { name, language })} onDone={() => setAdding(false)} /></div>}
          <div className="panel" style={{ marginBottom: 6 }}>
            <Pick label="Saved words go to" value={wordDeck === "" ? "No deck" : wordDeck === AUTOMATIC ? own : (decks.find((d) => d.id === wordDeck)?.name ?? (anki ? wordDeck : "A deck that is gone"))}>
              <select disabled={busy} value={wordDeck} onChange={(e) => { const to = e.target.value; void run(() => change(`connections/${c.id}`, { config: { wordDeck: to } }, "PATCH")); }}>
                <option value="">No deck</option>
                <option value={AUTOMATIC}>{own}</option>
                {!known && <option value={wordDeck}>{anki ? wordDeck : "A deck that is gone"}</option>}
                {decks.filter((d) => !d.session).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Pick>
          </div>
          {error && <div style={{ marginBottom: 10 }}><Notice tone="error">{error}</Notice></div>}
          <ul className="rows first-plain decks">{decks.map((d, i) => <Row key={d.id} wanted={wanted !== null && [d.id, d.key].includes(wanted)} connection={c} deck={{ ...d, due: d.due ?? due[d.id] }} branch={tree[i]!} inside={nested ? decks.filter((o) => o.name.startsWith(`${d.name}::`)).length : 0} languages={languages} voices={spoken[i] ?? null} onChange={change} onVoices={changeVoices} />)}</ul>
        </>
      )}
    </Card>
  );
}

/** The decks in every connected flash card app. Each app answers for itself, so one that is closed does not hide the others. */
export function Decks({ connections, languages, wanted }: { connections: ConnectionView[]; languages: string[]; /** The deck to open, by the id that its app or its cards page knows it by. */ wanted: { connection?: string; deck?: string } }) {
  if (connections.length === 0) return <Card><Quiet>Connect Anki, jpdb, or{"\u00a0"}Mochi in <Link href="/sources">Sources</Link> to see their decks{"\u00a0"}here.</Quiet></Card>;
  return <div className="columns">{connections.map((c) => <Shelf key={c.id} connection={c} languages={languages} alone={connections.length === 1} wanted={wanted.connection === c.id ? (wanted.deck ?? null) : null} />)}</div>;
}
