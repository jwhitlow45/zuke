import { Missing } from "../net";
import { withoutFormMarkdown } from "../wordForm";
import { call, pages } from "./mochiApi";
import type { CardText, Connection } from "./types";

/** What is on a Mochi card. It is Markdown with its sides apart, or fills in a template by its fields. */

/** A moment as Mochi writes it. */
type When = { date?: string } | string | null;
export type Review = { date?: When; due?: When; "remembered?"?: boolean; duration?: number };
export type Card = {
  id: string; content?: string; "deck-id"?: string; "template-id"?: string | null; fields?: Record<string, { id: string; value?: unknown }>;
  "manual-tags"?: string[]; "archived?"?: boolean; "trashed?"?: unknown; reviews?: Review[];
};
export type Template = { content?: string; fields?: Record<string, { id: string; name?: string; type?: string | null; pos?: string }> };

export const OURS = /!\[\]\(@media\/(zuke[0-9a-f]{12}\.mp3)\)/;
const SOUND = /@media\/[^)\s/]+\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|webm)\b|<audio\b/i;
/** The sentence on a card that Zuke made for a saved word. */
const SENTENCE_FILE = /@media\/[0-9a-f]{16}\.mp3/g;

export const SIDES = /\n[^\S\n]*---+[^\S\n]*\n/;
/** Looks no further than the last bracket that closes, or each link that does not would be followed to the end of the text. */
const links = (text: string, link: RegExp, instead: string) => { const end = text.lastIndexOf(")") + 1; return text.slice(0, end).replace(link, instead) + text.slice(end); };
/** What Markdown says, one line for each of its own. */
const plain = (text: string) => links(links(text, /!\[[^\][]*\]\([^)]*\)/g, ""), /\[([^\][]*)\]\([^)]*\)/g, "$1").replace(/^[^\S\n]*(#+|>|[-*+]|\d+\.)\s+/gm, "").replace(/\\([\\`*_{}[\]<>#|])/g, "$1").replace(/[*_`]+/g, "");

export const byPos = (t: Template) => Object.values(t.fields ?? {}).sort((a, b) => ((a.pos ?? "") < (b.pos ?? "") ? -1 : 1));
export const valueOf = (card: Card, id: string) => { const value = card.fields?.[id]?.value; return typeof value === "string" ? value : ""; };
const isGone = (card: Card) => Boolean(card["archived?"] || card["trashed?"]);

const PAGE = 100, MOST_PAGES = 200;
/** Templates change rarely, and every card asks for its own. */
const TEMPLATE_MS = 10 * 60_000;
const templates = new Map<string, { at: number; template: Template }>();

export async function templateOf(c: Connection, card: Card): Promise<Template | null> {
  const id = card["template-id"];
  if (!id || !Object.keys(card.fields ?? {}).length) return null;
  const key = `${c.id} ${id}`, had = templates.get(key);
  if (had && Date.now() - had.at < TEMPLATE_MS) return had.template;
  // One of Mochi's own, or one that was deleted, can still be on a card.
  const template = await call<Template>(c, `templates/${encodeURIComponent(id)}`).catch((err: unknown) => { if (err instanceof Missing) return {}; throw err; });
  templates.set(key, { at: Date.now(), template });
  return template;
}

const TEXT = "text ";
/** Cards without a template are alike only within a deck. This is the deck, for their kind. */
export const deckOfKind = (kind: string) => (kind.startsWith(TEXT) ? kind.slice(TEXT.length) : undefined);

export async function readCard(c: Connection, card: Card): Promise<CardText> {
  const template = await templateOf(c, card);
  const values = template ? byPos(template).map((f) => valueOf(card, f.id)) : (card.content ?? "").split(SIDES);
  const raw = `${values.join("\n")}\n${card.content ?? ""}`, made = card["manual-tags"]?.includes("zuke");
  return { card: card.id, kind: template ? card["template-id"]! : `${TEXT}${card["deck-id"]}`, fields: values.map((v) => plain(withoutFormMarkdown(v))), count: 1, ours: OURS.test(raw), spoken: SOUND.test(made ? raw.replace(SENTENCE_FILE, "") : raw) };
}

export async function cardOf(c: Connection, id: string): Promise<Card | null> {
  const card = await call<Card>(c, `cards/${encodeURIComponent(id)}`).catch((err: unknown) => { if (err instanceof Missing) return null; throw err; });
  return card && !isGone(card) ? card : null;
}

/** Every card of one deck, or of all of them. Mochi cannot say which are new. */
export async function allCards(c: Connection, deck?: string): Promise<Card[]> {
  const found: Card[] = [];
  for await (const page of pages<Card>(c, "cards/", { ...(deck ? { "deck-id": deck } : {}), limit: String(PAGE) }, MOST_PAGES)) found.push(...page.filter((card) => !isGone(card)));
  return found;
}
