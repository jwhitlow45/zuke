"use client";

import type { CardSound } from "@/lib/cardAudio";
import { ICON } from "./Icon";

const SVG = "http://www.w3.org/2000/svg";
function playButton(onPlay: () => void): HTMLButtonElement {
  const button = document.createElement("button"), svg = document.createElementNS(SVG, "svg"), path = document.createElementNS(SVG, "path");
  button.className = "zuke-play";
  button.type = "button";
  button.setAttribute("aria-label", "Play sound");
  for (const [name, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(name, value);
  path.setAttribute("d", ICON.sound);
  svg.append(path);
  button.append(svg);
  button.addEventListener("click", onPlay);
  return button;
}

const BLOCK = /^(address|article|blockquote|center|dd|div|dl|dt|h[1-6]|hr|li|ol|p|pre|section|table|ul)$/;
const isBlank = (node: Node) => node.nodeType === Node.TEXT_NODE && !node.nodeValue!.trim();
const isBlock = (node: Node | null) => node instanceof Element && BLOCK.test(node.localName);

/** The line breaks right beside something, and what comes after them. */
function breaksBeside(el: Element, way: "previousSibling" | "nextSibling") {
  const breaks: Element[] = [];
  let next = el[way];
  for (; next && (isBlank(next) || (next as Element).localName === "br"); next = next[way]) if (!isBlank(next)) breaks.push(next as Element);
  return { breaks, next };
}

/** Takes a sound out of a card. Where it had a line to itself that line goes too, so that no gap stays behind. */
function takeOut(sound: Element, card: Element) {
  let el = sound;
  while (el.parentElement !== card && [...el.parentElement!.childNodes].every((n) => n === el || isBlank(n))) el = el.parentElement!;
  const before = breaksBeside(el, "previousSibling"), after = breaksBeside(el, "nextSibling");
  el.remove();
  const breaks = [...after.breaks, ...before.breaks];
  // At the top or the end of a card the breaks only held it away from the text.
  if (!before.next || !after.next) return breaks.forEach((b) => b.remove());
  const above = before.breaks.length + Number(isBlock(before.next)), below = after.breaks.length || Number(isBlock(after.next));
  if (!above || !below) return;
  const stay = Math.max(above, below) - Number(isBlock(before.next));
  breaks.slice(0, Math.max(0, breaks.length - stay)).forEach((b) => b.remove());
}

/**
 * The buttons for the sounds of a card are under it, wherever its deck has put
 * them. Only a question or an answer that is nothing but sound keeps them where
 * they are, since there would be nothing to see otherwise. Without `onPlay`
 * something else plays all of them, and none has a button.
 */
export function placeSounds(card: Element, soundOf: (el: Element) => CardSound, onPlay: ((sound: CardSound) => void) | null): void {
  const parts = [{ sounds: [] as Element[], shows: false }];
  const walk = document.createTreeWalker(card, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const part = parts.at(-1)!;
    if (!(node instanceof Element)) part.shows ||= !isBlank(node);
    else if (node.matches("hr#answer")) parts.push({ sounds: [], shows: false });
    else if (node.localName === "zuke-sound") part.sounds.push(node);
    else part.shows ||= node.matches("img, svg, video, audio");
  }
  for (const { sounds, shows } of parts) for (const el of sounds) {
    const sound = soundOf(el);
    if (shows || !onPlay) takeOut(el, card);
    else el.replaceWith(playButton(() => onPlay(sound)));
  }
}
