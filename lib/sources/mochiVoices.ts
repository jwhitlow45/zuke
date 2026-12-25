import { Missing } from "../net";
import { withoutFormMarkdown } from "../wordForm";
import type { CardText, Connection, Voices } from "./types";

/** Recordings of words on Mochi cards that are there already. A card is Markdown with its sides apart, or fills in a template by its fields. */

type Card = {
  id: string; content?: string; "deck-id"?: string; "template-id"?: string | null; fields?: Record<string, { id: string; value?: unknown }>;
  "manual-tags"?: string[]; "archived?"?: boolean; "trashed?"?: unknown; "updated-at"?: unknown;
};
type Template = { content?: string; fields?: Record<string, { id: string; name?: string; type?: string | null; pos?: string }> };
type Asks = <T>(c: Connection, path: string, body?: unknown) => Promise<T>;

const OURS = /!\[\]\(@media\/(zuke[0-9a-f]{12}\.mp3)\)/;
/** With the empty line that was put before it. */
const OURS_ALL = /\n{0,2}!\[\]\(@media\/(zuke[0-9a-f]{12}\.mp3)\)/g;
const SOUND = /@media\/[^)\s]+\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|webm)\b|<audio\b/i;
/** The sentence on a card that Zuke made for a saved word. */
const SENTENCE_FILE = /@media\/[0-9a-f]{16}\.mp3/g;

const SIDES = /\n\s*---+\s*\n/;
/** What Markdown says, one line for each of its own. */
const plain = (text: string) => text.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(#+|>|[-*+]|\d+\.)\s+/gm, "").replace(/\\([\\`*_{}[\]<>#|])/g, "$1").replace(/[*_`]+/g, "");

const byPos = (t: Template) => Object.values(t.fields ?? {}).sort((a, b) => ((a.pos ?? "") < (b.pos ?? "") ? -1 : 1));
const valueOf = (card: Card, id: string) => { const value = card.fields?.[id]?.value; return typeof value === "string" ? value : ""; };
const isGone = (card: Card) => Boolean(card["archived?"] || card["trashed?"]);

/** Fields of text that the last side shows and no side before it does. */
function placeFor(template: Template): string | null {
  const sides = (template.content ?? "").split(SIDES), last = sides.pop()!;
  if (!sides.length) return null;
  const has = (side: string, name: string) => new RegExp(`<<\\s*(?:[^>]*[\\s:#^/])?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*>>`).test(side);
  const free = byPos(template).filter((f) => f.name && (!f.type || f.type === "text") && has(last, f.name) && !sides.some((s) => has(s, f.name!)));
  return (free.find((f) => /reading|kana|pinyin|pronunciation/i.test(f.name!)) ?? free.find((f) => /meaning|definition|translation|english|back|answer/i.test(f.name!)) ?? free.find((f) => !/sentence|example|context|source|image|picture/i.test(f.name!)))?.id ?? null;
}

const PAGE = 100, MOST_PAGES = 200;
/** Templates change rarely, and every card asks for its own. */
const TEMPLATE_MS = 10 * 60_000;

export function mochiVoices(call: Asks, attach: (c: Connection, card: string, name: string, audio: Buffer) => Promise<void>, detach: (c: Connection, card: string, name: string) => Promise<void>): Voices {
  const templates = new Map<string, { at: number; template: Template }>();
  async function templateOf(c: Connection, card: Card): Promise<Template | null> {
    const id = card["template-id"];
    if (!id || !Object.keys(card.fields ?? {}).length) return null;
    const key = `${c.id} ${id}`, had = templates.get(key);
    if (had && Date.now() - had.at < TEMPLATE_MS) return had.template;
    // One of Mochi's own, or one that was deleted, can still be on a card.
    const template = await call<Template>(c, `templates/${encodeURIComponent(id)}`).catch((err: unknown) => { if (err instanceof Missing) return {}; throw err; });
    templates.set(key, { at: Date.now(), template });
    return template;
  }

  async function readCard(c: Connection, card: Card): Promise<CardText> {
    const template = await templateOf(c, card);
    const values = template ? byPos(template).map((f) => valueOf(card, f.id)) : (card.content ?? "").split(SIDES);
    const raw = `${values.join("\n")}\n${card.content ?? ""}`, made = card["manual-tags"]?.includes("zuke");
    return { card: card.id, kind: template ? card["template-id"]! : "text", fields: values.map((v) => plain(withoutFormMarkdown(v))), count: 1, ours: OURS.test(raw), spoken: SOUND.test(made ? raw.replace(SENTENCE_FILE, "") : raw) };
  }

  const cardOf = async (c: Connection, id: string): Promise<Card | null> => {
    const card = await call<Card>(c, `cards/${encodeURIComponent(id)}`).catch((err: unknown) => { if (err instanceof Missing) return null; throw err; });
    return card && !isGone(card) ? card : null;
  };

  return {
    // Mochi cannot say what is new, so every card is read each time.
    minutes: 180,

    async cards(c, deck) {
      const found: { card: string; text: CardText }[] = [];
      let bookmark: string | undefined;
      for (let page = 0; page < MOST_PAGES; page++) {
        const reply = await call<{ bookmark?: string; docs: Card[] }>(c, `cards/?${new URLSearchParams({ "deck-id": deck.id, limit: String(PAGE), ...(bookmark ? { bookmark } : {}) })}`);
        if (reply.docs.length === 0) break;
        for (const card of reply.docs) if (!isGone(card)) found.push({ card: card.id, text: await readCard(c, card) });
        if (!reply.bookmark || reply.bookmark === bookmark) break;
        bookmark = reply.bookmark;
      }
      return found;
    },

    async read(c, cards) {
      const found: CardText[] = [];
      for (const id of cards) { const card = await cardOf(c, id); if (card) found.push(await readCard(c, card)); }
      return found;
    },

    async whereabouts(c, cards) {
      const found = new Map<string, string>();
      for (const id of cards) { const deck = (await cardOf(c, id))?.["deck-id"]; if (deck) found.set(id, deck); }
      return found;
    },

    async add(c, id, voices, fits) {
      let seen = "";
      // Read, prepared, and read again, so nothing somebody writes in between is lost.
      for (let round = 0; round < 4; round++) {
        const card = await cardOf(c, id);
        if (!card) return "gone";
        const text = await readCard(c, card);
        if (text.ours) return "added";
        if (text.spoken) return "spoken";
        if (!fits(text)) return "other";
        const template = await templateOf(c, card), place = template && placeFor(template);
        if (template ? !place : !SIDES.test(card.content ?? "")) return "none";
        const same = seen === JSON.stringify([card.content, card.fields]);
        seen = JSON.stringify([card.content, card.fields]);
        if (!same) {
          for (const v of voices) await attach(c, id, `zuke${v.name}.mp3`, v.audio);
          continue;
        }
        const sounds = voices.map((v) => `![](@media/zuke${v.name}.mp3)`).join("\n\n"), after = (text: string) => (text ? `${text}\n\n${sounds}` : sounds);
        await call(c, `cards/${encodeURIComponent(id)}`, place ? { fields: { [place]: { id: place, value: after(valueOf(card, place)) } } } : { content: after(card.content!) });
        return "added";
      }
      throw new Error("The card is being changed right now.");
    },

    async remove(c, id) {
      const card = await cardOf(c, id);
      if (!card) return;
      const content = card.content ?? "", fields = Object.keys(card.fields ?? {}).filter((f) => OURS.test(valueOf(card, f)));
      const names = new Set([content, ...fields.map((f) => valueOf(card, f))].flatMap((text) => [...text.matchAll(OURS_ALL)].map((m) => m[1]!)));
      if (!names.size) return;
      await call(c, `cards/${encodeURIComponent(id)}`, {
        ...(fields.length ? { fields: Object.fromEntries(fields.map((f) => [f, { id: f, value: valueOf(card, f).replace(OURS_ALL, "") }])) } : {}),
        ...(!fields.length ? { content: content.replace(OURS_ALL, "") } : {}),
      });
      for (const name of names) await detach(c, id, name);
    },
  };
}
