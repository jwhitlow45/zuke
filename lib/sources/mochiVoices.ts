import { attach, call, detach } from "./mochiApi";
import { allCards, byPos, cardOf, OURS, readCard, SIDES, templateOf, valueOf, type Template } from "./mochiCards";
import type { CardText, Voices } from "./types";

/** Recordings of words on Mochi cards that are there already. */

/** With the empty line that was put before it. */
const OURS_ALL = /\n{0,2}!\[\]\(@media\/(zuke[0-9a-f]{12}\.mp3)\)/g;

/** Fields of text that the last side shows and no side before it does. */
function placeFor(template: Template): string | null {
  const sides = (template.content ?? "").split(SIDES), last = sides.pop()!;
  if (!sides.length) return null;
  const has = (side: string, name: string) => new RegExp(`<<\\s*(?:[^<>]*[\\s:#^/])?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*>>`).test(side);
  const free = byPos(template).filter((f) => f.name && (!f.type || f.type === "text") && has(last, f.name) && !sides.some((s) => has(s, f.name!)));
  return (free.find((f) => /reading|kana|pinyin|pronunciation/i.test(f.name!)) ?? free.find((f) => /meaning|definition|translation|english|back|answer/i.test(f.name!)) ?? free.find((f) => !/sentence|example|context|source|image|picture/i.test(f.name!)))?.id ?? null;
}

export const mochiVoices: Voices = {
  // Mochi cannot say what is new, so every card is read each time.
  minutes: 180,

  async cards(c, deck) {
    const found: { card: string; text: CardText }[] = [];
    for (const card of await allCards(c, deck.id)) found.push({ card: card.id, text: await readCard(c, card) });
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
