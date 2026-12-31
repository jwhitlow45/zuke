"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type MouseEvent as TapEvent } from "react";
import type { CardSound } from "@/lib/cardAudio";
import type { CardAccent } from "@/lib/cardAccent";
import type { ShownCard } from "@/lib/study";
import { calm } from "./calm";
import { applyCss, blend, readCard, rgb, type FileUrl } from "./cardHtml";
import { drawAccent } from "./cardAccent";
import { placeSounds } from "./cardButtons";
import { isFolded, turnFold } from "./cardFolds";
import { addKana, cover, coverKana, type LineReadings } from "./cardKana";
import { markWords, showMatch } from "./cardText";
import { closestOf } from "./Lookup";
import { useRecolored } from "./look";

/** What Anki gives every card, and how Zuke draws its own parts of one. */
const BASE = `
:host { display: block; }
zuke-page, zuke-card { display: block; }
/* The styles of a deck say sizes in every unit there is, so all of it is drawn larger, and lines break where they have to. */
zuke-page { zoom: var(--card-size, 1); }
zuke-card { overflow-wrap: break-word; }
#qa { min-height: 1px; }
img, video { max-width: 100%; max-height: calc(50dvh / var(--card-size, 1)); }
img:not([height]) { height: auto; }
li { text-align: start; }
pre { text-align: left; white-space: pre-wrap; }
table { max-width: 100%; }
hr { height: 0; border: 0; border-top: 1px solid var(--line-strong); margin: 1em 0; }
a[href] { color: var(--accent); }
rt { line-height: 1.1; }
summary { cursor: pointer; -webkit-user-select: none; user-select: none; }
/* Anki's own link and what it shows take a line each, wherever the card has them. */
details[data-hint] { display: inline-block; max-width: 100%; vertical-align: top; }
details[data-hint] > summary { color: var(--accent); }
`;
/** After the styles of the card, which are not meant for these. */
const OWN = `
zuke-card[data-side="back"] #qa { -webkit-user-select: text; user-select: text; }
.zuke-play { all: unset; display: inline-grid; place-items: center; vertical-align: middle; zoom: calc(1 / var(--card-size, 1)); width: 44px; height: 44px; margin: 2px; border-radius: 999px; color: var(--accent); background: var(--accent-wash); cursor: pointer; -webkit-user-select: none; user-select: none; transition: scale .22s var(--spring); }
.zuke-play:active { scale: .9; }
.zuke-play:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.zuke-play svg { width: 22px; height: 22px; }
.zuke-said { font-size: clamp(20px, .5em, 30px); font-weight: 500; line-height: 1.7; }
.zuke-of { margin-inline-end: .6em; }
/* Drawn as backgrounds, which go on in the next row when a long word is broken in two. */
.zuke-high { padding-top: .2em; background: linear-gradient(var(--accent), var(--accent)) top / 100% max(1.5px, .06em) no-repeat; -webkit-box-decoration-break: slice; box-decoration-break: slice; }
.zuke-high[data-falls] { background: linear-gradient(var(--accent), var(--accent)) top / 100% max(1.5px, .06em) no-repeat, linear-gradient(var(--accent), var(--accent)) top right / max(1.5px, .06em) .44em no-repeat; }
.zuke-mark { color: var(--accent); }
.zuke-under { text-decoration-line: underline; text-decoration-color: var(--accent); text-decoration-thickness: max(1.5px, .06em); text-underline-offset: .12em; text-decoration-skip-ink: none; }
/* Above the letters, in the room between two lines, so that nothing moves. */
.zuke-tone { position: relative; white-space: nowrap; }
.zuke-tone > svg { position: absolute; inset: -.3em 6% auto; width: 88%; height: .4em; overflow: visible; fill: none; stroke: var(--accent); stroke-width: max(1.5px, .07em); stroke-linecap: round; stroke-linejoin: round; }
.zuke-said:has(.zuke-tone) { line-height: 2; }
[data-covered] { border-radius: .25em; transition: color .22s, background-color .22s; }
zuke-card:not([data-bared]) [data-covered] { color: transparent !important; background: color-mix(in srgb, var(--text) 14%, transparent) !important; text-decoration: none !important; cursor: pointer; -webkit-user-select: none; user-select: none; }
zuke-card:not([data-bared]) [data-covered] * { color: transparent !important; background: none !important; }
zuke-word { cursor: pointer; border-radius: 4px; }
@media (hover: hover) { zuke-word:not([data-active]):hover { background: var(--accent-wash); } }
zuke-word[data-active] { background: var(--takuan) !important; color: #16130a !important; }
zuke-word[data-goes-on] { border-start-end-radius: 0; border-end-end-radius: 0; }
zuke-word[data-went-on] { border-start-start-radius: 0; border-end-start-radius: 0; }
zuke-word[data-active][data-looking] { background: color-mix(in srgb, var(--takuan) 34%, transparent) !important; color: inherit !important; }
`;

/** Styles of a card can ask what they are shown on, by the names Anki's own apps go by. */
function device(): string {
  const agent = navigator.userAgent;
  if (/iPhone|iPod/.test(agent)) return "mobile iphone";
  if (/iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return "mobile ipad";
  if (/Android/.test(agent)) return "mobile android";
  return /Mac/.test(agent) ? "mac" : /Win/.test(agent) ? "win" : "linux";
}

const isDark = (surface: string) => { const [r = 255, g = 255, b = 255] = (surface.match(/\d+/g) ?? []).map(Number); return r * 0.3 + g * 0.59 + b * 0.11 < 128; };

/** The pictures and sounds on one side of a card, for having them there before it is shown. */
export function filesOn(html: string, file: FileUrl): { pictures: string[]; sounds: CardSound[] } {
  const { content } = readCard(html, file);
  return { pictures: [...content.querySelectorAll("img")].flatMap((i) => i.getAttribute("src") ?? []), sounds: [...content.querySelectorAll("zuke-sound")].map((s) => soundOf(s, file)) };
}

const soundOf = (el: Element, file: FileUrl): CardSound => {
  const name = el.getAttribute("name");
  return { url: name ? file(name) : null, say: el.getAttribute("say"), lang: el.getAttribute("lang") ?? "", front: el.hasAttribute("front") };
};

const letters = (of: Node) => (of.textContent ?? "").replace(/\s+/g, "");

/** What it takes to draw one. */
type FaceCard = Pick<ShownCard, "front" | "back" | "css" | "number" | "language" | "kana">;

/** What is behind an element, which can be seen through itself. */
function surfaceOf(el: Element): string {
  const color = getComputedStyle(el).backgroundColor;
  return rgb(color) || !el.parentElement ? color : surfaceOf(el.parentElement);
}

export type Drawn = { lines: { text: string }[]; /** Whether kana on it are covered. */ covered: boolean };

/** How far beside covered kana a tap still means them. Those above kanji are small. */
const BESIDE = 9;
const isNear = (el: HTMLElement, { clientX: x, clientY: y }: MouseEvent) => [...el.getClientRects()].some((r) => x > r.left - BESIDE && x < r.right + BESIDE && y > r.top - BESIDE && y < r.bottom + BESIDE);

/** One side of a card as its deck designed it, closed off so that its styles reach nothing else, and the page's do not reach it. */
export function CardFace({ card, side, accent: said, readings, bared, size, file, segmenter, match, onDrawn, onPlay, onTap, onBare, onWord }: {
  card: FaceCard; side: "front" | "back"; file: FileUrl; segmenter: Intl.Segmenter | null;
  /** How its word is said, once that is known. It would give an answer away on the front. */
  accent: CardAccent | null;
  /** How its lines are read, once that is known, where it is to show kana on all of them. */
  readings: LineReadings | null;
  /** Somebody has uncovered the kana on it. */
  bared: boolean;
  /** How much larger than the deck has it. */
  size: number;
  /** The word that was looked up. */
  match: { line: number; range: [number, number]; looking: boolean } | null;
  /** `lines` is empty where words cannot be looked up: on the front, which would give the answer away, and without a dictionary. */
  onDrawn: (drawn: Drawn) => void;
  /** Null where the sounds have no buttons on the card. */
  onPlay: ((sound: CardSound) => void) | null; onBare: () => void; onWord: (line: number, index: number) => void;
  /** Anywhere else on it. */
  onTap: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const recolored = useRecolored();
  const told = useRef({ onDrawn, onPlay });
  told.current = { onDrawn, onPlay };
  const accent = side === "back" ? said : null, before = useRef<FaceCard | null>(null);

  useLayoutEffect(() => {
    const el = host.current!, root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    const around = getComputedStyle(el), surface = surfaceOf(el), dark = isDark(surface);
    const { content, css } = readCard(side === "front" ? card.front : card.back, file);
    const style = (text: string) => { const s = document.createElement("style"); s.textContent = text; return s; };
    const theirs = document.createElement("style"), page = document.createElement("zuke-page"), body = document.createElement("zuke-card"), qa = document.createElement("div");
    page.className = `${device()}${dark ? " night-mode nightMode" : ""}`;
    body.className = `card card${card.number}${dark ? " nightMode night_mode" : ""}`;
    body.dataset.side = side;
    // Kanji are drawn the way this language writes them.
    if (card.language) page.lang = card.language;
    qa.id = "qa";
    qa.append(content);
    body.append(qa);
    page.append(body);
    root.replaceChildren(style(BASE), theirs, page, style(OWN));
    applyCss(theirs, `${card.css}\n${css}`, file);

    placeSounds(qa, (el) => soundOf(el, file), told.current.onPlay && ((sound) => told.current.onPlay?.(sound)));
    blend(body, surface, around.color);
    const stays = accent !== null && letters(qa).startsWith(letters(readCard(card.front, file).content));
    if (card.kana === "shown" && readings) addKana(qa, readings);
    if (card.kana === "tap" || (card.kana === "answer" && side === "front")) coverKana(qa);
    if (accent) drawAccent(qa, accent, card.language!, stays);
    if (card.kana === "tap" && accent && "kana" in accent) for (const row of qa.querySelectorAll(".zuke-said")) row.append(cover(...[...row.childNodes].filter((n) => (n as Element).className !== "zuke-of")));
    const lines = side === "back" && card.language ? markWords(qa, card.language, segmenter) : [];
    // What was on the front stays where it is, and only the answer under it comes in.
    const answer = side === "back" ? qa.querySelector("hr#answer") : null;
    if (side === "back" && before.current !== card && !calm()) for (let next = answer?.nextElementSibling; next; next = next.nextElementSibling) next.animate({ opacity: [0, 1], translate: ["0 8px", "0 0"] }, { duration: 220, easing: "ease-out" });
    // An accent that comes late has the answer drawn again, which is no reason for it to come in a second time.
    before.current = side === "back" ? card : null;
    told.current.onDrawn({ lines, covered: qa.querySelector("[data-covered]") !== null });
  }, [card, side, accent, readings, file, segmenter, recolored]);

  // Only covered to the eye, so that uncovering moves nothing.
  useLayoutEffect(() => { host.current!.shadowRoot!.querySelector("zuke-card")?.toggleAttribute("data-bared", bared); }, [bared, card, side, accent, readings, file, segmenter, recolored]);

  useEffect(() => {
    const body = host.current!.shadowRoot!.querySelector<HTMLElement>("zuke-card");
    if (body) showMatch(body, match?.line ?? null, match?.range ?? null, match?.looking ?? false);
  }, [match, card, side, accent, readings, recolored]);

  const tap = (e: TapEvent) => {
    const path = e.nativeEvent.composedPath().filter((t): t is HTMLElement => t instanceof HTMLElement);
    const inside = path.slice(0, path.indexOf(host.current!));
    const pressed = inside.find((t) => t.matches("a, button, summary, audio, video")), fold = pressed?.parentElement;
    if (pressed?.localName === "summary" && fold instanceof HTMLDetailsElement && !calm()) { e.preventDefault(); turnFold(fold); }
    // A mouse leaves the focus on it in some browsers, and the space bar would press it again instead of going on with the cards.
    if (pressed && e.detail > 0) pressed.blur();
    if (pressed) return;
    const seen = (what: string) => [...host.current!.shadowRoot!.querySelectorAll<HTMLElement>(what)].filter((el) => !isFolded(el));
    if (!bared && seen("[data-covered]").some((el) => isNear(el, e.nativeEvent))) return onBare();
    if (side === "front") return onTap();
    // Somebody marked a part of it to copy.
    if (getSelection()?.toString()) return;
    const word = inside.find((t) => t.localName === "zuke-word") ?? closestOf(seen("zuke-word"), e);
    if (word) onWord(Number(word.dataset.line), Number(word.dataset.index));
    else onTap();
  };
  return <div ref={host} className="study-face" style={{ "--card-size": size } as CSSProperties} onClick={tap} />;
}

const nothing = () => {};
/** Decks are drawn to fill a screen. In a list they take less room, and small print is still readable. */
const IN_LIST = 0.75;
/** The answer of a card in a list, only to be looked at. */
export function CardView({ card: { front, back, css, number, language }, file }: { card: Omit<FaceCard, "kana">; file: FileUrl }) {
  const card = useMemo(() => ({ front, back, css, number, language, kana: null }), [front, back, css, number, language]);
  return <div className="card-view"><CardFace card={card} side="back" file={file} segmenter={null} accent={null} readings={null} bared={false} size={IN_LIST} match={null} onDrawn={nothing} onPlay={null} onBare={nothing} onWord={nothing} onTap={nothing} /></div>;
}

/** Where the word that was looked up is on the card. */
export const wordOn = (box: HTMLElement) => box.querySelector(".study-face")?.shadowRoot?.querySelector<HTMLElement>("zuke-word[data-active]") ?? null;
