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

export const jpdb: Source = {
  // Only confirms that the key still works. Words are sent as they are saved.
  intervalSeconds: 900,

  async test(c) {
    const { decks } = await call<{ decks: [number, string][] }>(c, "list-user-decks", { fields: ["id", "name"] });
    if (decks.length === 0) throw new Error("There are no decks on jpdb yet. Make one there first.");
    return { message: "Connected. Choose where saved words go.", wordDecks: decks.map(([id, name]) => ({ id: String(id), name })) };
  },

  async poll(c) {
    await call(c, "ping");
    return {};
  },

  async send(c, word) {
    const { vocabulary } = await call<{ vocabulary: Vocabulary[] }>(c, "parse", {
      text: word.word, token_fields: ["vocabulary_index"], position_length_encoding: "utf16", vocabulary_fields: ["vid", "sid", "spelling", "reading"],
    });
    const found = vocabulary.find((v) => v[2] === word.word && word.reading?.split("、").includes(v[3])) ?? vocabulary.find((v) => v[2] === word.word || v[3] === word.word);
    if (!found) throw new WordRefused("jpdb does not have this word.");
    const [vid, sid] = found;
    await call(c, "deck/add-vocabulary", { id: Number(str(c.config, "wordDeck")), vocabulary: [[vid, sid]] });
    if (word.sentence) await call(c, "set-card-sentence", { vid, sid, sentence: word.sentence });
  },
};
