"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { soundsOn } from "@/lib/cardAudio";
import type { CardList, ListedCard, OpenedCard } from "@/lib/deckCards";
import { leafOf } from "@/lib/deckTree";
import { plural } from "@/lib/format";
import { CARD_STATES, CARDS_AT_ONCE, type CardState } from "@/lib/sources/types";
import { C } from "@/lib/theme";
import { Aloud } from "../Aloud";
import { api } from "../api";
import { CardView, filesOn } from "../CardFace";
import { dropFonts, fileOf, type FileUrl } from "../cardHtml";
import { Icon, ICON } from "../Icon";
import { Filling, Quiet, Soon } from "../Lively";
import { markDeckOpen } from "../places";
import { say } from "../say";
import { SearchField } from "../SearchField";
import { openedFrom } from "../tabs";
import { Action, Actions, OpenRow, Pick, RemoveTool } from "../Tools";
import { Card, Notice, PageTitle } from "../ui";
import { Unfold } from "../Unfold";
import { useAction } from "../useAction";
import { useListen } from "../useListen";

export type CardsAsked = { connection: string; deck: string; from?: string; q?: string; show?: CardState; order?: "oldest" };

const STATES: Record<CardState, string> = { new: "New", due: "Due", suspended: "Suspended" };

const paramsOf = ({ connection, deck, from, q, show, order }: CardsAsked) =>
  new URLSearchParams(Object.entries({ c: connection, deck, from, q, show, order }).flatMap(([name, value]) => (value ? [[name, value]] : [])));
const addressOf = (asked: CardsAsked) => `/cards/all?${paramsOf(asked)}`;

/** Kanji look different in each language, and a voice reads each its own way. What is in plain letters can be a translation. */
const langOf = (text: string, language: string | null) => (language && /[^\u0000-\u024f\u2000-\u206f]/.test(text) ? language : undefined);

/** What a second tap takes away. */
const removes = ({ cards, reviews, word }: OpenedCard) =>
  `Tap again to remove ${new Intl.ListFormat("en").format([
    "the card", ...(cards.length > 1 ? [cards.length === 2 ? "the other card of its note" : `the ${cards.length - 1} other cards of its note`] : []),
    ...(reviews ? [`its ${plural(reviews, "review")}`] : []), ...(word ? ["its saved word"] : []),
  ])}.`;

/** The sounds of the answer, one after another. */
function Listen({ card, file }: { card: OpenedCard; file: FileUrl }) {
  const sounds = useMemo(() => soundsOn("back", "usual", { front: filesOn(card.front, file).sounds, back: filesOn(card.back, file).sounds }), [card, file]);
  const { playing, toggle } = useListen();
  return sounds.length > 0 && <Action icon={playing ? ICON.pause : ICON.headphones} aria-pressed={playing} onClick={() => toggle(sounds)}>Listen</Action>;
}

function Row({ connection, card: c, onGone }: { connection: string; card: ListedCard; /** With all cards that went. */ onGone: (cards: string[]) => void }) {
  const [open, setOpen] = useState(false), [removing, setRemoving] = useState(false);
  const [whole, setWhole] = useState<OpenedCard | null>(null);
  const { busy, error, setError, run } = useAction();
  const asked = useRef(false);
  const toggle = () => {
    setOpen(!open);
    setRemoving(false);
    if (open || whole || asked.current) return;
    asked.current = true;
    setError(null);
    api<OpenedCard>(`study/${connection}/card?id=${c.id}`).then(setWhole, (err: Error) => setError(err.message)).finally(() => { asked.current = false; });
  };
  const file = useMemo(() => fileOf(connection), [connection]);
  const [suspended, setSuspended] = useState(c.suspended);
  /** Said only after a tap, since the button alone does not show what happens to the card. */
  const [changed, setChanged] = useState(false);
  const suspend = () => {
    const on = !suspended;
    setSuspended(on);
    setChanged(true);
    void run(() => api(`study/${connection}/suspend`, { body: { card: c.id, on } }).then(() => {}, (err: unknown) => { setSuspended(!on); setChanged(false); throw err; }));
  };
  const waiting = open && !whole && !error;
  const beside = [suspended && "Suspended", c.deck && leafOf(c.deck)].filter(Boolean).join(", ");
  return (
    <OpenRow
      open={open && (whole !== null || error !== null)} onToggle={toggle}
      head={<>
        <span style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <span className="word-head">
            {c.title === null ? <span style={{ fontSize: 15 }}>No text</span> : <strong lang={langOf(c.title, c.language)} className={open ? undefined : "one-line"} style={{ maxWidth: "100%", fontSize: 19, color: suspended ? C.muted : undefined }}>{c.title}</strong>}
            {c.reading && <span lang={langOf(c.reading, c.language)} style={{ fontSize: 14 }}>{c.reading}</span>}
          </span>
          {waiting ? <Soon><span className="row-wait"><Filling size={20} /></span></Soon> : beside && <span className="one-line" style={{ marginLeft: "auto", flex: "none", maxWidth: "45%", fontSize: 13, color: C.muted }}>{beside}</span>}
        </span>
        {c.answer && <span lang={langOf(c.answer, c.language)} className="one-line" style={{ fontSize: 15 }}>{c.answer}</span>}
        {c.rest && <span lang={langOf(c.rest, c.language)} className="one-line" style={{ fontSize: 15, color: C.muted }}>{c.rest}</span>}
      </>}
    >
      {error && <Notice tone="error">{error}</Notice>}
      {whole && (
        <>
          {/* Above the card, which can be longer than the screen. */}
          <Actions tools={
            // A card can have years of reviews, so losing one takes a second tap.
            <RemoveTool disabled={busy} onAsk={setRemoving} onRemove={() => void run(async () => { await api(`study/${connection}/remove`, { body: { card: c.id } }); say("Removed"); onGone(whole.cards); })} />
          }>
            <Listen card={whole} file={file} />
            <Action icon={suspended ? ICON.undo : ICON.rest} disabled={busy} onClick={suspend}>{suspended ? "Unsuspend" : "Suspend"}</Action>
          </Actions>
          <Unfold open={changed && !removing}><Aloud style={{ paddingBottom: 8, fontSize: 14, color: C.muted }}>{suspended ? <>Stays in the deck, but no longer comes{"\u00a0"}up.</> : <>Comes up{"\u00a0"}again.</>}</Aloud></Unfold>
          {removing && <Aloud style={{ paddingBottom: 8, fontSize: 14, color: C.muted }}>{removes(whole)}</Aloud>}
          <CardView card={{ ...whole, language: c.language }} file={file} />
        </>
      )}
    </OpenRow>
  );
}

/** All cards of a deck, with what their search and order come to. Those further down are asked for as somebody gets to them. */
function List({ connection, asked, app, none }: { connection: string; /** What the address says. */ asked: string; app: string; /** What to say when there are none. */ none: string }) {
  const [list, setList] = useState<CardList | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(() => {
    setProblem(null);
    return api<CardList>(`study/${connection}/cards?${asked}`).then(setList, (err: Error) => setProblem(err.message));
  }, [asked, connection]);
  useEffect(() => void load(), [load]);

  const end = useRef<HTMLDivElement>(null), loading = useRef(false);
  const name = list?.name ?? "", next = list?.later.slice(0, CARDS_AT_ONCE).join() ?? "";
  const more = useCallback(async () => {
    if (!next || loading.current) return;
    loading.current = true;
    try {
      const { cards } = await api<{ cards: ListedCard[] }>(`study/${connection}/cards?${new URLSearchParams({ name, ids: next })}`);
      setProblem(null);
      setList((had) => had && { ...had, cards: [...had.cards, ...cards], later: had.later.slice(CARDS_AT_ONCE) });
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      loading.current = false;
    }
  }, [connection, name, next]);
  useEffect(() => {
    if (!end.current || !next || problem) return;
    // Well before the end, so that nobody waits for it.
    const watch = new IntersectionObserver(([at]) => { if (at!.isIntersecting) void more(); }, { rootMargin: "1200px 0px" });
    watch.observe(end.current);
    return () => watch.disconnect();
  }, [more, next, problem]);
  const gone = useCallback((cards: string[]) => setList((had) => had && { ...had, cards: had.cards.filter((c) => !cards.includes(c.id)), later: had.later.filter((id) => !cards.includes(id)) }), []);

  const failed = problem && <div style={{ display: "grid", gap: 6, justifyItems: "start" }}><Notice tone="error">{problem}</Notice><Action icon={ICON.again} onClick={() => void (list ? more() : load())}>Try again</Action></div>;
  if (!list) return <Card>{failed || <Soon><Filling size={56} label={`Asking ${app}`} /></Soon>}</Card>;
  return (
    <Card style={{ paddingBottom: 8 }} title={leafOf(list.name)} aside={<span role="status" style={{ flex: "none", fontSize: 14, color: C.muted }}>{plural(list.cards.length + list.later.length, "card")}</span>}>
      {list.cards.length ? <ul className="rows">{list.cards.map((c) => <Row key={c.id} connection={connection} card={c} onGone={gone} />)}</ul>
        : <Quiet>{none}</Quiet>}
      {failed}
      {next && !problem && <div ref={end}><Filling size={40} /></div>}
    </Card>
  );
}

/** Looking through the cards of one deck. `app` is what its connection is called. */
export function DeckCards({ asked, app }: { asked: CardsAsked; app: string }) {
  const router = useRouter();
  const [choosing, setChoosing] = useState(false);
  const address = addressOf(asked), chosen = asked.show || asked.order;
  // Another tab leads back here. Opened from Settings, it is a part of those.
  useEffect(() => { if (!asked.from) markDeckOpen(address); }, [address, asked.from]);
  useEffect(() => dropFonts, []);
  const change = (next: Partial<CardsAsked>) => router.replace(addressOf({ ...asked, ...next }), { scroll: false });
  return (
    <>
      <PageTitle back={openedFrom(asked.from) ?? "/cards"}>Cards</PageTitle>
      <SearchField action="/cards/all" hint="Search these cards" value={asked.q} kept={[...paramsOf({ ...asked, q: undefined })]} style={{ marginBottom: choosing ? 0 : 12 }}>
        <button type="button" className="button icon-button" data-on={Boolean(chosen) || undefined} aria-expanded={choosing} aria-label="Which cards" onClick={() => setChoosing(!choosing)}><Icon d={ICON.filter} size={20} /></button>
      </SearchField>
      <Unfold open={choosing}>
        <div className="options" style={{ padding: "4px 8px 8px" }}>
          <Pick label="Show" idle={!asked.show} value={asked.show ? STATES[asked.show] : "All"}>
            <select value={asked.show ?? ""} onChange={(e) => change({ show: (e.target.value || undefined) as CardState | undefined })}>
              <option value="">All</option>
              {CARD_STATES.map((s) => <option key={s} value={s}>{STATES[s]}</option>)}
            </select>
          </Pick>
          <Pick label="Order" idle={!asked.order} value={asked.order ? "Oldest first" : "Newest first"}>
            <select value={asked.order ?? ""} onChange={(e) => change({ order: (e.target.value || undefined) as "oldest" | undefined })}>
              <option value="">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </Pick>
        </div>
      </Unfold>
      <List key={address} connection={asked.connection} asked={String(paramsOf(asked))} app={app} none={asked.q ? `Nothing matches "${asked.q}".` : asked.show ? `No ${STATES[asked.show].toLowerCase()} cards in this deck.` : "No cards in this deck."} />
    </>
  );
}
