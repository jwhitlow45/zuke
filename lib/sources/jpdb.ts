import { requestJson } from "../net";
import { str, WordRefused, type Connection, type Source } from "./types";

/** jpdb.io, a Japanese flashcard site. It writes its own cards, so it needs only the word and the sentence. */

const call = <T>(c: Connection, path: string, body: unknown = {}) =>
  requestJson<T>(`https://jpdb.io/api/v1/${path}`, {
    allowPrivate: false,
    method: "POST",
    headers: { Authorization: `Bearer ${c.secret}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

type Vocabulary = [vid: number, sid: number, spelling: string, reading: string];

/** Asks for the word by itself, and takes the entry with the same spelling and reading. */
async function find(c: Connection, { word, reading }: { word: string; reading: string | null }): Promise<Vocabulary | undefined> {
  const { vocabulary } = await call<{ vocabulary: Vocabulary[] }>(c, "parse", {
    text: word, token_fields: ["vocabulary_index"], position_length_encoding: "utf16", vocabulary_fields: ["vid", "sid", "spelling", "reading"],
  });
  return vocabulary.find((v) => v[2] === word && reading?.split("、").includes(v[3])) ?? vocabulary.find((v) => v[2] === word || v[3] === word);
}

async function listDecks(c: Connection) {
  const { decks } = await call<{ decks: [number, string, number, boolean][] }>(c, "list-user-decks", { fields: ["id", "name", "vocabulary_count", "is_built_in"] });
  return decks.map(([id, name, cards, builtIn]) => ({ id: String(id), name, cards, builtIn }));
}

export const jpdb: Source = {
  // Only confirms that the key still works. Words are sent as they are saved.
  intervalSeconds: 900,

  decks: {
    list: listDecks,
    create: (c, name) => call(c, "deck/create-empty", { name }),
    rename: (c, id, name) => call(c, "deck/rename", { id: Number(id), name }),
    remove: (c, id) => call(c, "deck/delete", { id: Number(id) }),
  },

  async test(c) {
    const { decks } = await call<{ decks: [number, string][] }>(c, "list-user-decks", { fields: ["id", "name"] });
    if (decks.length === 0) throw new Error("There are no decks on jpdb yet. Make one there first.");
    return { message: "Connected. Choose where saved words go.", wordDecks: decks.map(([id, name]) => ({ id: String(id), name })) };
  },

  async poll(c) {
    await call(c, "ping");
    return {};
  },

  async send(c, word, to) {
    const found = await find(c, word);
    if (!found) throw new WordRefused("jpdb does not have this word.");
    const deck = Number(to);
    const [vid, sid] = found;
    await call(c, "deck/add-vocabulary", { id: deck, vocabulary: [[vid, sid]] });
    if (word.sentence) await call(c, "set-card-sentence", { vid, sid, sentence: word.sentence });
    return [deck, vid, sid].join(":");
  },

  async unsend(c, sent) {
    let [deck, vid, sid] = sent.card?.split(":").map(Number) ?? [];
    if (deck === undefined) {
      deck = Number(sent.deck ?? str(c.config, "wordDeck"));
      [vid, sid] = (await find(c, sent)) ?? [];
    }
    if (!deck || vid === undefined) return;
    await call(c, "deck/remove-vocabulary", { id: deck, vocabulary: [[vid, sid]] }).catch(async (err: unknown) => {
      // A deck deleted on jpdb took its words along.
      if ((await listDecks(c)).some((d) => d.id === String(deck))) throw err;
    });
  },
};
