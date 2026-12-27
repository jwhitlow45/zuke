import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { available, finish, standInFor } from "./helpers.mts";

const { pool, query, ready, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { encrypt } = await import("../lib/crypto");
const { open, updateConnection } = await import("../lib/connections");
const { createDeck, listDecks, removeDeck, renameDeck, wordDeckChoices } = await import("../lib/decks");
const { insertEntry } = await import("../lib/entries");
const { SOURCES } = await import("../lib/sources");
const { AUTOMATIC } = await import("../lib/sources/types");
const { studyDue, studyOver, studyTurn } = await import("../lib/study");
const { dropTimes, keepTime, keptTimes } = await import("../lib/studyTime");
const { deliverWords, listWords, saveWord } = await import("../lib/words");
type Connection = import("../lib/sources/types").Connection;

/** What Mochi and jpdb say about cards, decks, and reviews, and what Zuke makes of it. */
describe("flash card apps on the web", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const context = { targets: ["ja", "ko"], rules: [], timezone: "Asia/Tokyo", dayStartHour: 4 };
  const me = { id: "", is_admin: true, languages: [{ language: "ja" }, { language: "ko" }] };
  let answer: Parameters<typeof standInFor>[0] = () => ({ status: 404 }), restore = () => {};
  const calls: string[] = [];
  before(async () => {
    await ready();
    me.id = await auth.createAccount({ username: "Me", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }, { language: "ko", goal_minutes: 60 }], timezone: "Asia/Tokyo" });
    restore = await standInFor((host, path, req, sent) => { calls.push(`${req.method} ${path} ${sent}`.trim()); return answer(host, path, req, sent); });
  });
  beforeEach(async () => { await query("DELETE FROM entries"); await query("DELETE FROM saved_words"); await query("DELETE FROM connections"); calls.length = 0; });
  after(() => { restore(); return finish(() => pool().end()); });

  const row = async (id: string) => open((await query<Parameters<typeof open>[0]>("SELECT * FROM connections WHERE id = $1", [id]))[0]!);
  const connect = async (type: string, config: object) =>
    (await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, secret) VALUES ($1, $2, $2, $3, $4) RETURNING id", [me.id, type, JSON.stringify(config), encrypt("key")]))[0]!.id;
  /** Looks once and stores the answer, the way the worker does. */
  const look = async (id: string) => {
    const c: Connection = await row(id);
    const { entries = [], gone = [], state = {}, timed } = await SOURCES[c.type]!.poll(c, { ...context, timed: () => keptTimes(id) });
    await transaction(async (db) => {
      for (const e of entries) await insertEntry(db, me.id, e.entry, e.onDuplicate);
      if (timed) await dropTimes(db, id, timed);
      await db.query("DELETE FROM entries WHERE user_id = $1 AND external_id = ANY($2::text[])", [me.id, gone]);
      await db.query("UPDATE connections SET state = state || $2 WHERE id = $1", [id, JSON.stringify(state)]);
    });
  };
  const logged = async () => (await query<{ series: string; language: string; day: string; seconds: number; units: number; estimated: boolean }>(
    "SELECT series, language, to_char(occurred_at AT TIME ZONE 'UTC', 'MM-DD HH24:MI') AS day, seconds::int, units::int, estimated FROM entries ORDER BY occurred_at, series")).map((e) => [e.series, e.language, e.day, e.seconds, e.units, e.estimated]);

  describe("Mochi", () => {
    type Raw = { id: string; name: string; "parent-id"?: string | null; "trashed?"?: string; "archived?"?: boolean };
    type MochiCard = { id: string; "deck-id": string; content: string; reviews: object[] };
    let decks: Raw[] = [], cards: MochiCard[] = [], due: string[] = [];
    const review = (date: string, next: string, more: object = {}) => ({ date: { date }, due: { date: next }, "remembered?": true, ...more });
    beforeEach(() => {
      decks = [
        { id: "jp", name: "Japanese" }, { id: "verbs", name: "Verbs", "parent-id": "jp" }, { id: "irregular", name: "Irregular", "parent-id": "verbs" },
        { id: "kr", name: "Korean", "parent-id": "jp" }, { id: "odd", name: "A::B" }, { id: "jp2", name: "Japanese" },
        { id: "old", name: "Old", "trashed?": "2026-01-01" }, { id: "inOld", name: "In it", "parent-id": "old" }, { id: "shelf", name: "Shelf", "archived?": true }, { id: "onShelf", name: "On it", "parent-id": "shelf" },
      ];
      cards = [];
      due = [];
      answer = (host, path, req, sent) => {
        assert.equal(host, "app.mochi.cards");
        const url = new URL(path, "https://x"), [, , kind, id] = url.pathname.split("/"), last = url.searchParams.has("bookmark");
        if (kind === "due") return { json: { cards: cards.filter((c) => due.includes(c.id)) } };
        if (kind === "decks" && req.method === "GET") return { json: { docs: last ? [] : decks, bookmark: "x" } };
        if (kind === "decks") {
          const change = JSON.parse(sent) as Raw, known = decks.find((d) => d.id === id);
          if (known) Object.assign(known, change); else decks.push({ ...change, id: `made${decks.length}` });
          return { json: known ?? decks.at(-1) };
        }
        if (kind === "cards" && req.method === "GET") return { json: { docs: last ? [] : cards, bookmark: "x" } };
        if (kind === "cards") { const made = { reviews: [], ...JSON.parse(sent), id: `card${cards.length}` }; cards.push(made); return { json: made }; }
        return { status: 404 };
      };
    });
    const names = async (id: string) => (await listDecks(me, id)).map((d) => d.name);

    it("shows decks inside others, and none that are in the trash or the archive", async () => {
      const id = await connect("mochi", { decks: { jp: "ja", kr: "ko" } });
      const shown = await listDecks(me, id);
      assert.deepEqual(shown.map((d) => [d.id, d.name]).sort(), [["irregular", "Japanese::Verbs::Irregular"], ["jp", "Japanese"], ["jp2", "Japanese\u2060"], ["kr", "Japanese::Korean"], ["odd", "A:\u2060:B"], ["verbs", "Japanese::Verbs"]]);
      assert.deepEqual(Object.fromEntries(shown.map((d) => [d.id, [d.language, d.follows]])), {
        jp: ["ja", null], verbs: ["ja", "Japanese"], irregular: ["ja", "Japanese"], kr: ["ko", null], odd: [null, null], jp2: [null, null],
      });
    });

    it("makes, moves, and removes decks inside others", async () => {
      const id = await connect("mochi", { decks: { jp: "ja" } });
      await createDeck(me, id, { name: "Shows::Bear", language: "ko" });
      const made = Object.fromEntries((await listDecks(me, id)).map((d) => [d.name, d]));
      assert.deepEqual([made.Shows?.around, made["Shows::Bear"]?.around, made["Shows::Bear"]?.language], [[], [made.Shows!.id], "ko"]);
      await renameDeck(me, id, { deck: "verbs", name: "Shows::Words" });
      assert.deepEqual((await names(id)).filter((n) => /^Shows/.test(n)), ["Shows", "Shows::Bear", "Shows::Words", "Shows::Words::Irregular"]);
      await renameDeck(me, id, { deck: "verbs", name: "Words" });
      assert.equal(decks.find((d) => d.id === "verbs")!["parent-id"], null);
      calls.length = 0;
      await renameDeck(me, id, { deck: "verbs", name: "Verbs" });
      assert.deepEqual(calls.filter((c) => c.startsWith("POST")), ['POST /api/decks/verbs {"name":"Verbs"}'], "one that stays where it is says nothing about where");
      await assert.rejects(renameDeck(me, id, { deck: "verbs", name: "Verbs::Own" }), /inside itself/);
      await removeDeck(me, id, { deck: "jp" });
      assert.deepEqual((await names(id)).filter((n) => /^Japanese/.test(n)), ["Japanese"], "the other one of that name");
      assert.deepEqual((await row(id)).config.decks, { [made["Shows::Bear"]!.id]: "ko" });
    });

    it("logs past reviews on their days, each for the deck that was given a language", async () => {
      const day = (n: number, time: string) => `${new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10)}T${time}.000Z`, md = (n: number) => day(n, "00:00:00").slice(5, 10);
      cards = [
        // 03:00 in Tokyo still belongs to the day before.
        { id: "a", "deck-id": "jp", content: "食べる\n---\nto eat", reviews: [review(day(40, "03:00:00"), day(39, "03:00:00"), { duration: 12 }), review(day(3, "18:00:00"), day(-9, "18:00:00"), { duration: 500 })] },
        { id: "b", "deck-id": "irregular", content: "来る\n---\nto come", reviews: [review(day(40, "04:00:00"), day(38, "04:00:00"))] },
        { id: "c", "deck-id": "kr", content: "물\n---\nwater", reviews: [review(day(40, "04:00:00"), day(38, "04:00:00"), { duration: 5 })] },
        { id: "d", "deck-id": "odd", content: "x\n---\ny", reviews: [review(day(40, "04:00:00"), day(38, "04:00:00"), { duration: 5 })] },
      ];
      const id = await connect("mochi", { decks: { jp: "ja", kr: "ko" } });
      await look(id);
      assert.deepEqual(await logged(), [["Japanese", "ja", `${md(40)} 03:00`, 20, 2, true], ["Japanese::Korean", "ko", `${md(40)} 04:00`, 5, 1, false], ["Japanese", "ja", `${md(3)} 18:00`, 60, 1, false]]);

      // Nothing was answered, so the cards are not read again.
      due = ["b"];
      calls.length = 0;
      await look(id);
      assert.deepEqual(calls, ["GET /api/due/"]);
      // Answered, but the last reading was a moment ago.
      due = [];
      cards[1]!.reviews.push(review(day(0, "00:30:00"), day(-6, "00:30:00"), { duration: 7 }));
      await look(id);
      assert.equal(calls.length, 2);
      await query("UPDATE connections SET state = state || $2 WHERE id = $1", [id, JSON.stringify({ readAt: new Date(Date.now() - 31 * 60_000).toISOString() })]);
      await look(id);
      assert.deepEqual((await logged()).at(-1), ["Japanese", "ja", `${md(0)} 00:30`, 7, 1, false]);

      // Another language moves the past along, and a deck of its own takes its part out of the one around it.
      await updateConnection(me, id, { config: { decks: { jp: "ko", irregular: "ja", kr: "ko" } } });
      await look(id);
      assert.deepEqual((await logged()).map((e) => e.slice(0, 5)), [
        ["Japanese", "ko", `${md(40)} 03:00`, 12, 1], ["Japanese::Korean", "ko", `${md(40)} 04:00`, 5, 1], ["Japanese::Verbs::Irregular", "ja", `${md(40)} 04:00`, 8, 1],
        ["Japanese", "ko", `${md(3)} 18:00`, 60, 1], ["Japanese::Verbs::Irregular", "ja", `${md(0)} 00:30`, 7, 1],
      ]);
    });

    it("knows a word once Mochi waits three days with it", async () => {
      const at = "2026-12-01T10:00:00.000Z";
      cards = [
        { id: "known", "deck-id": "verbs", content: "# 食べる\n---\nto eat", reviews: [review("2026-11-01T10:00:00.000Z", "2026-11-02T10:00:00.000Z", { "remembered?": false }), review(at, "2026-12-04T10:00:00.000Z")] },
        { id: "new", "deck-id": "jp", content: "飲む", reviews: [] }, { id: "soon", "deck-id": "jp", content: "見る", reviews: [review(at, "2026-12-03T10:00:00.000Z")] },
        { id: "forgotten", "deck-id": "jp", content: "行く", reviews: [review("2026-11-01T10:00:00.000Z", "2026-11-20T10:00:00.000Z"), review(at, "2026-12-05T10:00:00.000Z", { "remembered?": false })] },
        { id: "korean", "deck-id": "kr", content: "물", reviews: [review(at, "2026-12-09T10:00:00.000Z")] },
      ];
      const c = await row(await connect("mochi", { decks: { jp: "ja", kr: "ko" } }));
      const { cards: known, added } = await SOURCES.mochi!.learned!(c, ["ja"], new Set());
      assert.deepEqual([known, added.map((a) => [a.card, a.kind, a.fields])], [["known"], [["known", "text verbs", ["食べる", "to eat"]]]]);
      assert.deepEqual((await SOURCES.mochi!.learned!(c, ["ja"], new Set(["known"]))).added, []);
    });

    it("says what is due, and where to study it", async () => {
      cards = ["verbs", "irregular", "kr"].map((deck, i) => ({ id: String(i), "deck-id": deck, content: "x", reviews: [] }));
      due = ["0", "1", "2"];
      const id = await connect("mochi", {}), { decks: said, open: where } = await studyDue(me.id, id);
      assert.equal(where, "https://app.mochi.cards/");
      assert.deepEqual(Object.fromEntries(said.map((d) => [d.id, d.review])), { jp: 3, verbs: 2, irregular: 1, kr: 1, odd: 0, jp2: 0 });
      await assert.rejects(studyTurn(me, id, { deck: "jp" }), /not connected/);
    });

    it("makes a deck for each language, and sends words there", async () => {
      const id = await connect("mochi", { wordDeck: AUTOMATIC });
      const usual = async () => (await wordDeckChoices(me.id, "ja")).apps[0]!;
      assert.equal((await usual()).usual, "Zuke::Japanese");
      await saveWord(me.id, { language: "ja", word: "食べる", sentence: "食べる。" });
      await saveWord(me.id, { language: "ko", word: "물", sentence: "물." });
      await deliverWords(await row(id));
      const made = Object.fromEntries((await listDecks(me, id)).map((d) => [d.name, d]));
      assert.deepEqual(["Zuke", "Zuke::Japanese", "Zuke::Korean"].map((n) => [made[n]!.language, made[n]!.saved, made[n]!.needed, made[n]!.words]), [[null, false, true, 2], ["ja", true, true, 1], ["ko", true, true, 1]]);
      const { usual: now, decks: offered } = await usual();
      assert.equal(now, made["Zuke::Japanese"]!.id);
      assert.deepEqual(offered.filter((d) => d.name.startsWith("Zuke")).map((d) => d.name), ["Zuke", "Zuke::Japanese"]);
      // The list of saved words in a deck has those of the decks inside it.
      assert.equal((await listWords(me.id, 10, { connection: id, deck: made.Zuke!.id })).length, 2);
      const before = decks.length;
      await saveWord(me.id, { language: "ja", word: "飲む", sentence: "飲む。" });
      await deliverWords(await row(id));
      assert.equal(decks.length, before);
      await assert.rejects(removeDeck(me, id, { deck: made.Zuke!.id }), /Saved words go to this deck/);
    });
  });

  describe("jpdb", () => {
    type Word = { spelling: string; reading: string; states: string[] | null; due: number | null };
    const at = (minutes: number) => Math.round((Date.now() + minutes * 60_000) / 1000);
    let words: Record<number, Word> = {}, lists: Record<number, [name: string, words: number[], builtIn?: boolean]> = {}, refuse = 0;
    const word = (spelling: string, state: string, due: number | null): Word => ({ spelling, reading: `${spelling}よみ`, states: [state], due });
    beforeEach(() => {
      refuse = 0;
      words = { 1: word("食べる", "due", at(-60)), 2: word("飲む", "failed", at(-5)), 3: word("見る", "known", at(9000)), 4: { ...word("行く", "new", null), states: null }, 5: word("来る", "suspended", at(-60)) };
      lists = { 7: ["Anime", [1, 3, 4]], 8: ["Books::Old", [1, 2, 5]], 9: ["Nothing", []] };
      answer = (host, path, _, sent) => {
        assert.equal(host, "jpdb.io");
        const asked = sent ? JSON.parse(sent) : {}, what = path.replace("/api/v1/", "");
        if (refuse && what === "review") return { status: refuse, json: {} };
        if (what === "list-user-decks") return { json: { decks: Object.entries(lists).map(([id, [name, all, builtIn]]) => [Number(id), name, all.length, builtIn ?? false]) } };
        if (what === "deck/list-vocabulary") return { json: { vocabulary: lists[asked.id]![1].map((vid) => [vid, vid * 10]) } };
        if (what === "deck/create-empty") { lists[20] = [asked.name, []]; return { json: { id: 20 } }; }
        if (what === "deck/add-vocabulary") { lists[asked.id]![1].push(asked.vocabulary[0][0]); return { json: {} }; }
        if (what === "parse") return { json: { vocabulary: [[4, 40, "行く", "いく"]] } };
        if (what === "lookup-vocabulary") {
          const value = (vid: number, field: string) => ({ vid, sid: vid * 10, spelling: words[vid]!.spelling, reading: words[vid]!.reading, meanings: ["to <do>", "to be"], card_state: words[vid]!.states, due_at: words[vid]!.due })[field];
          return { json: { vocabulary_info: asked.list.map(([vid]: [number]) => asked.fields.map((f: string) => value(vid, f))) } };
        }
        if (what === "review") Object.assign(words[asked.vid]!, ["nothing", "something"].includes(asked.grade) ? { states: ["failed"], due: at(10) } : { states: ["known"], due: at(3000) });
        return { json: {} };
      };
    });
    const go = (id: string, input: object = {}) => studyTurn(me, id, { deck: "all", ...input });
    const answering = (turn: Awaited<ReturnType<typeof go>>, rating: number) => ({ answer: { card: turn.cards[0]!.id, stamp: turn.cards[0]!.stamp, rating } });
    const reviews = () => calls.filter((c) => c.includes("/review ")).map((c) => JSON.parse(c.slice(c.indexOf("{"))));

    it("lists what is due in each deck, and in all of them together", async () => {
      words[6] = word("読む", "due", at(-1));
      lists[7]![1].push(6);
      const id = await connect("jpdb", {}), { decks, open: where } = await studyDue(me.id, id);
      assert.equal(where, null);
      // One word is in two decks.
      assert.deepEqual(decks.map((d) => [d.id, d.name, d.learning, d.review]), [["all", "All decks", 1, 2], ["7", "All decks::Anime", 0, 2], ["8", "All decks::Books:\u2060:Old", 1, 1]]);
      lists = { 8: lists[8]! };
      const alone = await connect("jpdb", {});
      assert.deepEqual((await studyDue(me.id, alone)).decks.map((d) => d.id), ["8"]);
    });

    it("asks the longest due first, and passes answers on", async () => {
      const id = await connect("jpdb", {});
      let turn = await go(id);
      const [card] = turn.cards;
      assert.deepEqual([turn.name, turn.due, turn.undo, turn.cards.map((c) => c.id)], ["All decks", { new: 0, learning: 1, review: 1 }, false, ["1/10", "2/20"]]);
      assert.deepEqual([card!.answers.map((a) => a.label), card!.usual, card!.kind, card!.language], [["Nothing", "Something", "Hard", "Okay", "Easy"], 4, "review", "ja"]);
      assert.match(card!.front, />食べる</);
      assert.doesNotMatch(card!.front, /よみ|to be/);
      assert.match(card!.back, /食べるよみ.*<li>to &lt;do&gt;<\/li><li>to be<\/li>/);

      const same = answering(turn, 4), both = await Promise.all([go(id, same), go(id, same)]);
      assert.deepEqual(both.map((t) => t.counted).sort(), [false, true]);
      assert.deepEqual(reviews(), [{ vid: 1, sid: 10, grade: "okay" }]);
      turn = await go(id);
      assert.deepEqual([turn.cards.map((c) => c.id), turn.cards[0]!.kind], [["2/20"], "learning"]);
      // Forgotten once more, so it comes back later today.
      turn = await go(id, answering(turn, 2));
      assert.deepEqual([reviews().at(-1).grade, turn.cards, turn.later?.cards], ["something", [], 1]);
      assert.ok(turn.later!.seconds > 500 && turn.later!.seconds <= 601);
    });

    it("keeps a word whose answer was not taken", async () => {
      const id = await connect("jpdb", {}), turn = await go(id);
      refuse = 500;
      await assert.rejects(go(id, answering(turn, 4)), /500/);
      refuse = 0;
      const again = await go(id);
      assert.equal(again.cards[0]!.id, "1/10");
      assert.equal((await go(id, answering(again, 5))).counted, true);
    });

    it("counts words answered since the last look, also those answered in Zuke", async () => {
      const id = await connect("jpdb", { secondsPerAnswer: 10 });
      await look(id);
      assert.deepEqual(await logged(), []);
      calls.length = 0;
      await look(id);
      assert.deepEqual(calls, ["POST /api/v1/ping {}"], "at most one reading of all decks an hour");

      const turn = await go(id);
      await go(id, answering(turn, 4));
      // On jpdb itself, together with one learned for the first time.
      Object.assign(words[2]!, { states: ["known"], due: at(4000) });
      Object.assign(words[4]!, { states: ["learning"], due: at(10) });
      await studyOver(me.id, id);
      await query("UPDATE connections SET state = state || $2 WHERE id = $1", [id, JSON.stringify({ readAt: new Date(Date.now() - 20 * 60_000).toISOString() })]);
      await look(id);
      assert.deepEqual((await logged()).map(([series, language, , ...rest]) => [series, language, ...rest]), [["jpdb", "ja", 30, 3, true]]);
      await studyOver(me.id, id);
      await look(id);
      assert.deepEqual((await logged()).map((e) => e[4]), [3], "and each only once");
    });

    it("logs words answered in Zuke with the time they took", async () => {
      const id = await connect("jpdb", { secondsPerAnswer: 10 });
      const readAgo = (minutes: number) => query("UPDATE connections SET state = state || $2 WHERE id = $1", [id, JSON.stringify({ readAt: new Date(Date.now() - minutes * 60_000).toISOString() })]);
      const summed = async () => (await logged()).map((e) => e.slice(3));
      const timing = (turn: Awaited<ReturnType<typeof go>>, rating: number, milliseconds: number) => ({ answer: { ...answering(turn, rating).answer, milliseconds } });
      await look(id);
      let turn = await go(id);
      turn = await go(id, timing(turn, 4, 3200));
      assert.equal(turn.taken, 3200);
      // Somebody walked away from this one, and did not know it.
      turn = await go(id, timing(turn, 2, 300_000));
      assert.equal(turn.taken, 60_000);
      await studyOver(me.id, id);
      await readAgo(20);
      await look(id);
      assert.deepEqual(await summed(), [[63, 2, false]]);
      assert.deepEqual(await keptTimes(id), []);

      // It came back once more, and another was answered on jpdb itself.
      Object.assign(words[2]!, { due: at(-1) });
      await studyOver(me.id, id);
      await readAgo(20);
      await look(id);
      await keepTime(id, { item: "2/20", answers: 1, at: Date.now(), ms: 4000 });
      Object.assign(words[2]!, { states: ["known"], due: at(3000) });
      Object.assign(words[4]!, { states: ["learning"], due: at(10) });
      await studyOver(me.id, id);
      await readAgo(20);
      await look(id);
      const [[seconds, , estimated]] = await summed() as [[number, number, boolean]];
      assert.deepEqual([seconds, estimated], [63 + 4 + 10, true]);
    });

    it("knows the words jpdb calls known", async () => {
      words[1] = word("食べる", "never-forget", null);
      const c = await row(await connect("jpdb", {})), read = (languages: string[], had: string[] = []) => SOURCES.jpdb!.learned!(c, languages, new Set(had));
      const { cards, added } = await read(["ja"]);
      assert.deepEqual([cards.sort(), added.map((a) => a.fields).sort()], [["1/10", "3/30"], [["見る", "見るよみ"], ["食べる", "食べるよみ"]].sort()]);
      // Due again does not mean forgotten.
      words[3] = word("見る", "due", at(-1));
      assert.deepEqual([(await read(["ja"], ["3/30"])).cards.sort(), (await read(["ja"])).cards, (await read(["ko"])).cards], [["1/10", "3/30"], ["1/10"], []]);
    });

    it("makes one deck of its own", async () => {
      const id = await connect("jpdb", { wordDeck: AUTOMATIC });
      await saveWord(me.id, { language: "ja", word: "行く", sentence: "行く。" });
      await deliverWords(await row(id));
      assert.deepEqual(lists[20], ["Zuke", [4]]);
      const zuke = (await listDecks(me, id)).find((d) => d.name === "Zuke")!;
      assert.deepEqual([zuke.saved, zuke.needed, zuke.words], [true, true, 1]);
      await assert.rejects(removeDeck(me, id, { deck: "20" }), /Saved words go to this deck/);
    });
  });
});
