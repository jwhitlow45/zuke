import { requestJson } from "../net";
import { str, type Connection, type Source } from "./types";

/** Mochi, a flashcard app with an official API. Cards are written in Markdown. */

const call = <T>(c: Connection, path: string, body?: unknown) =>
  requestJson<T>(`https://app.mochi.cards/api/${path}`, {
    allowPrivate: false,
    method: body ? "POST" : "GET",
    // The key is the user name, and there is no password.
    headers: { Authorization: `Basic ${Buffer.from(`${c.secret}:`).toString("base64")}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });

type Decks = { bookmark?: string; docs: { id: string; name: string; "archived?"?: boolean; "trashed?"?: unknown }[] };

const escape = (s: string) => s.replace(/([\\`*_{}[\]<>#|])/g, "\\$1");

export const mochi: Source = {
  intervalSeconds: 900,

  async test(c) {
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
    const usable = decks.filter((d) => !d["archived?"] && !d["trashed?"]);
    if (usable.length === 0) throw new Error("There are no decks on Mochi yet. Make one there first.");
    return { message: "Connected. Choose where saved words go.", wordDecks: usable.map((d) => ({ id: d.id, name: d.name })) };
  },

  async poll(c) {
    await call(c, "decks/");
    return {};
  },

  async send(c, w) {
    const at = w.matched ? w.sentence.indexOf(w.matched) : -1;
    const sentence = at < 0 ? escape(w.sentence) : `${escape(w.sentence.slice(0, at))}**${escape(w.matched!)}**${escape(w.sentence.slice(at + w.matched!.length))}`;
    const front = [`# ${escape(w.word)}`, sentence];
    const back = [w.reading && escape(w.reading), escape(w.meaning), w.url ? `[${escape(w.title ?? "Source")}](${w.url})` : w.title && escape(w.title)];
    await call(c, "cards/", { "deck-id": str(c.config, "wordDeck"), content: `${front.filter(Boolean).join("\n\n")}\n\n---\n\n${back.filter(Boolean).join("\n\n")}`, "manual-tags": ["zuke"] });
  },
};
