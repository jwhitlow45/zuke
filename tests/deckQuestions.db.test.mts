import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { available, body, finish, serve } from "./helpers.mts";

const { pool, query, ready, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { open, updateConnection } = await import("../lib/connections");
const { guessLanguage } = await import("../lib/deckGuess");
const { answerDeck, deckQuestions, findNextUndecided, findUndecided, questionsOf } = await import("../lib/deckQuestions");
const { followRename, listDecks } = await import("../lib/decks");
const { insertEntry } = await import("../lib/entries");
const { resolve, reviewCount } = await import("../lib/review");
const { SOURCES } = await import("../lib/sources");
type Undecided = import("../lib/deckQuestions").Undecided;

const cards = (...fields: string[][]) => fields.map((f, i) => ({ card: String(i), kind: "Basic", fields: f }));
const many = (fields: string[], n = 12) => cards(...Array.from({ length: n }, () => fields));

describe("decks without a language", { skip: !available && "no Postgres on localhost:5433" }, () => {
  before(ready);
  after(() => finish(() => pool().end()));

  describe("the guess", () => {
    before(async () => {
      const words: Record<string, [string, string][]> = {
        es: [["perro", "dog"], ["casa", "house"], ["actor", "actor"], ["vino", "wine"], ["mesa", "table"]],
        pt: [["cão", "dog"], ["casa", "house"], ["actor", "actor"], ["vinho", "wine"], ["mesa", "table"]],
      };
      for (const [language, list] of Object.entries(words)) {
        await query("INSERT INTO dictionary_versions (language, version, loaded_at) VALUES ($1, '1', now())", [language]);
        for (const [id, [word, gloss]] of list.entries()) await query("INSERT INTO wiktionary_words (language, id, key, word, data) VALUES ($1, $2, $3, $3, $4)", [language, id, word, JSON.stringify([{ pos: ["n"], notes: [], glosses: [gloss] }])]);
      }
      await query("INSERT INTO wiktionary_forms (language, key, word, word_key, note) VALUES ('es', 'perros', 'perro', 'perro', 'plural')");
    });
    const guess = async (deck: string, on: Parameters<typeof guessLanguage>[1], ...mine: string[]) => { const { language, by, foreign } = await guessLanguage(deck, on, mine); return [language, by, ...(foreign ? ["foreign"] : [])]; };

    it("goes by the letters on the cards first", async () => {
      assert.deepEqual(await guess("Core", many(["食べる", "to eat"]), "ja"), ["ja", "cards"]);
      assert.deepEqual(await guess("Core", many(["물", "water"]), "ja", "ko"), ["ko", "cards"]);
      assert.deepEqual(await guess("Core", many(["собака", "dog"]), "ja", "ru"), ["ru", "cards"], "Cyrillic is for the one that somebody learns");
      assert.deepEqual(await guess("Spanish", many(["食べる", "comer"]), "es", "ja"), ["ja", "cards"], "whatever the deck is called");
      assert.deepEqual(await guess("Core", many(["<b>dog</b>[sound:犬.mp3]", "x"]), "ja"), [null, null], "the name of a sound file is not on the card");
      assert.deepEqual(await guess("Core", [...many(["dog", "Hund"]), ...many(["犬", "dog"], 4)], "ja"), [null, null], "a few cards are not the deck");
      assert.deepEqual(await guess("Physics", many(["ΔE = hν", "energy of a photon"]), "el", "ja"), [null, null], "a formula is not Greek");
    });

    it("tells Japanese from Chinese by its kana, or by the name", async () => {
      const kanji = many(["山", "mountain"]);
      assert.deepEqual(await guess("Kanji", kanji, "ja"), ["ja", "cards"]);
      assert.deepEqual(await guess("HSK 1", kanji, "zh"), ["zh", "cards"]);
      assert.deepEqual(await guess("Core", kanji, "ja", "zh"), [null, null]);
      assert.deepEqual(await guess("Chinese::Core", kanji, "ja", "zh"), ["zh", "cards"]);
      assert.deepEqual(await guess("Core", [...kanji, ...many(["飲む", "to drink"], 3)], "ja", "zh"), ["ja", "cards"]);
      assert.deepEqual(await guess("Chinese characters", kanji, "ja"), ["zh", "name"], "still asked about");
    });

    it("then goes by the name, the innermost first", async () => {
      assert.deepEqual(await guess("Phrases::Japanese", many(["konnichiwa", "hello"]), "ja"), ["ja", "name"]);
      assert.deepEqual(await guess("Languages::Español::Verbs", many(["ir", "to go"]), "ja", "es"), ["es", "name"]);
      assert.deepEqual(await guess("English to French", many(["go", "aller"]), "fr"), [null, null], "two say nothing");
      assert.deepEqual(await guess("French::English to French", many(["go", "aller"]), "fr"), ["fr", "name"]);
      assert.deepEqual(await guess("かんじ", cards(["", ""]), "ja"), ["ja", "name"]);
      assert.deepEqual(await guess("German", many(["Hund", "dog"]), "ja"), ["de", "name"]);
    });

    it("knows languages in Latin letters only by words next to what they mean", async () => {
      const spanish = [...many(["el perro", "dog"], 4), ...many(["Vino", "wine, or came"], 4), ...many(["los perros", "the dogs, a dog"], 4)];
      assert.deepEqual(await guess("Core", spanish, "es", "pt"), ["es", "cards"]);
      assert.deepEqual(await guess("Core", spanish, "ja"), [null, null]);
      assert.deepEqual(await guess("Core", spanish.slice(0, 9), "es"), [null, null], "too few");
      assert.deepEqual(await guess("Core", many(["casa", "house"]), "es", "pt"), [null, null], "could be either");
      assert.deepEqual(await guess("Films", many(["actor", "a person in a film"]), "es"), [null, null], "a word in English too");
    });

    it("notices decks for languages nobody learns", async () => {
      assert.deepEqual(await guess("Core", many(["물", "water"]), "ja"), ["ko", "cards", "foreign"]);
      assert.deepEqual(await guess("Core", many(["собака", "dog"]), "ja"), [null, null, "foreign"]);
      assert.deepEqual(await guess("Core", many(["perro", "개"]), "es"), ["ko", "cards"], "Spanish for people who speak Korean, perhaps");
    });
  });

  describe("the questions", () => {
    const found = (deck: string, language: string | null, more: Partial<Undecided> = {}): Undecided => ({ deck, key: deck, seen: "", old: false, cards: 5, reviews: 2, seconds: 10, language, by: language === null ? null : "cards", ...more });
    const ask = (list: Undecided[], decks: Record<string, string> = {}) => questionsOf(list, { decks }).map((q) => [q.deck, q.language, q.decks]);

    it("ask once for decks inside another that are in the same language", () => {
      assert.deepEqual(ask([found("Core::Words", "ja"), found("Core::Kanji::One", "ja"), found("Songs", "ja")]), [["Core", "ja", 2], ["Songs", "ja", 1]]);
      assert.deepEqual(ask([found("Core::Audio", null), found("Core", "ja"), found("Core::Words", "ja")]), [["Core", "ja", 3]]);
      assert.deepEqual(ask([found("Languages::Japanese::A", "ja"), found("Languages::Japanese::B", "ja"), found("Languages::Korean", "ko")]), [["Languages::Japanese", "ja", 2], ["Languages::Korean", "ko", 1]]);
      assert.deepEqual(ask([found("Core::Words", "ja")]), [["Core::Words", "ja", 1]], "not for the rest of what is around it");
      assert.deepEqual(ask([found("School::Words", "ja"), found("School::Maths", null)]), [["School::Words", "ja", 1], ["School::Maths", null, 1]]);
      assert.deepEqual(ask([found("Core::Words", "ja"), found("Core::Songs", "ja")], { "Core::Korean": "ko" }), [["Core::Words", "ja", 1], ["Core::Songs", "ja", 1]], "one for both would be for a third as well");
    });

    it("keep a deck back until those in it that seem to be in another language are answered", () => {
      const list = [found("Languages", null), found("Languages::Japanese", "ja"), found("Languages::Korean", "ko")];
      assert.deepEqual(ask(list), [["Languages::Japanese", "ja", 1], ["Languages::Korean", "ko", 1]]);
      assert.deepEqual(ask(list, { "Languages::Japanese": "ja", "Languages::Korean": "none" }), [["Languages", null, 1]]);
    });

    it("leave out what has an answer, a language nobody learns, or was put aside long ago", () => {
      assert.deepEqual(ask([found("Core::Words", "ja"), found("Core::Kanji", "ja")], { Core: "ja" }), []);
      assert.deepEqual(ask([found("School", null), found("School::Kana", "ja")], { School: "none" }), []);
      assert.deepEqual(ask([found("Thai", "th", { foreign: true }), found("Empty", "ja", { reviews: 0, cards: 0 }), found("Aside", "ja", { reviews: 0, old: true })]), []);
      assert.deepEqual(ask([found("New", "ja", { reviews: 0 }), found("Studied", null, { old: true })]), [["New", "ja", 1], ["Studied", null, 1]]);
    });
  });

  describe("with Anki", () => {
    const context = { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 };
    type Deck = { id: number; reviews: [number, number, number?][]; notes: string[][]; session?: boolean };
    let decks: Record<string, Deck> = {}, url = "", me = "", id = "", asked: string[] = [];
    const DAY = 86400_000, now = Date.now();
    const answer = (action: string, params: any): unknown => {
      asked.push(params?.deck ? `${action} ${params.deck}` : action);
      if (action === "deckNamesAndIds") return Object.fromEntries(Object.entries(decks).map(([name, d]) => [name, d.id]));
      if (action === "getDeckStats") return Object.fromEntries(Object.values(decks).map((d) => [d.id, { deck_id: d.id, total_in_deck: d.notes.length, new_count: 0, learn_count: 0, review_count: 0 }]));
      if (action === "getDeckConfig") return { dyn: Boolean(decks[params.deck]!.session) };
      if (action === "getLatestReviewID") return Math.max(0, ...decks[params.deck]!.reviews.map(([at]) => at));
      if (action === "cardReviews") return decks[params.deck]!.reviews.filter(([at]) => at > params.startID).map(([at, ms, button = 3]) => [at, 1, 0, button, 1, 1, 2500, ms, 1]);
      if (action === "findCards") return [];
      // The first deck in the question is the one asked for, and the others are those inside it.
      if (action === "findNotes") { const deck = decks[/^"deck:([^"]+)"/.exec(params.query)![1]!]!; assert.equal(/ -is:new$/.test(params.query), deck.reviews.some(([, , button = 3]) => button > 0)); return deck.notes.map((_, i) => deck.id * 1000 + i); }
      if (action === "notesInfo") return params.notes.map((n: number) => ({ noteId: n, modelName: "Basic", fields: Object.fromEntries(Object.values(decks).find((d) => d.id === Math.floor(n / 1000))!.notes[n % 1000]!.map((value, order) => [String(order), { value, order }])) }));
      throw new Error(action);
    };
    before(async () => {
      me = await auth.createAccount({ username: "Me", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
      url = await serve(async (req, res) => {
        const { action, params } = JSON.parse(await body(req));
        try {
          res.end(JSON.stringify({ error: null, result: action === "multi" ? params.actions.map((a: { action: string; params: object }) => ({ error: null, result: answer(a.action, a.params) })) : answer(action, params) }));
        } catch (err) { res.end(JSON.stringify({ result: null, error: (err as Error).message })); }
      });
    });
    const row = async () => open((await query<Parameters<typeof open>[0]>("SELECT * FROM connections WHERE id = $1", [id]))[0]!);
    /** Asks once and stores the answer, the way the worker does. */
    const sync = async () => {
      const { entries = [], state = {} } = await SOURCES.anki!.poll(await row(), context);
      await transaction(async (db) => {
        for (const e of entries) await insertEntry(db, me, e.entry, e.onDuplicate);
        await db.query("UPDATE connections SET state = state || $2, last_ok_at = clock_timestamp(), last_polled_at = now() WHERE id = $1", [id, JSON.stringify(state)]);
      });
      await findNextUndecided();
    };
    const waiting = async () => (await deckQuestions(me)).map((q) => [q.deck, q.language, q.by, q.cards, q.reviews, q.seconds]);
    const chosen = async () => (await row()).config.decks;
    beforeEach(async () => {
      await query("DELETE FROM entries");
      await query("DELETE FROM connections");
      id = (await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, allow_private) VALUES ($1, 'anki', 'Anki', $2, true) RETURNING id", [me, JSON.stringify({ url, decks: { Mine: "ja" } })]))[0]!.id;
      decks = {
        Default: { id: 1, reviews: [], notes: [] },
        Mine: { id: 2, reviews: [[now - 5 * DAY, 4000]], notes: [["本", "book"]] },
        "Mine::More": { id: 3, reviews: [[now - 5 * DAY, 4000]], notes: [["本", "book"]] },
        Core: { id: 4, reviews: [[now - 90 * DAY, 6000], [now - 2 * DAY, 5000], [now - DAY, 0, 0]], notes: [["食べる", "to eat"], ["飲む", "to drink"]] },
        Unseen: { id: 5, reviews: [], notes: [["見る", "to see"]] },
        "Set back": { id: 6, reviews: [[now - DAY, 0, 0]], notes: [["見る", "to see"]] },
        "Custom Study Session": { id: 7, reviews: [[now - DAY, 3000]], notes: [["見る", "to see"]], session: true },
      };
      asked = [];
    });

    it("asks once about each deck with reviews that nobody chose a language for", async () => {
      await sync();
      assert.deepEqual(await waiting(), [["Core", "ja", "cards", 2, 2, 11]]);
      assert.equal(await reviewCount(me), 1);
      assert.deepEqual((await query("SELECT DISTINCT series FROM entries")).map((e) => e.series), ["Mine"], "it counts nothing until then");

      // Nothing was studied since, so only that is asked. What was added is counted.
      asked = [];
      await sync();
      assert.deepEqual(asked.filter((a) => /ReviewID|cardReviews Core|^findNotes|^notesInfo/.test(a) && !/Set back|Unseen|Default|Session/.test(a)), ["getLatestReviewID Core"]);
      decks.Core!.reviews.push([now, 2000]);
      await sync();
      assert.deepEqual(await waiting(), [["Core", "ja", "cards", 2, 3, 13]]);

      assert.equal(await resolve(me, { connection_id: id, deck: "Core", action: "count", language: "ja" }), 1);
      assert.deepEqual([await chosen(), await waiting(), await reviewCount(me)], [{ Mine: "ja", Core: "ja" }, [], 0]);
      await assert.rejects(resolve(me, { connection_id: id, deck: "Core", action: "count", language: "ja" }), /already answered/);
      assert.equal((await query<{ last_polled_at: Date | null }>("SELECT last_polled_at FROM connections WHERE id = $1", [id]))[0]!.last_polled_at, null, "so that its past is read right away");
      await sync();
      assert.deepEqual((await query("SELECT units::int FROM entries WHERE series = 'Core' ORDER BY occurred_at")).map((e) => e.units), [1, 1, 1]);
      assert.deepEqual(await waiting(), []);
    });

    it("asks with no other deck chosen too, about a new deck right away, and about an old one when it is studied", async () => {
      await query("UPDATE connections SET config = config - 'decks'");
      await sync();
      assert.deepEqual((await waiting()).map((q) => q[0]), ["Mine", "Core"]);
      decks.Unseen!.reviews.push([now, 1000]);
      await sync();
      decks.New = { id: 9, reviews: [], notes: [["물", "water"], ["개", "dog"]] };
      decks["Not filled yet"] = { id: 10, reviews: [], notes: [] };
      await sync();
      assert.deepEqual((await waiting()).map((q) => q[0]), ["Mine", "Core", "Unseen"], "New is in a language nobody learns");
      decks.New.notes = [["犬", "dog"], ["猫", "cat"]];
      await sync();
      assert.deepEqual((await waiting())[3], undefined, "as many cards as before, so they are not read again");
      decks.New.notes.push(["鳥", "bird"]);
      await sync();
      assert.deepEqual((await waiting())[3], ["New", "ja", "cards", 3, 0, 0]);
      await answerDeck(me, { connection_id: id, deck: "Mine", action: "count", language: "ja" });
      assert.deepEqual(await chosen(), { Mine: "ja" });
    });

    it("does not ask again about a deck that is not to count", async () => {
      await sync();
      await resolve(me, { connection_id: id, deck: "Core", action: "skip" });
      decks.Core!.reviews.push([now, 2000]);
      decks["Core::Songs"] = { id: 8, reviews: [[now, 2000]], notes: [["song"]] };
      await sync();
      assert.deepEqual([await chosen(), await waiting()], [{ Mine: "ja", Core: "none" }, []]);
      assert.equal((await query("SELECT 1 FROM entries WHERE series = 'Core'")).length, 0);
      assert.deepEqual((await listDecks({ id: me, is_admin: true }, id)).filter((d) => d.id.startsWith("Core")).map((d) => d.language), [null, null]);
    });

    it("takes the answer from the page of decks as well", async () => {
      await sync();
      await updateConnection({ id: me, is_admin: true }, id, { config: { decks: { Mine: "ja", Core: "none" } } });
      assert.deepEqual(await waiting(), []);
      await updateConnection({ id: me, is_admin: true }, id, { config: { decks: { Mine: "ja" } } });
      assert.equal((await waiting()).length, 1);
      await updateConnection({ id: me, is_admin: true }, id, { config: { decks: { Mine: "ja", Core: "ko" } } });
      assert.deepEqual(await waiting(), []);
    });

    it("follows a deck to its new name, and somebody to another language", async () => {
      await sync();
      await followRename(await row(), "Core", "Shelf::Core");
      assert.deepEqual((await waiting())[0]!.slice(0, 2), ["Shelf::Core", "ja"]);
      decks = { ...decks, "Shelf::Core": decks.Core! };
      delete decks.Core;
      await query("UPDATE user_languages SET language = 'ko' WHERE user_id = $1", [me]);
      await sync();
      assert.deepEqual(await waiting(), [], "the cards are in a language nobody learns now");
      await query("UPDATE user_languages SET language = 'ja' WHERE user_id = $1", [me]);
      await findUndecided(await row());
      assert.deepEqual(await waiting(), [["Shelf::Core", "ja", "cards", 2, 2, 11]]);
    });

    it("answers only for the person whose deck it is", async () => {
      await sync();
      const other = randomUUID();
      assert.equal(await answerDeck(other, { connection_id: id, deck: "Core", action: "count", language: "ko" }), false);
      assert.equal(await reviewCount(other), 0);
      await assert.rejects(answerDeck(me, { connection_id: id, deck: "Core", action: "count", language: "" }), /Choose a language/);
    });
  });
});
