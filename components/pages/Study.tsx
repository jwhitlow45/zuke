"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as TapEvent } from "react";
import { playsAgain, playsAlone, same, soundsOn, type CardSound } from "@/lib/cardAudio";
import type { CardAccent } from "@/lib/cardAccent";
import { choiceOf } from "@/lib/deckChoices";
import { KANA, KANA_LABELS, type Kana } from "@/lib/deckKana";
import { PLAY_LABELS, PLAYS, type Play } from "@/lib/deckPlay";
import { deckLabel, leafOf } from "@/lib/deckTree";
import { KINDS, total } from "@/lib/due";
import { duration, plural } from "@/lib/format";
import { wordSplitter } from "@/lib/known";
import type { Ruby } from "@/lib/ruby";
import { canHide, isLast, nearestAnswer, shownAnswers } from "@/lib/shownAnswers";
import { isInside } from "@/lib/sources/deckLanguages";
import type { ShownCard, ShownTurn } from "@/lib/study";
import { api, beacon } from "../api";
import { Back } from "../Back";
import { BottomSheet } from "../BottomSheet";
import { calm } from "../calm";
import { Several } from "../Choice";
import { CardFace, filesOn, wordOn, type Drawn } from "../CardFace";
import { dropFonts, fileOf, readCard } from "../cardHtml";
import { readingsIn, type LineReadings } from "../cardKana";
import { allowSounds, cardPlayer, hasSilence, playInSilence, playsInSilence, type CardPlayer } from "../cardSounds";
import { Icon, ICON } from "../Icon";
import { Cheer, Filling, Soon, Tiny } from "../Lively";
import { coveredBySheet, markedRange, useLookup, useSheetFrame } from "../Lookup";
import { MoreStudy, useBegin, type Begun } from "../MoreStudy";
import { markDeckOpen, putDeckAway } from "../places";
import { showSaving } from "../SavedMark";
import { say } from "../say";
import { Action, Pick, SwitchRow, Tool, useSecondTap } from "../Tools";
import { LettersIcon, TextSize } from "../TranscriptOptions";
import { Card, Notice } from "../ui";
import { Unfold } from "../Unfold";
import { useCardSize } from "../useCardSize";
import { TAPS, useCardTaps, type Taps } from "../useCardTaps";
import { useHiddenAnswers } from "../useHiddenAnswers";
import { useSwipeRight } from "../useSwipeRight";
import { tellDue } from "../waiting";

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
    start(from = 0) { run.current = { since: performance.now(), sum: from }; },
    read() { return Math.round(run.current.sum + (document.hidden ? 0 : performance.now() - run.current.since)); },
  }), []);
}

/** What a card had on its clock when it went away without an answer that stays: somebody left the page, or took the answer back. */
let unfinished: { card: string; stamp: string | null; ms: number } | null = null;

type Move = "again" | "on" | "rest" | "back";
const AWAY = {
  again: { transform: "translate(-34%, 5%) rotate(-7deg)", opacity: 0 },
  on: { transform: "translate(34%, -3%) rotate(6deg)", opacity: 0 },
  rest: { transform: "translateY(16%) scale(.92)", opacity: 0 },
  back: { transform: "translateY(12px) scale(.96)", opacity: 0 },
} satisfies Record<Move, Keyframe>;

/** The kana of cards that are to have them over all kanji, by card. The deck's own readings come first, and the dictionary has the rest. */
function useReadings(cards: ShownCard[], file: (name: string) => string): Record<string, LineReadings> {
  const [readings, setReadings] = useState<Record<string, LineReadings>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const { id, front, back } of cards.filter((c) => c.kana === "shown" && !asked.current.has(c.id))) {
      asked.current.add(id);
      const { known, open } = readingsIn([front, back].map((html) => readCard(html, file).content));
      const done = (rubies: Ruby[][]) => setReadings((had) => ({ ...had, [id]: new Map([...known, ...open.map((line, i) => [line, rubies[i] ?? []] as const)]) }));
      if (!open.length) done([]);
      // What the deck says itself is there all the same. The rest is asked for again when the card comes back.
      else api<{ rubies: Ruby[][] }>("furigana", { body: { lines: open } }).then((r) => done(r.rubies), () => { done([]); asked.current.delete(id); });
    }
  }, [cards, file]);
  return readings;
}

/** The cards of one deck, one after another. Which one comes next is up to the app they are from. */
export function Study({ connection, deck, wantsMore }: { connection: string; deck: string; /** Opens with the choice of custom study. */ wantsMore: boolean }) {
  const [turn, setTurn] = useState<ShownTurn | null>(null);
  const [side, setSide] = useState<"front" | "back">("front");
  const [drawn, setDrawn] = useState<Drawn>({ lines: [], covered: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState({ cards: 0, ms: 0 });
  /** What was just chosen here for decks, by name, which cards on their way do not know of yet. */
  const [picks, setPicks] = useState<{ play: Record<string, Play>; kana: Record<string, Kana> }>({ play: {}, kana: {} });
  const cards = useMemo(() => (turn?.cards ?? []).map((c): ShownCard => {
    const play = choiceOf({ id: c.deck }, picks.play), kana = choiceOf({ id: c.deck }, picks.kana);
    return { ...c, play: play.own ?? play.around?.when ?? c.play, kana: c.kana && (kana.own ?? kana.around?.when ?? c.kana) };
  }), [turn, picks]);
  const card = cards[0] ?? null;
  const answers = card?.answers.length ?? 0;
  /** The lowest answer that says the card was known. */
  const known = card?.asks ? answers : answers > 4 ? 3 : 2;
  const [hidden, hide] = useHiddenAnswers(connection), offered = useMemo(() => shownAnswers(card?.answers ?? [], known, hidden), [card, known, hidden]);
  /** What the space bar gives, as in Anki. A question with a right answer to pick has none. */
  const usual = !card || card.asks ? null : nearestAnswer(offered, known, card.usual ?? (answers > 2 ? 3 : 2));
  const clock = useClock();
  const file = useMemo(() => fileOf(connection), [connection]);

  const player = useRef<CardPlayer | null>(null);
  const [playing, setPlaying] = useState<CardSound | null>(null);
  const answered = useRef(false);
  const shown = useRef(card);
  shown.current = card;
  useEffect(() => () => { if (shown.current) unfinished = { card: shown.current.id, stamp: shown.current.stamp, ms: clock.read() }; }, [clock]);
  useEffect(() => {
    const mine = player.current = cardPlayer(setPlaying);
    // What was studied is in the log by the time somebody looks at Today.
    const leave = () => { if (answered.current) beacon(`study/${connection}/over`, {}); answered.current = false; };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); mine.close(); dropFonts(); };
  }, [connection]);

  /** The card, and the part of it that scrolls. */
  const top = useRef<HTMLDivElement>(null), box = useRef<HTMLElement>(null);
  const [frame, followSheet] = useSheetFrame(box);
  const language = card?.language ?? "en";
  const segmenter = useMemo(() => wordSplitter(language), [language]);
  const title = card ? deckLabel(card.deck) : "";
  const cite = useCallback(() => ({ title, url: null, image_url: null }), [title]);
  const { canLookUp, picked, pick, close, matched, looking, word } = useLookup({ lines: drawn.lines, language, cite, frame });
  const match = useMemo(() => picked && { line: picked.line, range: markedRange(picked, matched, language, segmenter), looking }, [picked, matched, looking, language, segmenter]);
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

  /** What is open under the icons at the top. */
  const [drawer, setDrawer] = useState<"audio" | "card" | null>(null);
  const closeDrawer = () => setDrawer(null);
  const leaving = useRef<Animation | null>(null);
  const moving = useRef<Move>("on");
  /** Which way the last answered card went, since Undo brings it back from there. */
  const went = useRef<Move>("on");
  const since = useRef(0);
  /** The clock of a card runs from the answer before it, as in Anki, and not only from when it has arrived. */
  const running = useRef(false);
  /** The answers given here and the cards suspended, for taking them back. */
  const [past, setPast] = useState<{ card: string; ms: number; counted: number; rests?: boolean }[]>([]);
  const last = past.at(-1), canUndo = last?.rests || turn?.undo;
  const working = useRef(false);
  const step = useCallback(async (request: object, move: Move | null): Promise<ShownTurn | null> => {
    if (working.current) return null;
    working.current = true;
    setBusy(true);
    setError(null);
    setDrawer(null);
    close();
    player.current?.stop();
    leaving.current = move && top.current && !calm() ? top.current.animate([{}, AWAY[move]], { duration: 190, easing: "ease-in", fill: "forwards" }) : null;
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
  const everywhere = turn?.all ?? null;
  useEffect(() => tellDue(everywhere), [everywhere]);
  // Another tab leads back here, until there is nothing left to do.
  useEffect(() => { if (card) markDeckOpen(`/cards?${new URLSearchParams({ c: connection, deck })}`); else if (turn) putDeckAway(); }, [card, turn, connection, deck]);

  // The next card comes up from the pile, or back from where the last one went.
  useLayoutEffect(() => {
    leaving.current?.cancel();
    leaving.current = null;
    if (!turn || !top.current) return;
    box.current!.scrollTop = 0;
    const next = turn.cards[0], before = unfinished;
    unfinished = null;
    if (before && before.card === next?.id && (before.stamp ?? next.stamp) === next.stamp) clock.start(before.ms);
    else if (!running.current) clock.start();
    running.current = false;
    if (calm()) return;
    if (moving.current === "back") top.current.animate([AWAY[went.current], { transform: "none", opacity: 1 }], { duration: 240, easing: "cubic-bezier(.2, .8, .3, 1)" });
    else top.current.animate([{ transform: "translateY(10px) scale(.965)" }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(.3, 1.5, .5, 1)" });
  }, [turn, clock]);

  /** Whether any card so far had audio. Once there is a button for it, it stays. */
  const [heard, setHeard] = useState(false);
  // Loaded ahead, so that turning a card over or going on shows and plays everything at once.
  useEffect(() => {
    for (const next of turn?.cards ?? []) {
      for (const html of [next.front, next.back]) {
        const { pictures, sounds } = filesOn(html, file);
        for (const src of pictures) new Image().src = src;
        player.current?.ready(sounds);
        if (sounds.length) setHeard(true);
      }
    }
  }, [turn, file]);
  /** How the words on cards are said, by card. */
  const [accents, setAccents] = useState<Record<string, CardAccent>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const open = (turn?.cards ?? []).filter((c) => c.accents !== "none" && !asked.current.has(c.id));
    for (const [language, alike] of Map.groupBy(open, (c) => c.language!)) {
      const ids = (of: string) => alike.filter((c) => c.accents === of).map((c) => c.id).join();
      for (const { id } of alike) asked.current.add(id);
      api<Record<string, CardAccent>>(`study/${connection}/accents?${new URLSearchParams({ language, all: ids("all"), made: ids("zuke") })}`).then(
        (found) => setAccents((had) => ({ ...had, ...found })),
        // A card is complete without. It is asked for again when it comes back.
        () => { for (const { id } of alike) asked.current.delete(id); },
      );
    }
  }, [turn, connection]);
  const readings = useReadings(cards, file);
  /** The card whose kana somebody has uncovered. They stay so on its other side. */
  const [bare, setBare] = useState<string | null>(null);
  const seat = card && `${card.id} ${card.stamp}`, bared = seat !== null && bare === seat;
  const sounds = useMemo(() => (card ? { front: filesOn(card.front, file).sounds, back: filesOn(card.back, file).sounds } : { front: [], back: [] }), [card, file]);
  /** Not while custom study is still to come up over the first card, which waits until then. */
  const [choosing, setChoosing] = useState(false), chooses = useRef(wantsMore);
  const speak = useCallback(() => {
    const now = card && playsAlone(side, card, sounds);
    if (now) void player.current?.play(now);
  }, [card, side, sounds]);
  useEffect(() => { if (!chooses.current) speak(); }, [speak]);
  useEffect(() => {
    if (!turn || !chooses.current) return;
    // Without a card, the page itself offers it.
    if (turn.more && card) setChoosing(true);
    else chooses.current = false;
  }, [turn, card]);
  const again = useMemo(() => (card ? playsAgain(side, card, sounds) : []), [card, side, sounds]);
  const buttons = card ? soundsOn(side, card.play, sounds) : [];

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
    setDrawer(null);
    setSide("back");
    box.current?.focus({ preventScroll: true });
  }, [card]);
  const answer = useCallback(async (rating: number) => {
    if (!card || side === "front" || !offered.includes(rating) || performance.now() - since.current < TOO_SOON) return;
    allowSounds();
    const milliseconds = clock.read();
    clock.start();
    running.current = true;
    const next = await step({ answer: { card: card.id, stamp: card.stamp, rating, milliseconds } }, rating < known ? "again" : "on");
    if (!next) {
      running.current = false;
      return clock.start(milliseconds);
    }
    answered.current = true;
    if (next.counted) setPast((had) => [...had, { card: card.id, ms: milliseconds, counted: next.taken }]);
    setDone((d) => ({ cards: d.cards + (next.counted ? 1 : 0), ms: d.ms + next.taken }));
  }, [card, side, known, offered, clock, step]);
  const undo = useCallback(async (bySwipe = false) => {
    if (!canUndo || working.current) return;
    // A finger brings it in from where the finger came.
    if (bySwipe) went.current = "again";
    // The app forgets how long the answer took, so the card goes on from there.
    if (last) unfinished = { card: last.card, stamp: null, ms: last.ms };
    if (!(await step(last?.rests ? { suspend: { card: last.card, on: false } } : { undo: true }, "back"))) return void (unfinished = null);
    setPast((had) => had.slice(0, -1));
    if (!last?.rests) setDone((d) => ({ cards: Math.max(0, d.cards - 1), ms: Math.max(0, d.ms - (last?.counted ?? 0)) }));
  }, [canUndo, last, step]);
  /** Asked twice, since a card that is suspended is easily forgotten. */
  const { inside: rest, asking: resting, tap: tapRest, drop: dropRest } = useSecondTap<HTMLButtonElement>(async () => {
    if (!card || working.current) return;
    const ms = clock.read();
    if (!(await step({ suspend: { card: card.id, on: true } }, "rest"))) return;
    setPast((had) => [...had, { card: card.id, ms, counted: 0, rests: true }]);
    say("Suspended");
  }, (on) => { if (on) say("Press again to suspend"); });
  // A key can answer the card with the question still open, and the next card would go without being asked about.
  useEffect(() => { if (drawer !== "card") dropRest(); }, [drawer, dropRest]);
  const hint = useRef<HTMLSpanElement>(null);
  const takeBack = useCallback(() => undo(true), [undo]);
  useSwipeRight(top, hint, card !== null, canUndo ? takeBack : null);
  /** What a choice made here is for: all that is studied. A session is put together from other decks, so there it is the deck of this card. */
  const own = turn && card ? (turn.more === "session" ? card.deck : turn.name) : "";
  const choose = async (what: "play" | "kana", when: Play | Kana) => {
    if (!own) return;
    const before = picks, saved = showSaving();
    setPicks({ ...picks, [what]: { ...Object.fromEntries(Object.entries(picks[what]).filter(([d]) => !isInside(d, own))), [own]: when } });
    try {
      await api(`decks/${connection}/${what}`, { body: { deck: own, when, inside: true } });
      saved(true);
    } catch (err) {
      saved(false);
      setPicks(before);
      setError((err as Error).message);
    }
  };
  const { size, smaller, larger } = useCardSize(connection, own, card?.deck ?? "");
  const flip = (to: "audio" | "card") => setDrawer(drawer === to ? null : to);
  /** Whatever is done with the card, scrolling it included, is also the end of choosing something above it. A tap that is not on a button does nothing else. */
  const putAway = drawer ? {
    onClickCapture: (e: TapEvent) => { if (!(e.nativeEvent.composedPath()[0] as Element).closest("button")) e.stopPropagation(); closeDrawer(); },
    onPointerCancel: closeDrawer, onWheel: closeDrawer,
  } : undefined;
  /** Null where a phone on silent is not something to choose about. */
  const [silence, setSilence] = useState<boolean | null>(null);
  useEffect(() => { if (hasSilence()) setSilence(playsInSilence()); }, []);
  const hasAudio = card !== null && heard && (turn!.chosen || silence !== null);
  const play = (what: CardSound[]) => { allowSounds(); void player.current?.play(what); };
  const replay = useCallback(() => void player.current?.play(again), [again]);
  const [taps, chooseTap] = useCardTaps();
  const tap = () => {
    // A word that is open goes first, as it does beside a video.
    if (picked) return close();
    if (side === "front") return taps.front === "play" && again.length ? play(again) : show();
    if (taps.back === "play") play(again);
    else if (taps.back === "usual" && usual) void answer(usual);
  };
  /** What each choice for a tap is called, as far as this card has it. */
  const tapNames: { [Side in keyof Taps]: Partial<Record<Taps[Side], string>> } = {
    front: { show: "Shows answer", ...(heard && { play: "Plays audio" }) },
    back: { nothing: "Nothing", ...(heard && { play: "Plays audio" }), ...(card && usual && { usual: `Answers ${card.answers[usual - 1]!.label}` }) },
  };

  const router = useRouter();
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
    // So that the page does not open with the choice again.
    if (chooses.current) router.replace(`/cards?${new URLSearchParams({ c: connection, deck })}`);
    if (chosen.current) begun(chosen.current);
    else if (chooses.current) speak();
    chosen.current = null;
    chooses.current = false;
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (choosing) return;
      // Inside the card as well, which is closed off from the page.
      const on = e.composedPath()[0] as HTMLElement;
      if (e.altKey || e.repeat || on.matches("input, select, textarea")) return;
      const undoes = e.key.toLowerCase() === "z";
      if ((e.metaKey || e.ctrlKey) && !undoes) return;
      if (undoes) void undo();
      else if (e.key === "r") replay();
      else if (e.key === "k") setBare(seat);
      else if (e.key === "Escape" && drawer) setDrawer(null);
      else if (e.key === "@" && turn?.suspends) { if (!card) return; setDrawer("card"); tapRest(); }
      else if (e.key === " " || e.key === "Enter") {
        // A button that is focused does what it says.
        if (on.closest("button, a, summary, audio, video, [role=button]") || !card) return;
        if (side === "front") show();
        else if (usual) void answer(usual);
        else return;
      } else if (offered.includes(Number(e.key))) void (side === "front" ? show() : answer(Number(e.key)));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [turn, card, seat, side, usual, offered, choosing, show, answer, undo, replay, tapRest, drawer]);

  const left = turn ? total(turn.due) : 0;
  const leaf = turn && leafOf(turn.name);
  const [today] = useState(() => String(Date.now()));
  return (
    <div ref={frame} className="watch study" data-asks={card?.asks ? true : undefined} data-lookup={picked ? true : undefined} data-answers={side === "back" ? offered.length : undefined} data-larger={size > 1 || undefined}>
      <div className="study-top">
      <header className="study-head">
        <Back href="/cards" />
        <h1 className="one-line" title={turn ? deckLabel(turn.name) : undefined}>{leaf ?? "Flashcards"}</h1>
        {canUndo && <Tool name={last?.rests ? "Undo suspend" : "Undo last answer"} icon={ICON.undo} className="pop-in" disabled={busy} onClick={() => void undo()} />}
        {hasAudio && <Tool name="Audio options" icon={ICON.sound} aria-expanded={drawer === "audio"} onClick={() => flip("audio")} />}
        {card && <Tool name="Card options" className="letters" aria-expanded={drawer === "card"} onClick={() => flip("card")}><LettersIcon /></Tool>}
        {card && turn!.more && <Tool name="Custom study" icon={ICON.practice} aria-haspopup="dialog" disabled={busy} onClick={() => setChoosing(true)} />}
        {/* Fills up as the deck gets done. */}
        {card && <span className="study-share"><Tiny key={done.cards} size={24} share={Math.max(0.02, done.cards / (done.cards + left))} /></span>}
      </header>
      {hasAudio && (
        <Unfold open={drawer === "audio"}>
          <div className="options">
            {turn!.chosen && (
              <Pick label="Play audio" value={PLAY_LABELS[card!.play]}>
                <select disabled={busy} value={card!.play} onChange={(e) => { allowSounds(); void choose("play", e.target.value as Play); }}>{PLAYS.map((p) => <option key={p} value={p}>{PLAY_LABELS[p]}</option>)}</select>
              </Pick>
            )}
            {silence !== null && (
              <SwitchRow label={"Audio in silent\u00a0mode"} note={"Pauses music from other\u00a0apps"} on={silence} onChange={(on) => { playInSilence(on); setSilence(on); }} />
            )}
          </div>
        </Unfold>
      )}
      {card && (
        <Unfold open={drawer === "card"}>
          <div className="options">
            <div className="switch-row">Card size<TextSize label="Card size" thing="card" smaller={smaller} larger={larger} /></div>
            {card.kana && (
              <Pick label="Kana" value={KANA_LABELS[card.kana]}>
                <select disabled={busy} value={card.kana} onChange={(e) => void choose("kana", e.target.value as Kana)}>{KANA.map((k) => <option key={k} value={k}>{KANA_LABELS[k]}</option>)}</select>
              </Pick>
            )}
            {canHide(card.answers) && (
              <div className="switch-row several-row">
                Answer{"\u00a0"}buttons
                <Several label="Answer buttons" options={card.answers.map(({ label, grade }, i) => ({ value: label, grade, on: offered.includes(i + 1), fixed: offered.includes(i + 1) && isLast(offered, known, i + 1) }))} onTurn={(turned, on) => hide(card.answers.map((a) => a.label).filter((label, i) => (label === turned ? !on : !offered.includes(i + 1))))} />
              </div>
            )}
            {(["front", "back"] as const).map((on) => {
              const names: Partial<Record<string, string>> = tapNames[on], first = Object.values(names)[0]!;
              return Object.keys(names).length > 1 && (
                <Pick key={on} label={on === "front" ? "Tap on question" : <span>Tap on answer{drawn.lines.length > 0 && canLookUp && <span className="switch-note">Beside its{"\u00a0"}words</span>}</span>} value={names[taps[on]] ?? first}>
                  <select value={names[taps[on]] ? taps[on] : TAPS[on][0]} onChange={(e) => chooseTap({ [on]: e.target.value })}>{TAPS[on].map((t) => names[t] && <option key={t} value={t}>{names[t]}</option>)}</select>
                </Pick>
              );
            })}
            {turn!.suspends && (
              <button ref={rest} type="button" className="switch-row row-button" data-armed={resting || undefined} disabled={busy} aria-keyshortcuts="@" onClick={tapRest}>
                <span className="turns" data-turned={resting || undefined}><span aria-hidden={resting}>Suspend card</span><span aria-hidden={!resting}>Tap again to suspend</span></span><Icon key={String(resting)} d={resting ? ICON.check : ICON.rest} size={20} weight={resting ? 2.6 : undefined} />
              </button>
            )}
          </div>
        </Unfold>
      )}
      </div>
      {error && <Notice tone="error">{error}{!turn && <> <button type="button" className="link" onClick={() => void step({}, null)}>Try{"\u00a0"}again</button></>}</Notice>}
      {!turn ? !error && <Soon><Filling label="Getting the cards" /></Soon> : card ? (
        <>
          <div className="study-pile" data-gives data-more={left > 1 || undefined} {...putAway}>
            <span ref={hint} className="study-undo" aria-hidden><Icon d={ICON.undo} size={22} /></span>
            <div ref={top} className="study-card">
              <section ref={box} className="study-page" tabIndex={-1} aria-label={side === "front" ? "Question" : "Answer"} data-side={side}>
                <CardFace card={card} side={side} accent={accents[card.id] ?? null} readings={card.kana === "shown" ? readings[card.id] ?? null : null} bared={bared} size={size} file={file} segmenter={segmenter} match={match} onDrawn={setDrawn} onPlay={(s) => play([s])} onTap={tap} onBare={() => setBare(seat)} onWord={(line, index) => (canLookUp && card.language ? pick(line, index) : tap())} />
              </section>
              <div className="study-foot">
                {buttons.length > 0 && (
                  <div className="study-sounds" role="group" aria-label="Audio">
                    {buttons.map((s, i) => <button key={i} type="button" aria-label={buttons.length > 1 ? `Play sound ${i + 1} of ${buttons.length}` : "Play sound"} data-playing={(playing && same(s)(playing)) || undefined} onClick={() => play([s])}><Icon d={ICON.sound} size={20} /></button>)}
                  </div>
                )}
                <p className="study-left">
                  {/* As in Anki: how many of each kind are left, with the kind of this card underlined. */}
                  {KINDS.filter(([kind]) => turn.due[kind] > 0).map(([kind, name]) => <span key={kind} data-kind={kind} data-on={card.kind === kind || undefined}>{turn.due[kind].toLocaleString("en")}<span>{"\u00a0"}{name.replace("to\u00a0", "")}</span></span>)}
                </p>
              </div>
            </div>
          </div>
          <div className="study-bar">
            {card.asks && <p className="study-asks">{side === "back" && card.asks}</p>}
            {side === "front" ? <button type="button" className="button primary" disabled={busy} onClick={show}>Show answer</button> : (
              card.answers.map((a, i) => offered.includes(i + 1) && <button key={a.label} type="button" className="button" data-grade={a.grade} aria-disabled={busy || undefined} onClick={() => void answer(i + 1)}><span>{offered.length > 4 && <Icon d={i + 1 < known ? ICON.cross : ICON.check} size={15} weight={2.6} />}{a.label}</span>{a.wait && <small>{a.wait}</small>}</button>)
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
              {side === "front" ? <><dt><kbd>Space</kbd></dt><dd>Show answer</dd></> : card.answers.map((a, i) => offered.includes(i + 1) && <div key={a.label} style={{ display: "contents" }}><dt><kbd>{i + 1}</kbd></dt><dd>{a.label}{i + 1 === usual && <> <kbd>Space</kbd></>}</dd></div>)}
              {again.length > 0 && <><dt><kbd>R</kbd></dt><dd>Play again</dd></>}
              {drawn.covered && !bared && <><dt><kbd>K</kbd></dt><dd>Show kana</dd></>}
              {turn!.suspends && <><dt><kbd>@</kbd></dt><dd>Suspend</dd></>}
              {canUndo && <><dt><kbd>Z</kbd></dt><dd>Undo</dd></>}
            </dl>
          </Card>
        </aside>
      )}
    </div>
  );
}
