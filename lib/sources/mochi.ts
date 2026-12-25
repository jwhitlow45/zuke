import { randomUUID } from "node:crypto";
import { Busy, explainError, Missing, request, requestJson } from "../net";
import { formMarkdown } from "../wordForm";
import { mochiVoices } from "./mochiVoices";
import { type Connection, type Source } from "./types";

/** Mochi, a flashcard app with an official API. Cards are written in Markdown. */

const turns = new Map<string, Promise<unknown>>();
const WAIT_MS = 1500, TIMES = 4;

/** Mochi answers one question at a time for each account, so the others here wait. Something else can still be asking, and then a moment later is fine. */
async function inTurn<T>({ id }: Connection, ask: () => Promise<T>): Promise<T> {
  const patiently = async (): Promise<T> => {
    for (let time = 1; ; time++) {
      try {
        return await ask();
      } catch (err) {
        if (!(err instanceof Busy) || time === TIMES) throw err;
        await new Promise((r) => setTimeout(r, WAIT_MS * time));
      }
    }
  };
  const turn = (turns.get(id) ?? Promise.resolve()).then(patiently, patiently);
  turns.set(id, turn.catch(() => {}));
  return turn;
}

const call = <T>(c: Connection, path: string, body?: unknown) =>
  inTurn(c, () => requestJson<T>(`https://app.mochi.cards/api/${path}`, {
    allowPrivate: false,
    method: body ? "POST" : "GET",
    // The key is the user name, and there is no password.
    headers: { Authorization: `Basic ${Buffer.from(`${c.secret}:`).toString("base64")}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }));

async function detach(c: Connection, card: string, name: string): Promise<void> {
  const { status } = await inTurn(c, () => request(`https://app.mochi.cards/api/cards/${encodeURIComponent(card)}/attachments/${name}`, {
    allowPrivate: false, method: "DELETE", headers: { Authorization: `Basic ${Buffer.from(`${c.secret}:`).toString("base64")}` },
  }));
  if (status >= 300 && status !== 404) throw new Error(`It answered with status ${status}.`);
}

async function attach(c: Connection, card: string, name: string, audio: Buffer): Promise<void> {
  const edge = `zuke-${randomUUID()}`;
  const head = `--${edge}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: audio/mpeg\r\n\r\n`;
  const reply = await inTurn(c, () => request(`https://app.mochi.cards/api/cards/${encodeURIComponent(card)}/attachments/${name}`, {
    allowPrivate: false, method: "POST", timeoutMs: 30_000,
    headers: { Authorization: `Basic ${Buffer.from(`${c.secret}:`).toString("base64")}`, "Content-Type": `multipart/form-data; boundary=${edge}` },
    body: Buffer.concat([Buffer.from(head), audio, Buffer.from(`\r\n--${edge}--\r\n`)]),
  }));
  if (reply.status >= 300) throw new Error(`It answered with status ${reply.status}.`);
}

type Decks = { bookmark?: string; docs: { id: string; name: string; "archived?"?: boolean; "trashed?"?: unknown }[] };

async function listDecks(c: Connection) {
  const decks: Decks["docs"] = [];
  let bookmark: string | undefined;
  // A bookmark can also come with the last page, so an empty page is what ends it.
  for (let page = 0; page < 20; page++) {
    const reply = await call<Decks>(c, `decks/${bookmark ? `?bookmark=${encodeURIComponent(bookmark)}` : ""}`);
    if (reply.docs.length === 0) break;
    decks.push(...reply.docs);
    if (!reply.bookmark || reply.bookmark === bookmark) break;
    bookmark = reply.bookmark;
  }
  return decks.filter((d) => !d["archived?"] && !d["trashed?"]);
}

const audioFile = (wordId: string) => `${wordId.replaceAll("-", "").slice(0, 16)}.mp3`;

const escape = (s: string) => s.replace(/([\\`*_{}[\]<>#|])/g, "\\$1");

export const mochi: Source = {
  intervalSeconds: 900,

  decks: {
    // Mochi counts cards one deck at a time, and allows one question at a time, so that would take too long.
    list: async (c) => (await listDecks(c)).map((d) => ({ id: d.id, name: d.name, cards: null })),
    create: (c, name) => call(c, "decks/", { name }),
    rename: (c, id, name) => call(c, `decks/${encodeURIComponent(id)}`, { name }),
    // Into the trash and not deleted, so it can be brought back in Mochi.
    remove: (c, id) => call(c, `decks/${encodeURIComponent(id)}`, { "trashed?": new Date().toISOString() }),
  },

  voices: mochiVoices(call, attach, detach),

  async test(c) {
    const usable = await listDecks(c);
    if (usable.length === 0) throw new Error("There are no decks on Mochi yet. Make one there first.");
    return { message: "Connected. Choose where saved words go.", wordDecks: usable.map((d) => ({ id: d.id, name: d.name })) };
  },

  async poll(c) {
    await call(c, "decks/");
    return {};
  },

  async send(c, w, deck, { audio }) {
    const at = w.matched ? w.sentence.indexOf(w.matched) : -1;
    const sentence = at < 0 ? escape(w.sentence) : `${escape(w.sentence.slice(0, at))}**${escape(w.matched!)}**${escape(w.sentence.slice(at + w.matched!.length))}`;
    const front = [`# ${escape(w.word)}`, sentence];
    const back = [w.reading && escape(w.reading), escape(w.meaning), w.url ? `[${escape(w.title ?? "Source")}](${w.url})` : w.title && escape(w.title)];
    const sound = await audio();
    const file = audioFile(w.id);
    if (sound) back.push(`![](@media/${file})`);
    const { id } = await call<{ id: string }>(c, "cards/", { "deck-id": deck, content: `${front.filter(Boolean).join("\n\n")}\n\n---\n\n${back.filter(Boolean).join("\n\n")}`, "manual-tags": ["zuke"] });
    // The card is there now, so an error here must not have it made again.
    if (sound) await attach(c, id, file, sound).catch((err: unknown) => console.warn(`Mochi did not take the audio of a card: ${explainError(err)}`));
    return id;
  },

  async changeAudio(c, w, id, sound) {
    const path = `cards/${encodeURIComponent(id)}`, file = audioFile(w.id), line = `![](@media/${file})`;
    const read = () => call<{ content?: string }>(c, path).then((card) => card.content ?? "", (err: unknown) => { if (err instanceof Missing) return null; throw err; });
    const had = await read();
    if (had === null || had.includes(line) === (sound !== null)) return;
    if (sound) await attach(c, id, file, sound);
    // Read again, so that nothing somebody wrote in the meantime is lost.
    const content = await read();
    if (content === null || content.includes(line) === (sound !== null)) return;
    await call(c, path, { content: sound ? `${content}\n\n${line}` : content.replace(`\n\n${line}`, "").replace(line, "") });
    if (!sound) await detach(c, id, file);
  },

  async addForm(c, w, id, form) {
    const path = `cards/${encodeURIComponent(id)}`, text = formMarkdown(form, escape);
    const content = await call<{ content?: string }>(c, path).then((card) => card.content ?? "", (err: unknown) => { if (err instanceof Missing) return null; throw err; });
    if (content !== null && !content.includes(text)) await call(c, path, { content: `${content}\n\n${text}` });
  },

  /** Into the trash, like decks. */
  async unsend(c, { card }) {
    if (!card) return;
    await call(c, `cards/${encodeURIComponent(card)}`, { "trashed?": new Date().toISOString() }).catch((err: unknown) => { if (!(err instanceof Missing)) throw err; });
  },
};
