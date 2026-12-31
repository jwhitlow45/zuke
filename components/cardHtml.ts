"use client";

import { foldHints } from "./cardFolds";

/**
 * Turns the HTML of a flashcard into something that is safe to show. Decks are
 * shared between strangers, and a card could bring a script along that acts as
 * whoever is studying. So nothing of it is ever inserted as it is: it is read
 * without running, and only the tags and attributes named here are made anew.
 */

/** Tags that only shape text, pictures, and sound. What is in any other tag is kept without it. */
const TAGS = new Set(`a abbr audio b bdi bdo big blockquote br center cite code dd del details dfn div dl dt em figcaption figure font h1 h2 h3 h4 h5 h6 hr i img ins kbd li
  mark ol p pre q rb rp rt rtc ruby s samp section small source span strike strong sub summary sup table tbody td tfoot th thead tr tt u ul var video wbr zuke-sound`.split(/\s+/));
/** Goes away with everything in it. */
const GONE = new Set("script noscript template iframe object embed applet link meta base title head form input textarea select button".split(" "));
const SVG = "http://www.w3.org/2000/svg";
const SVG_TAGS = new Set("svg g path circle ellipse rect line polyline polygon text tspan".split(" "));
const ATTRIBUTES = new Set(`class id style lang dir title alt width height colspan rowspan align valign color size face open controls loop start type name say front
  viewbox d fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-opacity transform opacity x y x1 y1 x2 y2 cx cy r rx ry points text-anchor font-size`.split(/\s+/));

export type FileUrl = (name: string) => string;
/** Where the pictures, sounds, and fonts of an app's cards are. */
export const fileOf = (connection: string): FileUrl => (name) => `/api/study/${connection}/file?name=${encodeURIComponent(name)}`;

const decoded = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };

/** Where a file of the card is. Anything on another website is left out, since loading it would tell that site who studies what, and when. */
function fileAt(address: string, file: FileUrl): string | null {
  const name = address.trim();
  if (/^data:(image|font|audio)\//i.test(name)) return name;
  return !name || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(name) ? null : file(decoded(name.replace(/^\.\//, "")));
}

/** Websites, and apps such as a dictionary on a phone. Read the way the browser would, which sees through spaces and line breaks put into the name of a scheme. */
function linkTo(address: string): string | null {
  let url: URL;
  try { url = new URL(address); } catch { return null; }
  return /^(javascript|data|vbscript|blob|file|about|view-source|filesystem):$/.test(url.protocol) ? null : url.href;
}

/** Styles can load files too. No two parts of this pattern take the same letters, since a card could keep the page busy for minutes with a row of spaces otherwise. */
export const cssFiles = (css: string, file: FileUrl) =>
  css.replace(/@import[^;]*;?/gi, "").replace(/url\((?:\s*"([^"]*)"\s*|\s*'([^']*)'\s*|([^()"']*))\)/gi, (_, a?: string, b?: string, c?: string) => {
    const at = fileAt(a ?? b ?? c ?? "", file);
    return at ? `url("${at.replace(/["\\\n]/g, encodeURIComponent)}")` : "none";
  });

/** Both the content and the styles found in it, which cards often carry in a field. */
export function readCard(html: string, file: FileUrl): { content: DocumentFragment; css: string } {
  // A document made this way runs nothing and loads nothing.
  const read = new DOMParser().parseFromString(`<body>${html}`, "text/html");
  foldHints(read);
  const styles: string[] = [];
  const copy = (from: Node, to: Node) => {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) { to.appendChild(document.createTextNode(node.nodeValue ?? "")); continue; }
      if (!(node instanceof Element) && node.nodeType !== Node.ELEMENT_NODE) continue;
      const el = node as Element, tag = el.localName.toLowerCase(), drawn = el.namespaceURI === SVG;
      if (tag === "style") { if (!drawn) styles.push(el.textContent ?? ""); continue; }
      if (GONE.has(tag)) continue;
      if (!(drawn ? SVG_TAGS : TAGS).has(tag)) { copy(el, to); continue; }
      const made = drawn ? document.createElementNS(SVG, tag) : document.createElement(tag);
      for (const { name, value } of el.attributes) {
        const key = name.toLowerCase();
        if (key === "src") {
          const at = fileAt(value, file);
          if (at) made.setAttribute("src", at);
        } else if (key === "href") {
          const to = tag === "a" && !drawn ? linkTo(value) : null;
          if (to) { made.setAttribute("href", to); made.setAttribute("rel", "noreferrer"); if (/^https?:/.test(to)) made.setAttribute("target", "_blank"); }
        } else if (key === "style") made.setAttribute("style", cssFiles(value, file));
        else if (ATTRIBUTES.has(key) || /^data-[\w-]+$/.test(key)) made.setAttribute(name, value);
      }
      copy(el, made);
      to.appendChild(made);
    }
  };
  const content = document.createDocumentFragment();
  copy(read.body, content);
  return { content, css: styles.join("\n") };
}

/** What a card calls its page. Here the whole of it is one element inside another, named so that a rule for either weighs the same as before. */
const PAGE = "zuke-page", BODY = "zuke-card";
const forHere = (selector: string) => selector.replace(/(^|[\s>+~,(])(:root|html|body)(?![\w-])/gi, (_, before: string, what: string) => before + (what.toLowerCase() === "body" ? BODY : PAGE));

const fonts = new Map<string, FontFace>();
/** Fonts only work in the page itself, and not in the closed off part of it that a card is in. */
function addFont(rule: CSSFontFaceRule) {
  const get = (name: string) => rule.style.getPropertyValue(name);
  const family = get("font-family").replace(/^["']|["']$/g, ""), src = get("src");
  if (!family || !src || fonts.has(family + src)) return;
  try {
    const font = new FontFace(family, src, { weight: get("font-weight") || "normal", style: get("font-style") || "normal", ...(get("unicode-range") ? { unicodeRange: get("unicode-range") } : {}) });
    fonts.set(family + src, font);
    document.fonts.add(font);
  } catch {
    // The card is shown in another font then, as Anki does.
  }
}
/** Once nobody studies anymore, or a font named like one of Zuke's would stay in use. */
export function dropFonts(): void {
  for (const font of fonts.values()) document.fonts.delete(font);
  fonts.clear();
}

/** Puts the styles of a card in place. They only reach what is beside them. */
export function applyCss(into: HTMLStyleElement, css: string, file: FileUrl): void {
  into.textContent = cssFiles(css, file);
  const adapt = (rules: CSSRuleList | undefined) => {
    for (const rule of [...(rules ?? [])]) {
      // Some browsers would load it again for each card.
      if (rule instanceof CSSFontFaceRule) { addFont(rule); rule.style.removeProperty("src"); }
      else if (rule instanceof CSSStyleRule) { const here = forHere(rule.selectorText); if (here !== rule.selectorText) rule.selectorText = here; }
      else if (rule instanceof CSSGroupingRule) adapt(rule.cssRules);
    }
  };
  adapt(into.sheet?.cssRules);
}

type Rgb = [number, number, number];
/** Null for colors in other notations, which are left alone, and for ones that can be seen through. */
export function rgb(color: string): Rgb | null {
  const [, r, g, b, a] = /^rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)(?:\s*[,/]\s*([\d.]+))?\)$/.exec(color) ?? [];
  return r === undefined || (a !== undefined && Number(a) < 0.5) ? null : [Number(r), Number(g), Number(b)];
}
const light = (c: Rgb) => { const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as Rgb; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const isGray = ([r, g, b]: Rgb) => Math.max(r, g, b) - Math.min(r, g, b) < 16;

/** Less than this is hard to read at any size. */
const READABLE = 2.6;
const MOST_ELEMENTS = 800;

/**
 * Lets a card with a plain background blend into the page around it, whose
 * theme it does not know, and keeps every text on it readable. Most cards say
 * black on white because Anki starts them off that way, not because anyone chose it.
 */
export function blend(body: HTMLElement, surface: string, ink: string): void {
  const paper = rgb(surface), pen = rgb(ink);
  if (!paper || !pen) return;
  const own = getComputedStyle(body), back = rgb(own.backgroundColor);
  if ((!back || isGray(back)) && own.backgroundImage === "none") {
    body.style.setProperty("background", "none", "important");
    const color = rgb(own.color);
    if (!color || isGray(color)) body.style.setProperty("color", "inherit", "important");
  }
  const walk = (el: HTMLElement, under: Rgb, left: { n: number }) => {
    if (left.n-- <= 0) return;
    const style = getComputedStyle(el), color = rgb(style.color), behind = rgb(style.backgroundColor) ?? under;
    if (color && contrast(color, behind) < READABLE) el.style.setProperty("color", contrast(pen, behind) >= READABLE ? ink : surface, "important");
    for (const child of el.children) if (child instanceof HTMLElement) walk(child, behind, left);
  };
  walk(body, paper, { n: MOST_ELEMENTS });
}
