import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { available, body, finish, serve } from "./helpers.mts";
import { ask } from "./ask.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { listCards, moreCards, openCard, readSearch, removeCard, suspendCard } = await import("../lib/deckCards");
const { SOURCES } = await import("../lib/sources");
const { saveWord } = await import("../lib/words");
type Connection = import("../lib/sources/types").Connection;

type Card = { cardId: number; note: number; ord: number; deckName: string; modelName: string; queue: number; reps: number; fields: Record<string, { value: string; order: number }>; question: string; answer: string };

describe("the cards of a deck", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let user: { id: string; languages: { language: string }[] }, connection = "", cards: Card[] = [], asked: { action: string; params: any }[] = [];
  /** Whether the add-on is there, which is what gives the next card. */
  let addon = false;
  const TEMPLATES: Record<string, object> = {
    Voiced: { "Card 1": { Front: "{{Word}}<!-- {{Extra}} -->", Back: "{{FrontSide}}<hr id=answer>{{Meaning}}{{Extra}}{{Word}}" }, "Card 2": { Front: "{{Meaning}}{{type:Word}}", Back: "{{type:Word}}{{tts ja_JP voices=Any:Word}}" } },
  };
  const card = (cardId: number, more: Partial<Card> = {}): Card => ({
    cardId, note: cardId, ord: 0, deckName: "Core", modelName: "Voiced", queue: 2, reps: 3,
    fields: { Word: { value: `語${cardId}[sound:word.mp3]`, order: 0 }, Meaning: { value: "word", order: 1 }, Extra: { value: "[sound:it's.mp3]", order: 2 } },
    question: `語${cardId}[anki:play:q:0]`, answer: `語${cardId}[anki:play:q:0]<hr id=answer>word[anki:play:a:0][anki:play:a:1]`, ...more,
  });

  before(async () => {
    await ready();
    const id = await auth.createAccount({ username: "Looker", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    user = { id, languages: [{ language: "ja" }] };
    const url = await serve(async (req, res) => {
      const { action, params } = JSON.parse(await body(req));
      asked.push({ action, params });
      const results: Record<string, () => unknown> = {
        deckNamesAndIds: () => ({ Core: 11, "Core::Verbs": 12 }),
        findCards: () => cards.filter((c) => !params.query.includes("is:suspended") || c.queue === -1).map((c) => c.cardId),
        cardsInfo: () => params.cards.map((n: number) => cards.find((c) => c.cardId === n) ?? {}),
        notesInfo: () => params.notes.map((n: number) => ({ noteId: n, cards: cards.filter((c) => c.note === n).map((c) => c.cardId) })),
        modelTemplates: () => TEMPLATES[params.modelName],
        deleteNotes: () => { cards = cards.filter((c) => !params.notes.includes(c.note)); return null; },
        suspend: () => { for (const c of cards) if (params.cards.includes(c.cardId)) c.queue = -1; return true; },
        unsuspend: () => { for (const c of cards) if (params.cards.includes(c.cardId)) c.queue = 2; return true; },
        retrieveMediaFile: () => (params.filename === "word.mp3" ? Buffer.from("sound").toString("base64") : false),
      };
      res.end(JSON.stringify({ result: results[action]!(), error: null }));
    }, async (req, res) => {
      const { action } = JSON.parse(await body(req));
      if (!addon) return void res.writeHead(404).end();
      const next = cards.filter((c) => c.queue !== -1).map((c) => ({ id: String(c.cardId), stamp: "1", kind: "review", deck: "Core", number: 1, front: c.question, back: c.answer, css: "", waits: ["1m", "2d", "4d", "5d"], autoplay: false, replays: false }));
      res.end(JSON.stringify({ zuke: 1, ...(action === "study" && { study: { name: "Core", cards: next.slice(0, 2), counts: { new: 0, learning: 0, review: next.length }, later: null, undo: false, counted: false } }) }));
    });
    connection = (await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, allow_private) VALUES ($1, 'anki', 'Anki', $2, true) RETURNING id", [id, JSON.stringify({ url })]))[0]!.id;
  });
  beforeEach(() => { asked = []; addon = false; });
  after(() => finish(() => pool().end()));
  const list = (params: Parameters<typeof readSearch>[0] = {}, deck = "11") => listCards(user, connection, deck, readSearch(params));

  it("lists the newest first, some at a time, and says which are in a deck inside", async () => {
    cards = [...Array(70)].map((_, i) => card(100 + i, i === 69 ? { deckName: "Core::Verbs" } : {}));
    const { name, cards: first, later } = await list();
    assert.deepEqual([name, first.length, later.length, first[0]!.title, first[0]!.deck, first[1]!.deck], ["Core", 60, 10, "語169", "Core::Verbs", null]);
    assert.deepEqual((await moreCards(user, connection, name, later)).map((c) => c.title), [...Array(10)].map((_, i) => `語${109 - i}`));
    assert.equal((await list({ order: "oldest" })).cards[0]!.title, "語100");
    // What an address can say has no way into what Anki is asked.
    assert.deepEqual(await moreCards(user, connection, name, ["1 or deck:*", ""]), []);
    await assert.rejects(list({}, "99"), /no longer there/);
  });

  it("looks for what somebody wrote as it is, and not as a search of Anki", async () => {
    cards = [card(1)];
    await list({ q: ` to  "eat" deck:x* -a_b\\ `, show: "suspended" });
    const { query: said } = asked.find((a) => a.action === "findCards")!.params;
    for (const part of [`"to"`, `\\"eat\\"`, `deck\\:x\\*`, `"-a\\_b\\\\"`, " is:suspended"]) assert.ok(said.includes(part), `${part} in ${said}`);
    assert.deepEqual(readSearch({ q: "a ".repeat(50), show: "is:new or deck:*", order: "up" }), { words: Array(8).fill("a"), show: null, order: "newest" });
  });

  it("knows the sounds on a card, which AnkiConnect only numbers", async () => {
    cards = [card(1), card(2, { note: 1, ord: 1, question: "word[[type:Word]]", answer: "[[type:Word]][anki:play:a:0]" })];
    const sounds = (html: string) => [...html.matchAll(/<zuke-sound ([^>]*)>/g)].map(([, said]) => said);
    const first = await openCard(user, connection, "1"), second = await openCard(user, connection, "2");
    assert.deepEqual([sounds(first.front), sounds(first.back)], [[`name="word.mp3"`], [`name="word.mp3" front`, `name="it's.mp3"`, `name="word.mp3"`]]);
    assert.deepEqual([first.cards, first.reviews, first.word], [["1", "2"], 3, false]);
    // The field to type into is only in the answer.
    assert.equal(second.front, "word");
    assert.match(second.back, /^<span id="typeans">語2<\/span>/);
    assert.deepEqual(sounds(second.back), [`say="語2" lang="ja-JP"`]);
  });

  it("gets files through AnkiConnect where the add-on is not installed", async () => {
    const c = { ...(await query<Connection>("SELECT * FROM connections WHERE id = $1", [connection]))[0]!, secret: "key" }, { file } = SOURCES.anki!.study!;
    assert.deepEqual(await file(c, "word.mp3", null), { bytes: Buffer.from("sound"), version: null });
    assert.equal(await file(c, "gone.mp3", null), null);
  });

  it("suspends a card and lets it come up again", async () => {
    cards = [card(1), card(2)];
    await suspendCard(user, connection, "1", true);
    assert.deepEqual((await list({ show: "suspended" })).cards.map((c) => [c.id, c.suspended]), [["1", true]]);
    await suspendCard(user, connection, "1", false);
    assert.equal((await list({ show: "suspended" })).cards.length, 0);
    await assert.rejects(suspendCard(user, connection, "3", true), /no longer there/);
  });

  it("suspends a card while it is studied, and says which one is next then", async () => {
    addon = true;
    cards = [card(1), card(2), card(3)];
    const session = await auth.startVerifiedSession(user.id, "");
    const step = async (more: object) => (await ask("POST", `study/${connection}`, session, { deck: "11", ...more })).json;
    const first = await step({});
    assert.deepEqual([first.suspends, first.cards.map((c: { id: string }) => c.id)], [true, ["1", "2"]]);
    assert.deepEqual((await step({ suspend: { card: "1", on: true } })).cards.map((c: { id: string }) => c.id), ["2", "3"]);
    assert.deepEqual((await step({ suspend: { card: "1", on: false } })).cards.map((c: { id: string }) => c.id), ["1", "2"]);
    assert.match((await step({ suspend: { card: "9", on: true } })).error, /no longer there/);
  });

  it("removes a card with the others of its note, and the saved word it was made for", async () => {
    cards = [card(1), card(2, { note: 1, ord: 1 }), card(3)];
    const word = await saveWord(user.id, { language: "ja", word: "食べる", sentence: "食べる。" }), kept = await saveWord(user.id, { language: "ja", word: "飲む", sentence: "飲む。" });
    await query("INSERT INTO word_deliveries (word_id, connection_id, card) VALUES ($1, $3, '1'), ($2, $3, '3')", [word, kept, connection]);
    assert.equal((await openCard(user, connection, "2")).word, true);
    await removeCard(user, connection, "2");
    assert.deepEqual(cards.map((c) => c.cardId), [3]);
    assert.deepEqual((await query<{ word: string }>("SELECT word FROM saved_words WHERE user_id = $1", [user.id])).map((w) => w.word), ["飲む"]);
    await assert.rejects(removeCard(user, connection, "2"), /no longer there/);
  });

  it("is only for who the app belongs to", async () => {
    cards = [card(1)];
    const [other] = await query<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ('Other', 'x') RETURNING id");
    const them = { id: other!.id, languages: [] };
    for (const look of [() => listCards(them, connection, "11", readSearch({})), () => openCard(them, connection, "1"), () => suspendCard(them, connection, "1", true), () => removeCard(them, connection, "1")]) await assert.rejects(look(), /not connected/);
    assert.equal(cards.length, 1);
    assert.deepEqual(asked, []);
  });
});
