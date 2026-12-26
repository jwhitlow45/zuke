"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { plural } from "@/lib/format";
import { BY_DAYS, BY_KIND, WAYS, type Effect, type Portion, type Way, type WayId, type Wish } from "@/lib/more";
import type { ShownMore } from "@/lib/study";
import { C } from "@/lib/theme";
import { api } from "./api";
import { allowSounds } from "./cardSounds";
import { resize } from "./fold";
import { Icon, ICON } from "./Icon";
import { Filling, Quiet, Soon } from "./Lively";
import { Action, OpenRow, Pick } from "./Tools";
import { Facts, Notice, RowMark } from "./ui";
import { useAction } from "./useAction";

/** What the number under each way stands for. */
const ASKS: Partial<Record<WayId, string>> = { new: "More today", review: "More today", forgotten: "In the last", ahead: "Due within", preview: "Added in the last", lessons: "In the last", mistakes: "In the last" };
/** Enough to be worth it, and not a whole evening. */
const START = { days: 7, some: 10, many: 50 };

const startOf = ({ id, portions }: Way): Portion => {
  const wanted = BY_DAYS.includes(id) ? START.days : id === "new" || id === "review" ? START.some : START.many;
  return portions.findLast((p) => p.amount <= wanted) ?? portions[0]!;
};

/** Only for the ways that are not what an answer usually does. */
const saysOf = (effect: Effect, app: string): string | null =>
  effect === "keeps" ? "The cards keep their schedule, whatever you\u00a0answer." : effect === "none" ? `${app} does not get these\u00a0answers.` : null;

/** One way to study more, or the ones that differ only in the kind of card. */
function Row({ ways, tags, app, open, busy, onToggle, onBegin }: { ways: Way[]; tags: string[]; app: string; open: boolean; busy: boolean; onToggle: () => void; onBegin: (wish: Partial<Wish>) => void }) {
  const [id, setId] = useState(ways[0]!.id);
  const way = ways.find((w) => w.id === id) ?? ways[0]!;
  const [chosen, setChosen] = useState<number | null>(null);
  const portion = way.portions.find((p) => p.amount === chosen) ?? startOf(way);
  const [tag, setTag] = useState(""), [without, setWithout] = useState("");
  const byDays = BY_DAYS.includes(way.id), mixed = BY_KIND.includes(way.id), tagged = mixed && tags.length > 0;
  const name = !mixed ? WAYS[way.id] : tagged ? "By state or tag" : ways.length > 1 ? "By state" : WAYS[way.id];
  const says = saysOf(way.effect, app);
  const amountOf = (p: Portion) => (byDays ? plural(p.amount, "day") : p === way.portions.at(-1) && mixed ? `All ${p.cards.toLocaleString("en")}` : plural(p.cards, "card"));
  const picker = (label: string, value: string, all: string, set: (tag: string) => void) => (
    <Pick label={label} value={value || all} idle={!value}>
      <select value={value} onChange={(e) => set(e.target.value)}>
        <option value="">{all}</option>
        {tags.map((t) => <option key={t} value={t}>{t}</option>)}
      </select>
    </Pick>
  );
  return (
    <OpenRow open={open} onToggle={onToggle} columns="minmax(0, 1fr) auto" head={<><span style={{ fontWeight: 600 }}>{name}</span><RowMark d={ICON.more} /></>}>
      <div className="panel">
        {ways.length > 1 && (
          <Pick label="Cards" value={WAYS[way.id]}>
            <select value={way.id} onChange={(e) => { setId(e.target.value as WayId); setChosen(null); }}>{ways.map((w) => <option key={w.id} value={w.id}>{WAYS[w.id]}</option>)}</select>
          </Pick>
        )}
        {tagged && picker("With tag", tag, "Any", setTag)}
        {tagged && picker("Without tag", without, "None", setWithout)}
        {way.portions.length > 1 && (
          <Pick label={ASKS[way.id] ?? "How many"} value={amountOf(portion)}>
            <select value={portion.amount} onChange={(e) => setChosen(Number(e.target.value))}>
              {way.portions.map((p) => <option key={p.amount} value={p.amount}>{amountOf(p)}{byDays ? ` (${plural(p.cards, "card")})` : ""}</option>)}
            </select>
          </Pick>
        )}
        {says && <p style={{ fontSize: 14, color: C.muted, textWrap: "pretty" }}>{says}</p>}
        <div className="actions">
          <Action icon={ICON.deck} disabled={busy} onClick={() => onBegin({ way: way.id, amount: portion.amount, ...(tagged ? { tag, without } : {}) })}>{tag || without ? "Study" : `Study ${plural(portion.cards, "card")}`}</Action>
        </div>
      </div>
    </OpenRow>
  );
}

export type Begun = { deck: string; way: Wish["way"] };

/** Gets cards ready in the app, which can take a moment with many of them. */
export function useBegin(connection: string, deck: string, onBegin: (begun: Begun) => void) {
  const { busy, error, run } = useAction();
  const begin = (wish: Partial<Wish>) => void run(async () => {
    allowSounds();
    onBegin({ ...(await api<{ deck: string }>(`study/${connection}/begin`, { body: { deck, ...wish } })), way: wish.way! });
  });
  return { busy, error, begin };
}

/**
 * What a deck has to study beyond what is due. `onBegin` gets the deck the cards
 * are in then, which is the same one where only its limit for today went up.
 */
export function MoreStudy({ connection, deck, onBegin }: { connection: string; deck: string; onBegin: (begun: Begun) => void }) {
  const [more, setMore] = useState<ShownMore | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState<WayId | null>(null);
  const { busy, error, begin } = useBegin(connection, deck, onBegin);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const show = (change: () => void) => resize(box.current?.closest<HTMLElement>(".sheet"), () => flushSync(change));
    api<ShownMore>(`study/${connection}/more?deck=${encodeURIComponent(deck)}`).then((got) => show(() => setMore(got)), (err: Error) => show(() => setFailed(err.message)));
  }, [connection, deck]);
  if (failed) return <Notice tone="error">{failed}</Notice>;
  if (!more) return <div ref={box}><Soon><Filling size={48} label="Counting the cards" /></Soon></div>;
  const kinds = more.ways.filter((w) => BY_KIND.includes(w.id));
  const groups = [...more.ways.filter((w) => !kinds.includes(w)).map((w) => [w]), ...(kinds.length ? [kinds] : [])];
  return (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      {more.session ? (
        <ul className="rows first-plain">
          {([["rebuild", ICON.again, "Rebuild", "Collects the cards anew"], ["empty", ICON.undo, "Empty", "Puts the cards back in their\u00a0decks"]] as const).map(([way, icon, name, facts]) => (
            <li key={way}>
              <button type="button" className="tap-row row-button" disabled={busy} style={{ gridTemplateColumns: "30px minmax(0, 1fr)", gap: 10, alignItems: "center" }} onClick={() => begin({ way })}>
                <span className="deck-mark"><Icon d={icon} size={17} /></span>
                <Facts name={<strong style={{ fontWeight: 600 }}>{name}</strong>} facts={facts} />
              </button>
            </li>
          ))}
        </ul>
      ) : groups.length ? (
        <ul className="rows first-plain">
          {groups.map((ways) => <Row key={ways[0]!.id} ways={ways} tags={more.tags} app={more.app} open={open === ways[0]!.id} busy={busy} onToggle={() => setOpen(open === ways[0]!.id ? null : ways[0]!.id)} onBegin={begin} />)}
        </ul>
      ) : <Quiet>No cards to study in this{"\u00a0"}deck.</Quiet>}
    </>
  );
}
