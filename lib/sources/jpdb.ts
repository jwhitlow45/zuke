import { call, listDecks } from "./jpdbApi";
import { learnedInJpdb, pollJpdb } from "./jpdbReviews";
import { jpdbStudy } from "./jpdbStudy";
import { AUTOMATIC, str, WordRefused, type Connection, type Source } from "./types";

/** jpdb.io, a Japanese flashcard site. It writes its own cards, so it needs only the word and the sentence. */

type Vocabulary = [vid: number, sid: number, spelling: string, reading: string];

/** Asks for the word by itself, and takes the entry with the same spelling and reading. */
async function find(c: Connection, { word, reading }: { word: string; reading: string | null }): Promise<Vocabulary | undefined> {
  const { vocabulary } = await call<{ vocabulary: Vocabulary[] }>(c, "parse", {
    text: word, token_fields: ["vocabulary_index"], position_length_encoding: "utf16", vocabulary_fields: ["vid", "sid", "spelling", "reading"],
  });
  return vocabulary.find((v) => v[2] === word && reading?.split("、").includes(v[3])) ?? vocabulary.find((v) => v[2] === word || v[3] === word);
}

export const jpdb: Source = {
  intervalSeconds: 900,

  decks: {
    list: listDecks,
    create: (c, name) => call(c, "deck/create-empty", { name }),
    rename: (c, id, name) => call(c, "deck/rename", { id: Number(id), name }),
    remove: (c, id) => call(c, "deck/delete", { id: Number(id) }),
  },

  study: jpdbStudy,
  poll: pollJpdb,
  learned: learnedInJpdb,

  async test(c) {
    const decks = (await listDecks(c)).filter((d) => !d.builtIn);
    return { message: "Connected. Reviews are counted from now\u00a0on.", wordDecks: [{ id: AUTOMATIC, name: "Zuke deck" }, ...decks.map(({ id, name }) => ({ id, name }))] };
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
