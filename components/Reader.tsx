"use client";

import Link from "next/link";
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent as KeyPress, type MouseEvent, type ReactNode } from "react";
import { clock } from "@/lib/format";
import type { Marker } from "@/lib/known";
import { languageName } from "@/lib/languages";
import { popsUpOver } from "@/lib/popup";
import { SUBTITLE_SIZES } from "@/lib/subtitleSize";
import { isTimed, lineAt } from "@/lib/subtitles";
import { C, R } from "@/lib/theme";
import type { Line } from "@/lib/transcripts";
import { whenSaid } from "@/lib/whenSaid";
import { VideoButtons } from "./AboutVideo";
import { BottomSheet } from "./BottomSheet";
import { Icon, ICON } from "./Icon";
import { Filling, Quiet } from "./Lively";
import { nearestWord, pieces, read, useHeldPlace, useInView, useLookup, useParts, useSheetFrame, Words, type Picked, type PickInLine, type Source } from "./Lookup";
import { Divider } from "./Divider";
import { useOwnKeys } from "./ownKeys";
import { toggle, typing } from "./playerKeys";
import { SideTools } from "./SideTools";
import { ScreenContext, onItsSide, useFullScreen, type Listen, type ScreenState } from "./Screen";
import { SaveSheet, useKeeping, type Keep } from "./SaveTool";
import { closeCorner, useTurn, useWhere } from "./Stage";
import { useTicking, type Ticking } from "./ticking";
import { Tool } from "./Tools";
import { LettersIcon, TranscriptOptions, useAfterLine, useFurigana, usePopup, useTextSize, useVeil, useWordPauses } from "./TranscriptOptions";
import { HAS_KEYS, useMedia } from "./useMedia";
import { useSheetPlace } from "./useSheetPlace";
import { ShareRing, useVocabulary, VideoWords } from "./VideoWords";
import { useBigVideo, useSubtitlePrefs, useViews } from "./videoViews";
import { KEYS, useWordKeys } from "./wordKeys";
import { KeyList } from "./KeyList";
import { HAS_ROOM, WordPopup } from "./WordPopup";
import { Card } from "./ui";
import type { Ruby } from "@/lib/ruby";

/**
 * A video with its transcript: follows along, and looks up any word tapped.
 * Knows nothing about where the video comes from. Without one, the lines are the
 * words of a song that another app plays.
 */

/** What a line does while it is blurred: any tap on it shows it, and none looks up a word nobody can read yet. */
const veil = (onLift: () => void, inList = false) => ({
  "data-veiled": true, role: "button", tabIndex: inList ? -1 : 0, "aria-label": "Show this line",
  onClick: (e: MouseEvent) => { e.stopPropagation(); onLift(); },
  onKeyDown: (e: KeyPress) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); onLift(); } },
});

const TranscriptLine = memo(function TranscriptLine({ id, line, rubies, number, time, current, repeats, veiled, picked, matched, looking, segmenter, marker, onSeek, onGoOn, onLift, onPick, lookup, language }: {
  /** What its time is: something to tap, something to read, or left out for lines without one. */
  time: "tap" | "read" | null;
  /** Of all the lines, for the time of one to be read out along with what is said there. */
  id: string;
  line: Line; rubies: Ruby[] | undefined; number: number; current: boolean; repeats: boolean; veiled: boolean; onGoOn: () => void; onLift: (line: number) => void; picked: Picked | null; matched: [number, number] | null; looking: boolean; segmenter: Intl.Segmenter | null; marker: Marker | null; lookup: boolean; language: string;
  onSeek: (seconds: number, line: number) => void; onPick: PickInLine;
}) {
  const parts = useParts(line.text, rubies, language, segmenter, marker);
  return (
    <li data-line={number} data-current={current || undefined} aria-current={current || undefined} data-read={rubies ? true : undefined} data-looking={looking || undefined} className="line">
      {repeats
        ? <button type="button" tabIndex={-1} className="repeats" onClick={onGoOn} aria-label="Stop repeating" title="Stop repeating"><Icon d={ICON.again} size={17} weight={2.4} /></button>
        : time === "tap" ? <button type="button" tabIndex={-1} onClick={() => onSeek(line.start, number)} aria-label={`Play from ${clock(line.start)}`} aria-describedby={veiled ? undefined : `${id}-${number}`}>{clock(line.start)}</button>
        : time && <time>{clock(line.start)}</time>}
      <p id={`${id}-${number}`} lang={language} {...(veiled ? veil(() => onLift(number), true) : null)} onClick={veiled ? veil(() => onLift(number)).onClick : lookup ? (e) => { const word = nearestWord(e); if (word) onPick(number, Number(word.dataset.index)); } : undefined}>
        {lookup ? <Words parts={parts} rubies={rubies} picked={picked?.index ?? null} matched={matched} veiled={veiled} inList onPick={(index, from) => onPick(number, index, from)} /> : line.text}
      </p>
    </li>
  );
});

/** All the lines, which can be more than a thousand. The page around them is drawn again four times a second while the video plays, and what is on screen here changes only with the line that is said. */
const Lines = memo(function Lines({ lines, rubies, current, repeated, covers, picked, matched, looking, ...same }: {
  lines: Line[]; rubies: Ruby[][] | null; current: number; repeated: number; covers: (line: number) => boolean; picked: Picked | null; matched: [number, number] | null; looking: boolean;
} & Pick<ComponentProps<typeof TranscriptLine>, "id" | "time" | "segmenter" | "marker" | "lookup" | "language" | "onSeek" | "onGoOn" | "onLift" | "onPick">) {
  return lines.map((l, i) => {
    const open = picked?.line === i;
    return <TranscriptLine key={i} {...same} line={l} rubies={rubies?.[i]} number={i} current={i === current} repeats={i === repeated} veiled={covers(i)} picked={open ? picked : null} matched={open ? matched : null} looking={open && looking} />;
  });
});

/** About how many letters wide a text is, counting a kanji or kana as one. */
const letters = (text: string) => [...text].reduce((sum, c) => sum + (c >= "\u1100" ? 1 : 0.56), 0);

/**
 * Makes the rows of a subtitle about equally long: as narrow as it gets without
 * taking another row. Safari ignores `text-wrap: balance` where each row has a
 * background of its own.
 */
function evenOut(line: HTMLElement) {
  line.style.maxWidth = "";
  if (line.lastElementChild!.getClientRects().length < 2) return;
  const height = line.offsetHeight;
  let fits = line.offsetWidth, tooNarrow = 0;
  while (fits - tooNarrow > 1) {
    const width = Math.round((fits + tooNarrow) / 2);
    line.style.maxWidth = `${width}px`;
    if (line.offsetHeight > height || line.scrollWidth > line.clientWidth) tooNarrow = width;
    else fits = width;
  }
  // In letters, for the rows to stay as they are when the text changes its size.
  line.style.maxWidth = `min(100%, ${(fits + 0.5) / parseFloat(getComputedStyle(line).fontSize)}em)`;
}

/**
 * What a subtitle says, on a background as wide as the words on each row. The
 * rows overlap to look like one piece, which a see-through color would give away.
 * So the background is solid and drawn behind a second copy of the words, and
 * that copy is made see-through as a whole. `copy` has to break into the same rows.
 */
function OnBackground({ children, copy = children }: { children: ReactNode; copy?: ReactNode }) {
  return (
    <>
      <span className="subtitle-back" aria-hidden><span className="subtitle-rows">{copy}</span></span>
      <span className="subtitle-rows">{children}</span>
    </>
  );
}

/** The line being spoken, over the video or under it. */
const Subtitle = memo(function Subtitle({ line, rubies, number, veiled, onLift, picked, matched, looking, segmenter, marker, lookup, language, onPick, turned, ref }: {
  line: Line; rubies: Ruby[] | undefined; number: number; veiled: boolean; onLift: (line: number) => void; picked: number | null; matched: [number, number] | null; looking: boolean; segmenter: Intl.Segmenter | null; marker: Marker | null; lookup: boolean; language: string;
  onPick: PickInLine; turned: () => boolean; ref: React.RefObject<HTMLParagraphElement | null>;
}) {
  const parts = useParts(line.text, rubies, language, segmenter, marker);
  // Once the words are there, since a word does not break and the text alone does.
  useLayoutEffect(() => {
    const p = ref.current!;
    evenOut(p);
    const resized = new ResizeObserver(() => evenOut(p));
    resized.observe(p.parentElement!);
    return () => resized.disconnect();
  }, [ref, parts, lookup]);
  return (
    <p ref={ref} lang={language} data-read={rubies?.length ? true : undefined} data-looking={looking || undefined} className="subtitle" style={{ "--letters": letters(line.text) } as React.CSSProperties} {...(veiled ? veil(() => onLift(number)) : null)} onClick={veiled ? veil(() => onLift(number)).onClick : lookup ? (e) => { e.stopPropagation(); const word = nearestWord(e, turned()); if (word) onPick(number, Number(word.dataset.index)); } : undefined}>
      <OnBackground copy={lookup ? pieces(parts, picked, matched).map((p) => <span key={p.index} className={p.isWord ? "whole" : undefined}>{read(p, rubies)}</span>) : line.text}>
        {lookup ? <Words parts={parts} rubies={rubies} picked={picked} matched={matched} veiled={veiled} onPick={(index, from) => onPick(number, index, from)} /> : line.text}
      </OnBackground>
    </p>
  );
});

/** Pixels under a subtitle that a word can open into, rather than over the picture above it. */
const ROOM_BELOW = 200;

/**
 * The line to show as a subtitle. Read from the player every frame while it
 * plays, because the position the page keeps moves only four times a second,
 * which is late enough to see.
 */
function useLineNow(lines: Line[] | null | undefined, controls: Controls, position: Ticking, active: boolean, running: boolean) {
  const [line, setLine] = useState(-1);
  const rests = useTicking(position, (now) => (running ? null : now));
  useEffect(() => {
    if (!active || !lines?.length) return setLine(-1);
    const find = () => setLine(lineAt(lines, controls.time?.() ?? position.now()));
    find();
    if (!running) return;
    let frame = requestAnimationFrame(function tick() { find(); frame = requestAnimationFrame(tick); });
    return () => cancelAnimationFrame(frame);
  }, [lines, controls, position, rests, active, running]);
  return line;
}

/** Where an element is inside a positioned one, unaffected by turning the whole thing on its side. */
function offsetIn(el: HTMLElement, within: HTMLElement) {
  let left = 0, top = 0;
  for (let at: HTMLElement | null = el; at && at !== within; at = at.offsetParent as HTMLElement | null) { left += at.offsetLeft; top += at.offsetTop; }
  return { left, top };
}

const HOLD_AFTER_SCROLL = 5000;

/** `line` is the number of the line that was tapped, when that is what moved the video. */
export type Controls = {
  seek(seconds: number, line?: number): void; play(): void; pause(): void;
  /** Whether it is meant to be playing, even while it still loads. */
  wanted(): boolean;
  /** Where the video is this moment, when the player can say. */
  time?(): number | null;
};
/** Of one that its own buttons can also move without starting or stopping it. */
export type VideoControls = Controls & { go(seconds: number): void };

export function Reader({ video, words: wordsOf, overlay, listening, drawOver: coverable = true, about, steps, listen = null, options, onOptionsClose, lines, missing, note, automatic = false, language, position, playing, controls, jumps = true, cite, heard, corner, keep, onReading }: {
  /** Left out for a song, which plays in an app of its own. */
  video?: ReactNode;
  /** The player's own buttons, drawn over the video. */
  overlay?: ReactNode;
  /** Takes the place of the picture and of what is drawn over it, while somebody only listens. */
  listening?: ReactNode;
  /** Whether subtitles and words may go over the video. YouTube's terms forbid covering its player, so there they go beside it. */
  drawOver?: boolean;
  /** What it is called, over the picture. For a song, all that stands beside its words. */
  about: ReactNode;
  steps?: ReactNode; listen?: Listen | null;
  /** What this video has of its own among the options of the transcript, such as other subtitles. */
  options?: ReactNode;
  onOptionsClose?: () => void;
  /** Undefined while loading, null when there is none. `missing` says why, and can open the options to do something about it. */
  lines: Line[] | null | undefined; missing: (openOptions: () => void) => ReactNode; note?: string;
  /**
   * Whether the lines are automatic captions, which are cut by time, often in
   * the middle of a word. Lines people wrote end where a phrase does, and a
   * word looked up there stays on its line.
   */
  automatic?: boolean;
  language: string; position: Ticking; playing: boolean; controls: Controls;
  /** Whether tapping the time of a line does something. */
  jumps?: boolean;
  /** What a saved word remembers about where it came from. */
  cite: (line: Line) => Source;
  /** The video and sound track, when the audio of a sentence can be cut from it for the card. */
  heard?: { connection: string; item: string; audio: string } | { youtube: string };
  /** Where the server has the words that are said in it. Left out for languages it does not count them in. */
  words?: string;
  /** For the corner of other pages: what plays, the way back to it, and whether the system already shows it in a window. */
  corner: { title: string; href: string; elsewhere?: boolean };
  /** Left out for a song, which is not kept. */
  keep?: Keep;
  /** Told while a word or a menu is open, which something else should not take away. */
  onReading?: (reading: boolean) => void;
}) {
  const where = useWhere();
  const showing = where === "page";
  const song = !video, only = Boolean(listening);
  /** Whether there is a picture. */
  const seen = !song && !only;
  /** Another site's player may not be covered. While somebody only listens, it is not in sight. */
  const drawOver = coverable || only, framed = !drawOver;
  const list = useRef<HTMLUListElement>(null);
  const text = useTextSize();
  /** Which menu is open under the video. A word opened from the list of words goes over it, and closed, the list is there again. */
  const [menu, setMenu] = useState<"options" | "words" | "keep" | null>(null);
  const wordsPlace = useRef({ top: 0, all: false });
  const wordsTall = useRef(false);
  const veiled = useVeil(lines);
  const timed = useMemo(() => Boolean(lines && isTimed(lines)), [lines]);
  const after = useAfterLine(timed ? lines : null, controls, position, playing);
  const passed = useTicking(position, (now) => (lines && timed ? lines.findLastIndex((l) => l.start <= now + 0.15) : -1));
  const current = after.line >= 0 ? after.line : passed;
  const { from: listenFrom, setMode: setAfter } = after;
  const seek = useCallback((seconds: number, line: number) => { listenFrom(line); controls.seek(seconds, line); }, [listenFrom, controls]);
  const goOn = useCallback(() => setAfter("continue"), [setAfter]);

  const screenFrame = useRef<HTMLDivElement>(null);
  const hasKeys = useMedia(HAS_KEYS);
  const turn = useTurn(), waits = turn === "waits";
  const { full: filled, toggle: toggleFull, exit: exitFull, drop: dropFull } = useFullScreen(screenFrame, !coverable, showing, turn !== null, seen);
  const full = showing ? filled : null;
  useEffect(() => { if (waits) dropFull(); else if (!showing) exitFull(); }, [showing, waits, exitFull, dropFull]);
  const pressedInside = useRef(() => {});
  // A phone has no keys to take back. There it is only to hear of a tap.
  useOwnKeys(screenFrame, !drawOver && showing && (Boolean(full) || hasKeys), pressedInside);

  const vocabulary = useVocabulary(wordsOf, lines);
  const { hold: holdPlace, restore } = useHeldPlace(list, () => {
    const box = list.current!, rows = [...box.children] as HTMLElement[];
    const isSeen = (r?: HTMLElement) => r && r.offsetTop + r.offsetHeight > box.scrollTop && r.offsetTop < box.scrollTop + box.clientHeight;
    return isSeen(rows[current]) ? rows[current] : rows.find(isSeen);
  });
  const resize = (by: number) => { holdPlace.current(); text.change(by); };
  const furigana = useFurigana(lines, language, holdPlace, vocabulary.known);
  const [listed, setListed] = useState(false);

  const [frame, followSheet] = useSheetFrame(list);
  const views = useViews(), hasRoom = useMedia(HAS_ROOM);
  /** Without a line that has a time, the transcript is there to say so. */
  const view = !seen || !hasRoom ? null : views.chosen === "line" && lines !== undefined && !timed ? views.lines : views.chosen;
  const pauses = useWordPauses(), popup = usePopup(), [low, setLow] = useState(false), popsUp = popup.on && hasRoom && !song && view !== "line" && !low;
  /** Whether a word opens over the picture, at its line. */
  const overPicture = Boolean(full || (view === "line" && drawOver));
  /** Whether looking something up is what stopped the video, so closing starts it again. */
  const interrupted = useRef(false);
  const { canLookUp, picked, pick, close, isOpen, matched, looking, word, error: saveError, marker, segmenter, saveFromList, isSaved, marks } = useLookup({
    lines, language, cite, rubies: furigana.rubies, words: vocabulary.words, address: wordsOf, frame, closeButton: overPicture ? ".screen-lookup-close" : popsUp ? ".word-popup-close" : ".sheet-close",
    // Only Japanese runs words together with no space between, so only there can one run across lines.
    across: automatic && language === "ja",
    heardAt: heard && ((from, to) => ({ ...heard, ...whenSaid(lines!, from, to, language) })),
    onOpen: (already) => {
      // Not looked at again while it is open, because the lines get taller where its column takes width from the picture.
      if (!already) setLow(view === "below" && !popsUpOver(list.current?.clientHeight ?? 0));
      if (!pauses.on) return;
      // Asked of the player, because a video that still loads after a jump, or after another word was closed, is not playing yet.
      if (!already) interrupted.current = controls.wanted();
      controls.pause();
    },
    onClose: () => { if (interrupted.current) controls.play(); },
  });

  useEffect(() => {
    if (!waits) return;
    interrupted.current = false;
    if (isOpen.current) close();
    setMenu(null);
  }, [waits, close, isOpen]);

  // Follows along, but holds still while a word is open or someone is reading ahead.
  const touched = useRef(0);
  /** The lines were out of sight or have a new place, and may be far from the one that is said. */
  const moved = useRef(false);
  useLayoutEffect(() => { if (where === "corner") { moved.current = true; touched.current = 0; } }, [where]);
  useLayoutEffect(() => { moved.current = true; touched.current = 0; }, [view]);
  // Another text in the place of this one starts at its top. The same lines at other times stay where they are.
  const said = useMemo(() => lines?.map((l) => l.text).join("\n"), [lines]);
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = touched.current = 0; }, [said]);
  useEffect(() => {
    if (picked || current < 0 || Date.now() - touched.current < HOLD_AFTER_SCROLL) return;
    const box = list.current;
    const row = box?.querySelector<HTMLElement>(`[data-line="${current}"]`);
    // Moves only this box. scrollIntoView would also drag the page on a phone.
    if (box && row) box.scrollTo({ top: row.offsetTop - (view === "below" ? Math.min(box.clientHeight / 3, Math.max(0, box.clientHeight - 2 * row.offsetHeight)) : box.clientHeight / 3), behavior: moved.current ? "instant" : "smooth" });
    moved.current = false;
  }, [current, picked, showing, said, view]);
  const hold = () => { touched.current = Date.now(); };
  const id = useId();
  useWordKeys(list, Boolean(lines), hold);

  useLayoutEffect(restore, [restore, text.size, furigana.rubies]);

  // A file chosen a moment ago can arrive while a word is open, which would then be saved with a line it is not from.
  // Not on another page, because closing starts the video again.
  useEffect(() => { if (showing && picked && lines?.[picked.line]?.text !== picked.text) close(); }, [showing, picked, lines, close]);
  const subtitles = useSubtitlePrefs();
  const bigVideo = useBigVideo();
  // Nothing says when a line without a time is on.
  const available = Boolean(lines?.length && timed);
  // Said for a moment where the subtitles go, since a button that does nothing explains nothing on a phone.
  const [explaining, setExplaining] = useState(false);
  useEffect(() => { if (!explaining) return; const timer = setTimeout(() => setExplaining(false), 3500); return () => clearTimeout(timer); }, [explaining]);
  const turnLine = (to: boolean) => { if (to !== (view === "line")) views.choose(to ? "line" : views.lines); };
  const under = view ? view === "below" : bigVideo.big;
  const on = full ? subtitles.on : view ? view === "line" : subtitles.onPage, setOn = full ? subtitles.turn : view ? turnLine : subtitles.turnPage;
  const toggleSubtitles = () => { if (available) setOn(!on); else if (full) setExplaining(true); };
  // Between lines there is nothing to see get bigger, so the new size says its name for a moment.
  const [sizing, setSizing] = useState(0);
  useEffect(() => { if (!sizing) return; const timer = setTimeout(() => setSizing(0), 1500); return () => clearTimeout(timer); }, [sizing]);
  const chooseSubtitles = (size: number | null) => { setOn(size !== null); if (size === null) return; subtitles.resize(size); setSizing(Date.now()); };
  const subtitlesUp = seen && showing && on && available;
  /** Tells the styles how tall they are, for the play button to stay clear of them. */
  const measureSubtitles = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const screen = screenFrame.current;
    const watcher = new ResizeObserver(() => screen?.style.setProperty("--subtitles-height", `${el.offsetHeight}px`));
    watcher.observe(el);
    return () => { watcher.disconnect(); screen?.style.removeProperty("--subtitles-height"); };
  }, [screenFrame]);
  const spoken = useLineNow(lines, controls, position, subtitlesUp, playing);
  const lookingUp = Boolean(overPicture && picked);
  const shownLine = picked && (full || view === "line") ? picked.line : after.line >= 0 ? after.line : spoken;
  // Missing for a moment when a shorter file has just replaced a longer one.
  const subtitleLine = subtitlesUp ? lines?.[shownLine] : undefined;
  const turned = useCallback(() => Boolean(screenFrame.current && onItsSide(screenFrame.current)), []);

  // The word opens above its line, as near the word as the edges allow. Measured by
  // layout rather than on screen, which is turned on its side in a phone held upright.
  const subtitle = useRef<HTMLParagraphElement>(null);
  const [spot, setSpot] = useState<{ x: number; above: number; under: number; below: boolean } | null>(null);
  const place = useCallback(() => {
    const box = screenFrame.current, line = subtitle.current;
    if (!box || !line) return setSpot(null);
    const word = line.querySelector<HTMLElement>('[data-active="true"]') ?? line;
    const top = offsetIn(line, box).top;
    const under = top + line.offsetHeight;
    setSpot({ x: offsetIn(word, box).left + word.offsetWidth / 2, above: box.clientHeight - top, under, below: box.clientHeight - under >= ROOM_BELOW });
  }, []);
  useLayoutEffect(() => {
    const box = screenFrame.current;
    if (!lookingUp || !drawOver || !box) return;
    place();
    const resized = new ResizeObserver(place);
    resized.observe(box);
    return () => resized.disconnect();
  }, [lookingUp, drawOver, picked, subtitles.size, place]);

  const toLine = (by: number) => { const line = Math.max(0, current + by), to = lines?.[line]; if (to && current + by >= -1) seek(to.start, line); };
  const answers: Record<string, () => void> = {
    ...((full || lookingUp) && { escape: () => { if (picked) close(); else exitFull(); } }),
    ...(seen && { f: toggleFull, c: toggleSubtitles }),
    ...(!song && { "?": () => setListed(true) }),
    // The key YouTube has for its wide picture.
    ...(view && !full && { t: () => views.choose(view === "below" ? "beside" : "below") }),
    // As in Language Reactor, where many know them from.
    ...(timed && jumps && { a: () => toLine(-1), s: () => { if (current >= 0) toLine(0); }, d: () => toLine(1) }),
  };
  const answersNow = useRef(answers);
  answersNow.current = answers;
  useEffect(() => {
    if (!showing) return;
    const key = (e: KeyboardEvent) => {
      const answer = typing(e) || (e.target as Element).closest?.("dialog") ? undefined : answersNow.current[e.key.toLowerCase()];
      if (!answer) return;
      e.preventDefault();
      // Held down a little too long, Escape would close the word and leave full screen as well.
      if (e.repeat && e.key === "Escape") return;
      answer();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [showing]);

  const keeping = useKeeping(keep);
  const tools = <>
    {vocabulary.share !== null && <Tool name={`${vocabulary.share}% known`} className="pop-in" aria-expanded={menu === "words"} onClick={() => { if (menu === "options") onOptionsClose?.(); setMenu(menu === "words" ? null : "words"); }}><ShareRing share={vocabulary.share} /></Tool>}
    {(lines || options) && <Tool name={song ? "Lyrics options" : "Transcript options"} aria-expanded={menu === "options"} onClick={() => { if (menu === "options") onOptionsClose?.(); setMenu(menu === "options" ? null : "options"); }}><LettersIcon /></Tool>}
  </>;
  const screenState: ScreenState = {
    views: view && { now: view, line: lines === undefined || available, choose: views.choose }, tools: view === "below" ? tools : null, steps, listen, framed,
    big: !seen || view || full ? null : { on: bigVideo.big, pressed: bigVideo.pressed, toggle: bigVideo.toggle },
    full, toggle: toggleFull, lookingUp, subtitles: { on: on && available, size: subtitles.size, available, toggle: toggleSubtitles, choose: chooseSubtitles },
    keeping: keep ? { kept: keeping.kept, open: menu === "keep", toggle: () => { if (menu === "options") onOptionsClose?.(); if (menu === "keep") return setMenu(null); if (picked) close(); void keeping.look().then(() => setMenu("keep")); } } : null,
  };

  /** A sheet can cover all of the transcript, never the video. */
  const belowVideo = () => frame.current!.querySelector(song ? ".about" : ".screen")!.getBoundingClientRect().bottom + 8;

  useInView(list, picked ?? menu, (box) => box.querySelector<HTMLElement>(`[data-line="${picked?.line ?? current}"]`));

  const { share, least } = SUBTITLE_SIZES[subtitles.size]!;
  const reading = Boolean(picked || menu);
  /** Whether something is open that is not at its line. */
  const opened = Boolean((picked && !overPicture && !popsUp) || menu);
  useSheetPlace(frame, opened && !full && (view === "below" || view === "line") ? view : null, drawOver);
  /** A word takes the place of a menu, unless it opens at its line. */
  const covered = picked && (overPicture || !popsUp);
  useEffect(() => { onReading?.(reading); return () => onReading?.(false); }, [onReading, reading]);

  // Pressing play on the video itself means the same as closing. A video that only had to load goes on by itself.
  const stopped = useRef(true);
  useEffect(() => {
    if (song) return;
    if (!playing) stopped.current = pauses.on || !controls.wanted();
    else if (stopped.current) { stopped.current = false; if (isOpen.current) close(); interrupted.current = false; }
  }, [song, playing, close, pauses.on, controls]);

  const subtitleText = explaining
    ? <p className="subtitle"><OnBackground>{lines === undefined ? "Still getting the subtitles" : lines && !timed ? "These lyrics have no\u00a0times" : `No ${languageName(language)} subtitles for this video yet`}</OnBackground></p>
    : subtitleLine
      ? <Subtitle ref={subtitle} line={subtitleLine} rubies={furigana.rubies?.[shownLine]} number={shownLine} veiled={veiled.covers(shownLine)} onLift={veiled.lift} picked={picked?.line === shownLine ? picked.index : null} matched={matched} looking={looking} segmenter={segmenter} marker={marker} lookup={canLookUp} language={language} onPick={pick} turned={turned} />
      : sizing && subtitlesUp
        ? <p className="subtitle"><OnBackground>{SUBTITLE_SIZES[subtitles.size]!.name}</OnBackground></p>
        : null;

  const menus = (
    <>
      {picked && !overPicture && !popsUp && (
        <BottomSheet label="Dictionary" about={`${picked.line}/${picked.index}`} grows={{ top: belowVideo }} onSlide={followSheet} onClose={close}>
          {word}
        </BottomSheet>
      )}
      {!covered && menu === "words" && vocabulary.words && (
        <BottomSheet label="Words" about="words" grows={{ top: belowVideo, anywhere: true, kept: wordsTall }} onSlide={followSheet} onClose={() => { wordsTall.current = false; setMenu(null); }}>
          <VideoWords
            vocabulary={vocabulary} language={language} isSaved={isSaved} error={saveError} place={wordsPlace}
            onOpen={(w) => pick(w.spots[0]!, w.spots[1]!)} onSave={(w) => void saveFromList(w)}
          />
        </BottomSheet>
      )}
      {!covered && menu === "keep" && (
        <BottomSheet label="Save" about="keep" grows={{ top: belowVideo, anywhere: true }} onSlide={followSheet} onClose={() => setMenu(null)}>
          {(leave) => <SaveSheet keep={keep!} keeping={keeping} leave={leave} />}
        </BottomSheet>
      )}
      {!covered && menu === "options" && (
        <BottomSheet label={song ? "Lyrics options" : "Transcript options"} about="options" grows={{ top: belowVideo }} onSlide={followSheet} onClose={() => { setMenu(null); onOptionsClose?.(); }}>
          {lines ? (
            <TranscriptOptions
              text={{ larger: text.largest ? undefined : () => resize(1), smaller: text.smallest ? undefined : () => resize(-1) }}
              marks={marks} furigana={language === "ja" ? furigana : null} popup={hasRoom && canLookUp && !song ? popup : undefined} veil={veiled} pauses={song || !canLookUp ? undefined : pauses} after={song || !timed ? undefined : after} onKeys={song || !hasKeys ? undefined : () => setListed(true)}
            >
              {options}
            </TranscriptOptions>
          ) : options}
        </BottomSheet>
      )}
    </>
  );

  return (
    <ScreenContext.Provider value={screenState}>
    <div ref={frame} className="watch" data-lookup={opened || undefined} data-big={(seen && !view && bigVideo.big) || undefined} data-view={view ?? undefined} data-only={only || undefined} data-over={drawOver || undefined} data-song={song || undefined}
      style={(view === "line" ? { "--least": `${least}px`, "--line-share": share / 100, "--line-tall": furigana.rubies ? 2.05 : 1.5 } : view === "below" ? { "--text-size": `${text.size}px`, "--text-tall": furigana.rubies ? 2.2 : 1.65 } : undefined) as React.CSSProperties | undefined}
    >
      <div className="watch-main">
        <div className="about">{about}</div>
        {/* Keeps the video's place in the page while it fills the screen, for it to come back to. */}
        {video && <div className="screen-place">
          <div
            ref={screenFrame} tabIndex={-1} className="screen" data-full={full ?? undefined} data-over={drawOver || undefined} data-side={framed || undefined} data-only={only || undefined} data-lines={(subtitles.on && available) || undefined} data-corner={where === "corner" || undefined} data-elsewhere={corner.elsewhere || undefined}
            style={{ "--least": `${least}px`, "--subtitle": `${share}cqmin`, "--subtitle-on-page": `min(${(share * 9) / 16}cqi, ${share}cqb)`, ...(spot ? { "--x": `${spot.x}px`, "--above": `${spot.above}px`, "--under": `${spot.under}px` } : null) } as React.CSSProperties}
          >
            {video}
            {listening || overlay}
            {lookingUp && <div className="screen-dismiss" onClick={close} />}
            {(full || subtitlesUp) && (drawOver ? subtitleText : subtitlesUp || explaining) && <div ref={measureSubtitles} className="subtitles" data-note={(!drawOver && !subtitlesUp) || undefined}>{subtitleText}</div>}
            {where === "corner" && (
              <>
                {drawOver && <Link href={corner.href} prefetch={false} className="corner-picture" aria-hidden tabIndex={-1} />}
                <div className="corner-row">
                  <Link href={corner.href} prefetch={false} className="corner-title">{corner.title}</Link>
                  <Tool name={playing ? "Pause" : "Play"} icon={playing ? ICON.pause : ICON.play} size={22} onClick={() => toggle(controls)} />
                  <Tool name="Close" icon={ICON.cross} onClick={closeCorner} />
                </div>
              </>
            )}
            {full && !overlay && <SideTools frame={screenFrame} playing={playing} busy={explaining} pressed={pressedInside} onLeave={() => exitFull()} />}
            {lookingUp && (
              <div className="screen-lookup" role="dialog" aria-label="Dictionary" data-below={(drawOver && spot?.below) || undefined}>
                <Tool name="Close" icon={ICON.cross} className="screen-lookup-close" onClick={close} />
                {word}
              </div>
            )}
          </div>
        </div>}
        {!view && menus}
      </div>
      {seen && view !== "line" && <Divider key={String(under)} under={under} hold={holdPlace} restore={restore} />}
      <Card style={{ padding: "var(--inside, 6px 4px 4px 8px)", borderWidth: "var(--border, 1px)", borderRadius: `var(--round, ${R.card}px)` }}>
        {(song || view === "beside") && <div className="transcript-head">
          {/* The note goes under the title when the buttons need the room. */}
          <div className="transcript-title">
            <h2 style={{ fontSize: 16 }}>{song ? "Lyrics" : "Transcript"}</h2>
            {note && <span style={{ fontSize: 13, color: C.muted }}>{note}</span>}
          </div>
          <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", flex: "none" }}>
            {tools}
          </span>
        </div>}
        {lines === undefined ? <Filling label={song ? "Getting the lyrics" : "Getting the transcript"} /> : lines === null ? <div style={{ padding: "4px 8px 8px" }}><Quiet>{missing(() => setMenu("options"))}</Quiet></div> : (
          <ul ref={list} className="transcript" tabIndex={0} aria-label={song ? "Lyrics" : "Transcript"} aria-description={canLookUp ? KEYS : undefined} data-untimed={!timed || undefined} style={{ position: "relative", "--size": `${text.size}px`, "--time": (lines.at(-1)?.start ?? 0) < 3600 ? "40px" : "52px" } as React.CSSProperties} onTouchMove={hold} onWheel={hold}>
            <Lines
              id={id} lines={lines} rubies={furigana.rubies} current={current} repeated={after.mode === "repeat" ? after.line : -1} covers={veiled.covers} picked={picked} matched={matched} looking={looking}
              time={timed ? (jumps ? "tap" : "read") : null} segmenter={segmenter} marker={marker} lookup={canLookUp} language={language} onSeek={seek} onGoOn={goOn} onLift={veiled.lift} onPick={pick}
            />
          </ul>
        )}
        {!song && !view && <VideoButtons note={note}>{tools}</VideoButtons>}
      </Card>
      {view && menus}
      {listed && showing && <KeyList lines={timed && jumps} picture={seen} views={Boolean(view)} onClose={() => setListed(false)} />}
      {picked && !overPicture && popsUp && <WordPopup key={`${picked.line}/${picked.index}`} line={picked.line} list={list} onClose={close}>{word}</WordPopup>}
    </div>
    </ScreenContext.Provider>
  );
}
