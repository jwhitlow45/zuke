"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { playsAgain, playsAlone } from "@/lib/cardAudio";
import { KINDS, total } from "@/lib/due";
import { duration, plural, together } from "@/lib/format";
import { splitWords } from "@/lib/known";
import type { ShownTurn } from "@/lib/study";
import { api, beacon } from "../api";
import { Back } from "../Back";
import { BottomSheet } from "../BottomSheet";
import { calm } from "../calm";
import { CardFace, filesOn, wordOn, type Drawn } from "../CardFace";
import { dropFonts } from "../cardHtml";
import { allowSounds, cardPlayer, type CardPlayer } from "../cardSounds";
import { Icon, ICON } from "../Icon";
import { Cheer, Filling, Soon, Tiny } from "../Lively";
import { coveredBySheet, useLookup, useSheetFrame } from "../Lookup";
import { MoreStudy, useBegin, type Begun } from "../MoreStudy";
import { markDeckOpen, putDeckAway } from "../places";
import { Action, Tool } from "../Tools";
import { Card, Notice } from "../ui";

/** The second tap of a double tap on "Show answer" would land on an answer that nobody has read. */
const TOO_SOON = 300;
/** The sheet with a word takes this long to come up, and the card is shorter after. */
const SHEET_MS = 240;
/** Cards that come back later than this are for another sitting. */
const WAIT_FOR = 2 * 3600;

/** How long a card has been looked at, without the time the page was out of sight. */
function useClock() {
  const run = useRef({ since: 0, sum: 0 });
  useEffect(() => {
    const change = () => {
      const now = performance.now();
      if (document.hidden) run.current.sum += now - run.current.since;
      run.current.since = now;
    };
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);
  return useMemo(() => ({
    start() { run.current = { since: performance.now(), sum: 0 }; },
    read() { return Math.round(run.current.sum + performance.now() - run.current.since); },
  }), []);
}

type Move = "again" | "on" | "back";
const AWAY = {
  again: { transform: "translate(-34%, 5%) rotate(-7deg)", opacity: 0 },
  on: { transform: "translate(34%, -3%) rotate(6deg)", opacity: 0 },
  back: { transform: "translateY(12px) scale(.96)", opacity: 0 },
} satisfies Record<Move, Keyframe>;

/** The cards of one deck, one after another. Which one comes next is up to the app they are from. */
export function Study({ connection, deck }: { connection: string; deck: string }) {
  const [turn, setTurn] = useState<ShownTurn | null>(null);
  const [side, setSide] = useState<"front" | "back">("front");
  const [drawn, setDrawn] = useState<Drawn>({ lines: [] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState({ cards: 0, ms: 0 });
  const card = turn?.cards[0] ?? null;
  const answers = card?.answers.length ?? 0;
  /** What the space bar gives, as in Anki. A question with a right answer to pick has none. */
  const usual = card?.asks ? null : card?.usual ?? (answers > 2 ? 3 : 2);
  /** The lowest answer that says the card was known. */
  const known = card?.asks ? answers : answers > 4 ? 3 : 2;
  const clock = useClock();
  const file = useCallback((name: string) => `/api/study/${connection}/file?name=${encodeURIComponent(name)}`, [connection]);

  const player = useRef<CardPlayer | null>(null);
  const answered = useRef(false);
  useEffect(() => {
    const mine = player.current = cardPlayer();
    // What was studied is in the log by the time somebody looks at Today.
    const leave = () => { if (answered.current) beacon(`study/${connection}/over`, {}); answered.current = false; };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); mine.close(); dropFonts(); };
  }, [connection]);

  const box = useRef<HTMLElement>(null);
  const [frame, followSheet] = useSheetFrame(box);
  const language = card?.language ?? "en";
  const segmenter = useMemo(() => (typeof Intl.Segmenter === "function" ? new Intl.Segmenter(language, { granularity: "word" }) : null), [language]);
  const title = card?.deck.split("::").join(" \u203a ") ?? "";
  const cite = useCallback(() => ({ title, url: null, image_url: null }), [title]);
  const { canLookUp, picked, pick, close, matched, looking, word } = useLookup({ lines: drawn.lines, language, cite, frame });
  const match = useMemo(() => {
    if (!picked) return null;
    const tapped = splitWords(picked.text, language, segmenter).find((p) => p.index === picked.index);
    const range = matched ?? (tapped && ([tapped.index, tapped.index + tapped.text.length] as [number, number]));
    return range ? { line: picked.line, range, looking } : null;
  }, [picked, matched, looking, language, segmenter]);
  useEffect(() => {
    if (!match) return;
    const wait = setTimeout(() => {
      const list = box.current, at = list && wordOn(list)?.getBoundingClientRect();
      if (!list || !at) return;
      const { top, bottom } = list.getBoundingClientRect(), hidden = at.bottom - (bottom - coveredBySheet(list)) + 12;
      if (hidden > 0 || at.top < top) list.scrollBy({ top: hidden > 0 ? hidden : at.top - top - 12, behavior: calm() ? "auto" : "smooth" });
    }, SHEET_MS);
    return () => clearTimeout(wait);
  }, [match]);

  const leaving = useRef<Animation | null>(null);
  const moving = useRef<Move>("on");
  /** Which way the last answered card went, since Undo brings it back from there. */
  const went = useRef<Move>("on");
  const since = useRef(0);
  const working = useRef(false);
  const step = useCallback(async (request: object, move: Move | null): Promise<ShownTurn | null> => {
    if (working.current) return null;
    working.current = true;
    setBusy(true);
    setError(null);
    close();
    player.current?.stop();
    const top = box.current;
    leaving.current = move && top && !calm() ? top.animate([{}, AWAY[move]], { duration: 190, easing: "ease-in", fill: "forwards" }) : null;
    if (move) moving.current = move;
    if (move && move !== "back") went.current = move;
    try {
      const [next] = await Promise.all([api<ShownTurn>(`study/${connection}`, { body: { deck, ...request } }), leaving.current?.finished]);
      setSide("front");
      setTurn(next);
      return next;
    } catch (err) {
      leaving.current?.cancel();
      setError((err as Error).message);
      return null;
    } finally {
      working.current = false;
      setBusy(false);
    }
  }, [connection, deck, close]);
  useEffect(() => void step({}, null), [step]);
  // Another tab leads back here, until there is nothing left to do.
  useEffect(() => { if (card) markDeckOpen(`/cards?${new URLSearchParams({ c: connection, deck })}`); else if (turn) putDeckAway(); }, [card, turn, connection, deck]);

  // The next card comes up from the pile, or back from where the last one went.
  useLayoutEffect(() => {
    leaving.current?.cancel();
    leaving.current = null;
    const top = box.current;
    if (!turn || !top) return;
    top.scrollTop = 0;
    clock.start();
    if (calm()) return;
    if (moving.current === "back") top.animate([AWAY[went.current], { transform: "none", opacity: 1 }], { duration: 240, easing: "cubic-bezier(.2, .8, .3, 1)" });
    else top.animate([{ transform: "translateY(10px) scale(.965)" }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(.3, 1.5, .5, 1)" });
  }, [turn, clock]);

  // Loaded ahead, so that turning a card over or going on shows and plays everything at once.
  useEffect(() => {
    for (const next of turn?.cards ?? []) {
      for (const html of [next.front, next.back]) {
        const { pictures, sounds } = filesOn(html, file);
        for (const src of pictures) new Image().src = src;
        player.current?.ready(sounds);
      }
    }
  }, [turn, file]);
  const sounds = useMemo(() => (card ? { front: filesOn(card.front, file).sounds, back: filesOn(card.back, file).sounds } : { front: [], back: [] }), [card, file]);
  useEffect(() => {
    const now = card && playsAlone(side, card, sounds);
    if (now) void player.current?.play(now);
  }, [card, side, sounds]);
  const again = useMemo(() => (card ? playsAgain(side, card, sounds) : []), [card, side, sounds]);

  // Cards that come back in a while show up by themselves.
  useEffect(() => {
    const wait = turn && !card ? turn.later?.seconds : undefined;
    if (wait === undefined || wait > WAIT_FOR) return;
    const again = setTimeout(() => void step({}, null), (wait + 1) * 1000);
    return () => clearTimeout(again);
  }, [turn, card, step]);

  const show = useCallback(() => {
    if (!card || working.current) return;
    allowSounds();
    since.current = performance.now();
    setSide("back");
    box.current?.focus({ preventScroll: true });
  }, [card]);
  const answer = useCallback(async (rating: number) => {
    if (!card || side === "front" || rating > card.answers.length || performance.now() - since.current < TOO_SOON) return;
    allowSounds();
    const milliseconds = clock.read();
    const next = await step({ answer: { card: card.id, stamp: card.stamp, rating, milliseconds } }, rating < known ? "again" : "on");
    if (!next?.counted) return;
    if (!next.practice) answered.current = true;
    setDone((d) => ({ cards: d.cards + 1, ms: d.ms + milliseconds }));
  }, [card, side, known, clock, step]);
  const undo = useCallback(async () => {
    if (!turn?.undo) return;
    if (await step({ undo: true }, "back")) setDone((d) => ({ cards: Math.max(0, d.cards - 1), ms: d.ms }));
  }, [turn, step]);
  const replay = useCallback(() => void player.current?.play(again), [again]);

  const router = useRouter();
  const [choosing, setChoosing] = useState(false);
  const begun = useCallback(({ deck: next, way }: Begun) => {
    if (way === "empty") router.replace("/cards");
    else if (next === deck) void step({}, null);
    // In place of this deck, so that the way back leads to the list of all.
    else router.replace(`/cards?${new URLSearchParams({ c: connection, deck: next })}`);
  }, [connection, deck, router, step]);
  const restart = useBegin(connection, deck, begun);
  /** What was begun in the sheet. It starts once the sheet is gone, or drawing the next card would hold up the slide. */
  const chosen = useRef<Begun | null>(null);
  const chose = () => {
    setChoosing(false);
    if (chosen.current) begun(chosen.current);
    chosen.current = null;
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (choosing) return;
      const on = e.target as HTMLElement;
      if (e.altKey || e.repeat || on.matches("input, select, textarea")) return;
      const undoes = e.key.toLowerCase() === "z";
      if ((e.metaKey || e.ctrlKey) && !undoes) return;
      if (undoes) void undo();
      else if (e.key === "r") replay();
      else if (e.key === " " || e.key === "Enter") {
        // A button that is focused does what it says.
        if (on.closest("button, a, [role=button]") || !card) return;
        if (side === "front") show();
        else if (usual) void answer(usual);
        else return;
      } else if (/^[1-5]$/.test(e.key)) void (side === "front" ? show() : answer(Number(e.key)));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [card, side, usual, choosing, show, answer, undo, replay]);

  const left = turn ? total(turn.due) : 0;
  const leaf = turn?.name.split("::").at(-1);
  const [today] = useState(() => String(Date.now()));
  return (
    <div ref={frame} className="watch study" data-lookup={picked ? true : undefined} data-answers={side === "back" ? answers : undefined}>
      <header className="study-head">
        <Back href="/cards" />
        <h1 className="one-line" title={turn?.name.split("::").join(" \u203a ")}>{leaf ?? "Flashcards"}</h1>
        {turn?.undo && <Tool name="Undo last answer" icon={ICON.undo} className="pop-in" disabled={busy} onClick={() => void undo()} />}
        {card && turn!.more && <Tool name="Custom study" icon={ICON.moreCards} aria-haspopup="dialog" disabled={busy} onClick={() => setChoosing(true)} />}
        {/* Fills up as the deck gets done. */}
        {card && <span style={{ marginRight: -6 }}><Tiny key={done.cards} size={24} share={Math.max(0.02, done.cards / (done.cards + left))} /></span>}
      </header>
      {error && <Notice tone="error">{error}{!turn && <> <button type="button" className="link" onClick={() => void step({}, null)}>Try{"\u00a0"}again</button></>}</Notice>}
      {!turn ? !error && <Soon><Filling label="Getting the cards" /></Soon> : card ? (
        <>
          <div className="study-pile" data-more={left > 1 || undefined}>
            <section ref={box} className="study-card" tabIndex={-1} aria-label={side === "front" ? "Question" : "Answer"} data-side={side}>
              <CardFace card={card} side={side} file={file} segmenter={segmenter} match={match} onDrawn={setDrawn} onPlay={(s) => { allowSounds(); void player.current?.play(s); }} onShow={show} onWord={(line, index) => { if (canLookUp && card.language) pick(line, index); }} />
            </section>
          </div>
          <div className="study-bar">
            <p className="study-left">
              {side === "back" && card.asks && <span>{card.asks}</span>}
              {/* As in Anki: how many of each kind are left, with the kind of this card underlined. */}
              {KINDS.filter(([kind]) => turn.due[kind] > 0).map(([kind, name]) => <span key={kind} data-kind={kind} data-on={card.kind === kind || undefined}>{together(`${turn.due[kind].toLocaleString("en")} ${name}`)}</span>)}
            </p>
            {side === "front" ? <button type="button" className="button primary" disabled={busy} onClick={show}>Show answer</button> : (
              card.answers.map((a, i) => <button key={a.label} type="button" className="button" data-grade={a.grade} aria-disabled={busy || undefined} onClick={() => void answer(i + 1)}><span>{answers > 4 && <Icon d={i + 1 < known ? ICON.cross : ICON.check} size={15} weight={2.6} />}{a.label}</span>{a.wait && <small>{a.wait}</small>}</button>)
            )}
          </div>
        </>
      ) : (
        <Card style={{ padding: done.cards > 0 ? "36px 20px 28px" : "24px 20px 14px" }}>
          <div className="study-done">
            <span style={{ position: "relative" }}><Tiny size={92} share={1} />{done.cards > 0 && <Cheer name="zuke-studied" what={today} />}</span>
            <h2>{turn.later ? "Done for now" : turn.more !== "ways" ? "Done" : done.cards > 0 ? "Done for today" : "Nothing due"}</h2>
            {done.cards > 0 && <p>{plural(done.cards, "card")} in{"\u00a0"}{duration(done.ms / 1000)}</p>}
            {turn.later && <p>{plural(turn.later.cards, "card")} {turn.later.cards === 1 ? "comes" : "come"} back in{"\u00a0"}{duration(Math.max(60, turn.later.seconds))}</p>}
            <div className="actions" style={{ marginTop: 2 }}>
              {turn.more === "session" && <Action icon={ICON.again} disabled={restart.busy} onClick={() => restart.begin({ way: "rebuild" })}>Rebuild</Action>}
              <Action icon={ICON.deck} href="/cards">All decks</Action>
            </div>
            {restart.error && <Notice tone="error">{restart.error}</Notice>}
          </div>
        </Card>
      )}
      {turn && !card && turn.more === "ways" && <Card title="Custom study" style={{ paddingBottom: 6 }}><MoreStudy connection={connection} deck={deck} onBegin={begun} /></Card>}
      {choosing && turn && (
        <BottomSheet modal label="Custom study" onClose={chose}>
          {(leave) => <>
            <h2 tabIndex={-1} ref={(el) => el?.setAttribute("autofocus", "")} className="sheet-title">{turn.more === "session" ? leaf : "Custom study"}</h2>
            <MoreStudy connection={connection} deck={deck} onBegin={(now) => { chosen.current = now; leave(); }} />
          </>}
        </BottomSheet>
      )}
      {picked ? (
        <BottomSheet key="word" label="Dictionary" about={`${picked.line}/${picked.index}`} grows={{ top: () => frame.current!.querySelector(".study-head")!.getBoundingClientRect().bottom + 8 }} onSlide={followSheet} onClose={close}>{word}</BottomSheet>
      ) : card && (
        <aside className="study-keys">
          <Card title="Keys">
            <dl>
              {side === "front" ? <><dt><kbd>Space</kbd></dt><dd>Show answer</dd></> : card.answers.map((a, i) => <div key={a.label} style={{ display: "contents" }}><dt><kbd>{i + 1}</kbd></dt><dd>{a.label}{i + 1 === usual && <> <kbd>Space</kbd></>}</dd></div>)}
              {again.length > 0 && <><dt><kbd>R</kbd></dt><dd>Play again</dd></>}
              {turn!.undo && <><dt><kbd>Z</kbd></dt><dd>Undo</dd></>}
            </dl>
          </Card>
        </aside>
      )}
    </div>
  );
}
