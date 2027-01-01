"use client";

import Link from "next/link";
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent as KeyPress, type MouseEvent, type ReactNode, type RefObject } from "react";
import { clock } from "@/lib/format";
import type { Marker } from "@/lib/known";
import { hasDictionary, languageName } from "@/lib/languages";
import type { PictureLine } from "@/lib/pictureText";
import { popsUpOver } from "@/lib/popup";
import { SUBTITLE_SIZES } from "@/lib/subtitleSize";
import { isTimed, lineAt } from "@/lib/subtitles";
import { C, R } from "@/lib/theme";
import type { Line } from "@/lib/transcripts";
import { whenSaid } from "@/lib/whenSaid";
import { sentenceAround } from "@/lib/bookText";
import { VideoButtons } from "./AboutVideo";
import { BottomSheet } from "./BottomSheet";
import { focusOn } from "./focus";
import { Icon, ICON } from "./Icon";
import { Filling, Quiet } from "./Lively";
import { markedRange, nearestWord, pieces, read, rowEnds, useHeldPlace, useInView, useLookup, useMarker, useParts, useSheetFrame, Words, type Picked, type PickInLine, type Source } from "./Lookup";
import { Divider } from "./Divider";
import { useOwnKeys } from "./ownKeys";
import { besideRow, NoLinesYet, PictureOver, usePicture } from "./PictureText";
import { toggle, typing } from "./playerKeys";
import { SideTools } from "./SideTools";
import { useScreenshots } from "./Screenshot";
import { ScreenContext, onItsSide, useFullScreen, type Listen, type ScreenState } from "./Screen";
import { SaveSheet, useKeeping, type Keep } from "./SaveTool";
import { closeCorner, useTurn, useWhere } from "./Stage";
import { SENT_ALONG } from "./textWords";
import { useTicking, type Ticking } from "./ticking";
import { Tool } from "./Tools";
import { LettersIcon, TranscriptOptions, useAfterLine, usePopup, useTextSize, useVeil, useWordPauses, type Furigana } from "./TranscriptOptions";
import { HAS_KEYS, useMedia } from "./useMedia";
import { useSheetPlace } from "./useSheetPlace";
import { useText } from "./useText";
import { ShareRing, VideoWords } from "./VideoWords";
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

/** A line of a transcript, or one read in a picture, which has rows and no time. */
type Drawn = Pick<Line, "text"> & { start?: number; breaks?: number[] };

const TranscriptLine = memo(function TranscriptLine({ id, line, rubies, number, time, current, repeats, veiled, picked, matched, looking, segmenter, marker, onSeek, onGoOn, onLift, onPick, lookup, language }: {
  /** What its time is: something to tap, something to read, or left out for lines without one. */
  time: "tap" | "read" | null;
  /** Of all the lines, for the time of one to be read out along with what is said there. */
  id: string;
  line: Drawn; rubies: Ruby[] | undefined; number: number; current: boolean; repeats: boolean; veiled: boolean; onGoOn: () => void; onLift: (line: number) => void; picked: Picked | null; matched: [number, number] | null; looking: boolean; segmenter: Intl.Segmenter | null; marker: Marker | null; lookup: boolean; language: string;
  onSeek: (seconds: number, line: number) => void; onPick: PickInLine;
}) {
  const parts = useParts(line.text, rubies, language, segmenter, marker), ends = useMemo(() => rowEnds(line.breaks, rubies), [line.breaks, rubies]);
  const { start = 0 } = line;
  return (
    <li data-line={number} data-current={current || undefined} aria-current={current || undefined} data-read={rubies ? true : undefined} data-looking={looking || undefined} className="line">
      {repeats
        ? <button type="button" tabIndex={-1} className="repeats" onClick={onGoOn} aria-label="Stop repeating" title="Stop repeating"><Icon d={ICON.again} size={17} weight={2.4} /></button>
        : time === "tap" ? <button type="button" tabIndex={-1} onClick={() => onSeek(start, number)} aria-label={`Play from ${clock(start)}`} aria-describedby={veiled ? undefined : `${id}-${number}`}>{clock(start)}</button>
        : time && <time>{clock(start)}</time>}
      <p id={`${id}-${number}`} lang={language} {...(veiled ? veil(() => onLift(number), true) : null)} onClick={veiled ? veil(() => onLift(number)).onClick : lookup ? (e) => { const word = nearestWord(e); if (word) onPick(number, Number(word.dataset.index)); } : undefined}>
        {lookup ? <Words parts={parts} rubies={rubies} ends={ends} picked={picked?.index ?? null} matched={matched} veiled={veiled} inList onPick={(index, from) => onPick(number, index, from)} /> : read({ text: line.text, index: 0 }, undefined, ends)}
      </p>
    </li>
  );
});

/** All the lines, which can be more than a thousand. The page around them is drawn again four times a second while the video plays, and what is on screen here changes only with the line that is said. */
const Lines = memo(function Lines({ lines, rubies, current, repeated, covers, picked, matched, looking, ...same }: {
  lines: Drawn[]; rubies: Ruby[][] | null; current: number; repeated: number; covers: (line: number) => boolean; picked: Picked | null; matched: [number, number] | null; looking: boolean;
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

/** For reading the text in the picture of a video. */
type PictureSource = {
  /** The video and its sound. A picture that is open ends with either. */
  of: string;
  /** Pauses the video and copies what is on screen. Null while there is nothing yet. Left out for another site's player, which a page cannot copy. A screenshot is read for that one. */
  take?: () => HTMLCanvasElement | null;
  /** What a word that was read at a second remembers about where it came from. */
  cite: (seconds: number) => Source;
  /** To be called whenever somebody starts or moves the video, which closes the picture. Its position alone would not tell: a paused player's clock drifts, and a stream that is asked for again starts beside where it was. */
  moved: RefObject<() => void>;
};

/** A block of text can be a page long. Its sentence is enough for a card. */
const sentenceInPicture = (text: string, from: number, to: number) => sentenceAround(text, from, to, "ja").text;

/** Nothing in a picture is blurred. */
const nowhere = () => false;

const isSeen = (row: HTMLElement, box: HTMLElement) => row.offsetTop + row.offsetHeight > box.scrollTop && row.offsetTop < box.scrollTop + box.clientHeight;
const firstSeen = (box: HTMLElement) => ([...box.children] as HTMLElement[]).find((row) => isSeen(row, box));

export function Reader({ video, words: wordsOf, overlay, listening, drawOver: coverable = true, about, steps, listen = null, pictures, inPicture, options, onOptionsClose, lines, missing, note, automatic = false, language, position, playing, controls, jumps = true, cite, heard, corner, keep, onReading }: {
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
  /** Left out where Zuke cannot read it, as in other languages than Japanese, and while only the sound plays. */
  pictures?: PictureSource;
  /** Says whether a picture is open, and a word in it, to whoever wants to leave them alone. */
  inPicture?: RefObject<"picture" | "word" | null>;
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
  /** Told while a word, a menu, or a picture is open, which something else should not take away. */
  onReading?: (reading: boolean) => void;
}) {
  const where = useWhere();
  const showing = where === "page";
  const song = !video, only = Boolean(listening);
  /** Whether there is a picture. */
  const seen = !song && !only;
  /** Another site's player may not be covered. While somebody only listens, it is not in sight. */
  const drawOver = coverable || only, framed = !drawOver;
  const list = useRef<HTMLUListElement>(null), pictureList = useRef<HTMLUListElement>(null);
  const { picture, now: pictureNow, open: readPicture, close: putPictureAway } = usePicture(pictures?.of);
  const pictureLines = picture?.text?.lines ?? null;
  const text = useTextSize();
  /** Which menu is open under the video. A word opened from the list of words goes over it, and closed, the list is there again. */
  const [menu, setMenu] = useState<"options" | "words" | "keep" | null>(null);
  const wordsPlace = useRef({ top: 0, all: false }), writtenWordsPlace = useRef({ top: 0, all: false });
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

  const { hold: holdPlace, restore } = useHeldPlace(list, () => {
    const box = list.current!, row = box.children[current] as HTMLElement | undefined;
    return row && isSeen(row, box) ? row : firstSeen(box);
  });
  const { hold: holdPicture, restore: restorePicture } = useHeldPlace(pictureList, () => firstSeen(pictureList.current!));
  const holdBoth = () => { holdPlace.current(); holdPicture.current(); };
  const resize = (by: number) => { holdBoth(); text.change(by); };
  const spoken = useText<Line | PictureLine>({ lines, language, at: wordsOf, hold: holdPlace }), written = useText<Line | PictureLine>({ lines: pictureLines, language: "ja", at: SENT_ALONG, hold: holdPicture });
  /** What can be looked up now. The transcript stays as it is behind a picture, and so does all that goes by what is said. */
  const shown = picture ? written : spoken, shownList = picture ? pictureList : list, { vocabulary, kana: furigana } = shown;
  const [listed, setListed] = useState(false);

  const [frame, followSheet] = useSheetFrame(shownList);
  const views = useViews(), hasRoom = useMedia(HAS_ROOM);
  /** Without a line that has a time, the transcript is there to say so. */
  const view = !seen || !hasRoom ? null : views.chosen === "line" && lines !== undefined && !timed ? views.lines : views.chosen;
  const pauses = useWordPauses(), popup = usePopup(), [low, setLow] = useState(false), popsUp = popup.on && hasRoom && !song && view !== "line" && !low;
  /** Whether words may go over what is on screen. Another site's player is out of sight behind an open picture. */
  const coverableNow = drawOver || picture !== null;
  /** Whether a word opens over the picture, at its line. */
  const overPicture = Boolean(full || (view === "line" && coverableNow));
  /** Whether looking something up is what stopped the video, so closing starts it again. */
  const interrupted = useRef(false);
  const pictureSource = picture?.source;
  const citeShown = useCallback((line: Line | PictureLine) => pictureSource ?? cite(line as Line), [pictureSource, cite]);
  const { canLookUp, picked, pick, close, isOpen, matched, looking, word, error: saveError, segmenter, saveFromList, isSaved, saved, marks } = useLookup<Line | PictureLine>({
    lines: shown.lines, language: shown.language, cite: citeShown, rubies: furigana.rubies, frame, closeButton: overPicture ? ".screen-lookup-close" : popsUp ? ".word-popup-close" : ".sheet-close",
    // Only Japanese runs words together with no space between, so only there can one run across lines.
    across: !picture && automatic && language === "ja",
    sentenceIn: picture ? sentenceInPicture : undefined,
    // Nobody says what is written in a picture.
    heardAt: picture ? undefined : heard && ((from, to) => ({ ...heard, ...whenSaid(lines!, from, to, language) })),
    onOpen: (already) => {
      // Not looked at again while it is open, because the lines get taller where its column takes width from the picture.
      if (!already) setLow(view === "below" && !popsUpOver(shownList.current?.clientHeight ?? 0));
      if (!pauses.on) return;
      // Asked of the player, because a video that still loads after a jump, or after another word was closed, is not playing yet.
      if (!already) interrupted.current = controls.wanted();
      controls.pause();
    },
    onClose: () => { if (interrupted.current) controls.play(); },
  });
  const spokenMarker = useMarker(spoken, saved), writtenMarker = useMarker(written, saved), marker = picture ? writtenMarker : spokenMarker;

  /** Without starting the video, as closing a word does. */
  const clear = useCallback(() => {
    interrupted.current = false;
    if (isOpen.current) close();
    setMenu(null);
  }, [close, isOpen]);
  /** `goOn` is for whoever closes it. The video plays again then if it did before. */
  const leavePicture = useCallback((goOn: boolean) => {
    const open = pictureNow.current;
    if (!open) return;
    putPictureAway();
    clear();
    if (goOn && open.played) controls.play();
  }, [pictureNow, putPictureAway, clear, controls]);
  if (pictures) pictures.moved.current = () => leavePicture(false);
  // Another video or sound takes the picture along, and the word or the menu that is open about it.
  const pictured = pictures?.of;
  useEffect(() => () => leavePicture(false), [pictured, leavePicture]);
  // It can also start in other ways, such as in the window of a system.
  useEffect(() => { if (playing) leavePicture(false); }, [playing, leavePicture]);
  const openPicture = (take: () => HTMLCanvasElement | null) => {
    // Another picture, or a word that is open, may be what paused it.
    const played = controls.wanted() || (pictureNow.current?.played ?? false) || (isOpen.current && interrupted.current), canvas = take();
    if (!canvas) return;
    if (menu === "options") onOptionsClose?.();
    clear();
    writtenWordsPlace.current = { top: 0, all: false };
    readPicture({ of: pictures!.of, canvas, source: pictures!.cite(Math.floor(controls.time?.() ?? position.now())), played });
  };
  const copies = pictures?.take, takePicture = copies && (() => openPicture(copies));
  /** Over what was read, where "Transcript" stands otherwise. */
  const readFrom = `Text in the\u00a0${copies ? "video" : "screenshot"}`;
  const screenshots = useScreenshots({
    of: showing && pictures && !copies ? pictures.of : undefined, frame: screenFrame,
    open: (canvas) => openPicture(() => { controls.pause(); return canvas; }), explain: () => setMenu("options"), explained: menu === "options",
  });
  const readAgain = () => {
    // The button that asks for it goes away, and the next one there leads to another video.
    focusOn(screenFrame.current!.querySelector<HTMLElement>(".picture-tools > :last-child"));
    readPicture(picture!);
  };
  useEffect(() => { if (waits) { putPictureAway(); clear(); } }, [waits, putPictureAway, clear]);

  // Follows along, but holds still while a word is open or someone is reading ahead.
  const touched = useRef(0);
  /** The lines were out of sight or have a new place, and may be far from the one that is said. */
  const moved = useRef(false);
  useLayoutEffect(() => { if (where === "corner") { moved.current = true; touched.current = 0; } }, [where]);
  useLayoutEffect(() => { moved.current = true; touched.current = 0; }, [view]);
  // Another text in the place of this one starts at its top. The same lines at other times stay where they are.
  const said = useMemo(() => lines?.map((l) => l.text).join("\n"), [lines]);
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = touched.current = 0; }, [said]);
  const spokenPick = picture ? null : picked;
  useEffect(() => {
    if (spokenPick || pictureNow.current || current < 0 || Date.now() - touched.current < HOLD_AFTER_SCROLL) return;
    const box = list.current;
    const row = box?.querySelector<HTMLElement>(`[data-line="${current}"]`);
    // Moves only this box. scrollIntoView would also drag the page on a phone.
    if (box && row) box.scrollTo({ top: row.offsetTop - (view === "below" ? Math.min(box.clientHeight / 3, Math.max(0, box.clientHeight - 2 * row.offsetHeight)) : box.clientHeight / 3), behavior: moved.current ? "instant" : "smooth" });
    moved.current = false;
  }, [current, spokenPick, showing, said, view, pictureNow]);
  const hold = () => { touched.current = Date.now(); };
  const id = useId();
  useWordKeys(list, Boolean(lines), hold);
  useWordKeys(pictureList, Boolean(pictureLines));

  useLayoutEffect(restore, [restore, text.size, spoken.kana.rubies]);
  useLayoutEffect(restorePicture, [restorePicture, text.size, written.kana.rubies]);

  // A file chosen a moment ago can arrive while a word is open, which would then be saved with a line it is not from.
  // Not on another page, because closing starts the video again.
  useEffect(() => { if (showing && picked && shown.lines?.[picked.line]?.text !== picked.text) close(); }, [showing, picked, shown.lines, close]);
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
  const lineNow = useLineNow(lines, controls, position, subtitlesUp, playing);
  const lookingUp = Boolean(overPicture && picked);
  if (inPicture) inPicture.current = picture && (lookingUp ? "word" : "picture");
  const shownLine = picked && (full || view === "line") ? picked.line : after.line >= 0 ? after.line : lineNow;
  // Missing for a moment when a shorter file has just replaced a longer one.
  const subtitleLine = subtitlesUp ? lines?.[shownLine] : undefined;
  const turned = useCallback(() => Boolean(screenFrame.current && onItsSide(screenFrame.current)), []);

  // The word opens above its line, as near the word as the edges allow. Measured by
  // layout rather than on screen, which is turned on its side in a phone held upright.
  const subtitle = useRef<HTMLParagraphElement>(null);
  const [spot, setSpot] = useState<{ x: number; above: number; under: number; below: boolean; beside?: "left" | "right" | null } | null>(null);
  const openRange = useMemo(() => (picture && picked ? markedRange(picked, matched, shown.language, segmenter) : null), [picture, picked, shown.language, matched, segmenter]);
  const place = useCallback(() => {
    const box = screenFrame.current, line = subtitle.current;
    if (box && picture?.text && picked && openRange) return setSpot(besideRow(box, picture, { line: picked.line, range: openRange }));
    if (!box || !line) return setSpot(null);
    const word = line.querySelector<HTMLElement>('[data-active="true"]') ?? line;
    const top = offsetIn(line, box).top;
    const under = top + line.offsetHeight;
    setSpot({ x: offsetIn(word, box).left + word.offsetWidth / 2, above: box.clientHeight - top, under, below: box.clientHeight - under >= ROOM_BELOW });
  }, [picture, picked, openRange]);
  useLayoutEffect(() => {
    const box = screenFrame.current;
    if (!lookingUp || !coverableNow || !box) return;
    place();
    const resized = new ResizeObserver(place);
    resized.observe(box);
    return () => resized.disconnect();
  }, [lookingUp, coverableNow, picked, subtitles.size, place]);

  const toLine = (by: number) => { const line = Math.max(0, current + by), to = lines?.[line]; if (to && current + by >= -1) seek(to.start, line); };
  /** The list of words goes away with the words of a video, and comes back with those of the next. */
  const menuShown = menu === "words" && !vocabulary.words ? null : menu;
  /** Whether something is open that is not at its line. */
  const opened = Boolean((picked && !overPicture && !popsUp) || menuShown);
  // What is innermost goes first. A sheet hears the key by itself.
  const escape = lookingUp ? close : picture && (full || !opened) ? () => leavePicture(true) : full ? exitFull : null;
  const answers: Record<string, () => void> = {
    ...(escape && { escape: () => escape() }),
    ...(takePicture && { r: () => { if (picture) leavePicture(true); else takePicture(); } }),
    ...(seen && { f: toggleFull, c: toggleSubtitles }),
    ...(!song && { "?": () => setListed(true) }),
    // The key YouTube has for its wide picture.
    ...(view && !full && { t: () => views.choose(view === "below" ? "beside" : "below") }),
    // As in Language Reactor, where many know them from.
    ...(timed && jumps && !(picture && lookingUp) && { a: () => toLine(-1), s: () => { if (current >= 0) toLine(0); }, d: () => toLine(1) }),
  };
  const answersNow = useRef(answers);
  answersNow.current = answers;
  useEffect(() => {
    if (!showing) return;
    const key = (e: KeyboardEvent) => {
      const answer = typing(e) || (e.target as Element).closest?.("dialog") ? undefined : answersNow.current[e.key.toLowerCase()];
      if (!answer) return;
      e.preventDefault();
      // Held down a little too long, Escape would close the word and leave full screen as well, and R would read picture after picture.
      if (e.repeat && ["escape", "r"].includes(e.key.toLowerCase())) return;
      answer();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [showing]);

  const keeping = useKeeping(keep);
  const tools = <>
    {vocabulary.share !== null && <Tool name={`${vocabulary.share}% known`} className="pop-in" aria-expanded={menu === "words"} onClick={() => { if (menu === "options") onOptionsClose?.(); setMenu(menu === "words" ? null : "words"); }}><ShareRing share={vocabulary.share} /></Tool>}
    {(lines || options || screenshots || picture) && <Tool name={song ? "Lyrics options" : "Transcript options"} aria-expanded={menu === "options"} onClick={() => { if (menu === "options") onOptionsClose?.(); setMenu(menu === "options" ? null : "options"); }}><LettersIcon /></Tool>}
  </>;
  const screenState: ScreenState = {
    views: view && { now: view, line: lines === undefined || available, choose: views.choose }, tools: view === "beside" ? null : tools, steps, listen, framed,
    big: !seen || view || full ? null : { on: bigVideo.big, pressed: bigVideo.pressed, toggle: bigVideo.toggle },
    readPicture: takePicture ?? null,
    full, toggle: toggleFull, lookingUp, subtitles: { on: on && available, size: subtitles.size, available, toggle: toggleSubtitles, choose: chooseSubtitles },
    keeping: keep ? { kept: keeping.kept, open: menu === "keep", toggle: () => { if (menu === "options") onOptionsClose?.(); if (menu === "keep") return setMenu(null); if (picked) close(); void keeping.look().then(() => setMenu("keep")); } } : null,
  };

  /** A sheet can cover all of the transcript, never the video. */
  const belowVideo = () => frame.current!.querySelector(song ? ".about" : ".screen")!.getBoundingClientRect().bottom + 8;

  // A block of text in a picture can be taller than the list.
  useInView(shownList, picked ?? menu, (box) => box.querySelector<HTMLElement>(picture ? '[data-active="true"]' : `[data-line="${picked?.line ?? current}"]`));

  const { share, least } = SUBTITLE_SIZES[subtitles.size]!;
  const reading = Boolean(picked || menuShown || picture);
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

  const subtitleText = picture ? null : explaining
    ? <p className="subtitle"><OnBackground>{lines === undefined ? "Still getting the subtitles" : lines && !timed ? "These lyrics have no\u00a0times" : `No ${languageName(language)} subtitles for this video yet`}</OnBackground></p>
    : subtitleLine
      ? <Subtitle ref={subtitle} line={subtitleLine} rubies={furigana.rubies?.[shownLine]} number={shownLine} veiled={veiled.covers(shownLine)} onLift={veiled.lift} picked={picked?.line === shownLine ? picked.index : null} matched={matched} looking={looking} segmenter={segmenter} marker={marker} lookup={canLookUp} language={language} onPick={pick} turned={turned} />
      : sizing && subtitlesUp
        ? <p className="subtitle"><OnBackground>{SUBTITLE_SIZES[subtitles.size]!.name}</OnBackground></p>
        : null;

  /** What the options have for whatever is read. */
  const forText = {
    first: screenshots,
    text: { larger: text.largest ? undefined : () => resize(1), smaller: text.smallest ? undefined : () => resize(-1) }, marks,
    furigana: shown.language === "ja" ? { ...furigana, choose: (to: Furigana) => { holdBoth(); furigana.choose(to); } } : null,
    popup: hasRoom && canLookUp && !song ? popup : undefined, onKeys: song || !hasKeys ? undefined : () => setListed(true),
  };
  const menus = (
    <>
      {picked && !overPicture && !popsUp && (
        <BottomSheet label="Dictionary" about={`${picked.line}/${picked.index}`} grows={{ top: belowVideo }} onSlide={followSheet} onClose={close}>
          {word}
        </BottomSheet>
      )}
      {!covered && menuShown === "words" && (
        <BottomSheet label="Words" about="words" grows={{ top: belowVideo, anywhere: true, kept: wordsTall }} onSlide={followSheet} onClose={() => { wordsTall.current = false; setMenu(null); }}>
          <VideoWords
            vocabulary={vocabulary} language={shown.language} isSaved={isSaved} error={saveError} place={picture ? writtenWordsPlace : wordsPlace}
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
          {picture ? (
            <TranscriptOptions {...forText} />
          ) : lines ? (
            <TranscriptOptions {...forText}
              veil={veiled} pauses={song || !canLookUp ? undefined : pauses} after={song || !timed ? undefined : after}
            >
              {options}
            </TranscriptOptions>
          ) : <>{screenshots}{options}</>}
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
            ref={screenFrame} tabIndex={-1} className="screen" data-full={full ?? undefined} data-over={drawOver || undefined} data-side={framed || undefined} data-only={only || undefined} data-lines={(subtitles.on && available) || undefined} data-corner={where === "corner" || undefined} data-elsewhere={corner.elsewhere || undefined} data-picture={picture ? true : undefined}
            style={{ "--least": `${least}px`, "--subtitle": `${share}cqmin`, "--subtitle-on-page": `min(${(share * 9) / 16}cqi, ${share}cqb)`, ...(spot ? { "--x": `${spot.x}px`, "--above": `${spot.above}px`, "--under": `${spot.under}px` } : null) } as React.CSSProperties}
          >
            {video}
            {listening || overlay}
            {picture && (
              <PictureOver
                picture={picture} rubies={furigana.rubies} language={shown.language} segmenter={segmenter} marker={marker} open={picked && openRange && { line: picked.line, range: openRange }} listed={!full && view !== "line"} filled={Boolean(overlay || full)}
                onPick={pick} onMiss={() => { if (picked) close(); }} onLeave={() => leavePicture(true)} onAgain={readAgain}
              />
            )}
            {lookingUp && !picture && <div className="screen-dismiss" onClick={close} />}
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
              <div className="screen-lookup" role="dialog" aria-label="Dictionary" data-below={(coverableNow && spot?.below) || undefined} data-beside={spot?.beside ?? undefined}>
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
            <h2 style={{ fontSize: 16 }}>{song ? "Lyrics" : picture ? readFrom : "Transcript"}</h2>
            {note && !picture && <span style={{ fontSize: 13, color: C.muted }}>{note}</span>}
          </div>
          <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", flex: "none" }}>
            {tools}
          </span>
        </div>}
        <div className="lines" data-picture={picture ? true : undefined}>
          {lines === undefined ? <Filling label={song ? "Getting the lyrics" : "Getting the transcript"} /> : lines === null ? <div style={{ padding: "4px 8px 8px" }}><Quiet>{missing(() => setMenu("options"))}</Quiet></div> : (
            <ul ref={list} className="transcript" tabIndex={0} aria-label={song ? "Lyrics" : "Transcript"} aria-description={canLookUp ? KEYS : undefined} data-untimed={!timed || undefined} style={{ position: "relative", "--size": `${text.size}px`, "--time": (lines.at(-1)?.start ?? 0) < 3600 ? "40px" : "52px" } as React.CSSProperties} onTouchMove={hold} onWheel={hold}>
              <Lines
                id={id} lines={lines} rubies={spoken.kana.rubies} current={current} repeated={after.mode === "repeat" ? after.line : -1} covers={veiled.covers} picked={spokenPick} matched={spokenPick && matched} looking={spokenPick !== null && looking}
                time={timed ? (jumps ? "tap" : "read") : null} segmenter={segmenter} marker={spokenMarker} lookup={hasDictionary(language)} language={language} onSeek={seek} onGoOn={goOn} onLift={veiled.lift} onPick={pick}
              />
            </ul>
          )}
          {picture && <div className="lines-over">
            {pictureLines?.length ? (
              <ul ref={pictureList} className="transcript" tabIndex={0} aria-label={readFrom} aria-description={KEYS} data-untimed style={{ position: "relative", "--size": `${text.size}px` } as React.CSSProperties}>
                <Lines
                  id={`${id}-picture`} lines={pictureLines} rubies={written.kana.rubies} current={-1} repeated={-1} covers={nowhere} picked={picked} matched={matched} looking={looking}
                  time={null} segmenter={segmenter} marker={writtenMarker} lookup={canLookUp} language={written.language} onSeek={seek} onGoOn={goOn} onLift={veiled.lift} onPick={pick}
                />
              </ul>
            ) : <NoLinesYet picture={picture} onAgain={readAgain} />}
          </div>}
        </div>
        {!song && !view && <VideoButtons note={picture ? undefined : note}>{tools}</VideoButtons>}
      </Card>
      {view && menus}
      {listed && showing && <KeyList lines={timed && jumps} picture={seen} reads={pictures && (copies ? "picture" : "screenshot")} views={Boolean(view)} onClose={() => setListed(false)} />}
      {picked && !overPicture && popsUp && <WordPopup key={`${picked.line}/${picked.index}`} line={picked.line} byRow={picture !== null} list={shownList} onClose={close}>{word}</WordPopup>}
    </div>
    </ScreenContext.Provider>
  );
}
