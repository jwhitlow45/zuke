import assert from "node:assert/strict";
import type http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { available, body, finish, serve, standInFor } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { createConnection, updateConnection } = await import("../lib/connections");
const { setDeckPlay } = await import("../lib/deckAudio");
const { listDecks } = await import("../lib/decks");
const { keptTimes } = await import("../lib/studyTime");
const { studyBegin, studyDecks, studyDue, studyFile, studyMore, studyOver, studyTurn } = await import("../lib/study");

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const request = (headers: Record<string, string> = {}) => new Request("http://zuke.test/", { headers });

describe("answering flashcards", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const me = { id: "", is_admin: true, languages: [{ language: "ko" }] }, other = { id: "", is_admin: false, languages: [{ language: "ja" }] };
  before(async () => {
    await ready();
    const person = async (username: string, invite?: string) => auth.createAccount({ username, password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC", invite });
    me.id = await person("Me");
    other.id = await person("Other", await auth.createInvite(me.id, null));
  });
  beforeEach(() => query("DELETE FROM connections"));
  after(() => finish(() => pool().end()));

  describe("in Anki", () => {
    const asked: Record<string, unknown>[] = [];
    let says: object | ((res: http.ServerResponse) => void) = {};
    let url = "", id = "";
    const card = { id: "7", stamp: "3/100", kind: "review", deck: "Core::Nouns", number: 1, front: "山", back: "mountain", css: "", waits: ["<\u206810\u2069m", "2d", "4d", "5d"], autoplay: true, replays: true };
    const study = { name: "Core", cards: [card, { ...card, id: "8", deck: "French" }], counts: { new: 1, learning: 0, review: 2 }, later: null, undo: true, counted: true };
    before(async () => {
      url = await serve(
        async (req, res) => { const { action } = JSON.parse(await body(req)); res.end(JSON.stringify({ result: action === "deckNamesAndIds" ? { Core: 2, "Core::Nouns": 3 } : action === "getDeckStats" ? {} : action === "retrieveMediaFile" ? false : [], error: null })); },
        async (req, res) => {
          const sent = JSON.parse(await body(req));
          asked.push(sent);
          if (typeof says === "function" && sent.action) return says(res);
          res.end(JSON.stringify({ zuke: 1, ...(sent.action ? says : {}) }));
        },
      );
    });
    beforeEach(async () => {
      id = await createConnection(me, { type: "anki", config: { url, decks: { Core: "ja" } }, secret: "a key" });
      asked.length = 0;
    });

    it("lists what is due, and says so while it syncs", async () => {
      says = { syncing: true, decks: [{ id: "2", name: "Core", new: 1, learning: 0, review: 2 }] };
      assert.deepEqual(await studyDecks(me.id), { apps: [{ id, type: "anki", name: "Anki" }], groups: null });
      assert.deepEqual(await studyDue(me.id, id), { decks: [{ id: "2", name: "Core", new: 1, learning: 0, review: 2 }], syncing: true, open: null, trouble: null, setup: false, all: 3 });
      assert.deepEqual(asked, [{}, { action: "decks", key: "a key" }]);
    });

    it("passes one step on, and names the language each card is in", async () => {
      says = { study };
      const turn = await studyTurn(me, id, { deck: "2", answer: { card: "7", stamp: "3/100", rating: 3, milliseconds: 4200.4, extra: "x" } });
      assert.deepEqual(asked[1], { action: "study", deck: "2", answer: { card: "7", stamp: "3/100", rating: 3, milliseconds: 4200 }, key: "a key" });
      // The deck around it counts as Japanese. The other has no language, so it is the first one learned.
      assert.deepEqual(turn.cards.map((c) => c.language), ["ja", "ko"]);
      assert.deepEqual(turn.cards[0]!.answers, [{ label: "Again", grade: "forgot", wait: "<10m" }, { label: "Hard", grade: "hard", wait: "2d" }, { label: "Good", grade: "good", wait: "4d" }, { label: "Easy", grade: "easy", wait: "5d" }]);
      assert.deepEqual([turn.name, turn.due.review, turn.counted, turn.undo], ["Core", 2, true, true]);

      await studyTurn(me, id, { deck: "2", undo: true });
      assert.deepEqual(asked[3], { action: "study", deck: "2", undo: true, key: "a key" });
    });

    it("says how much of the time Anki kept, and leaves the log to Anki", async () => {
      const answer = { card: "7", stamp: "3/100", rating: 3, milliseconds: 95_000 }, taken = async () => (await studyTurn(me, id, { deck: "2", answer })).taken;
      says = { study: { ...study, taken: 30_000 } };
      assert.equal(await taken(), 30_000);
      // An add-on from before it said so.
      says = { study };
      assert.equal(await taken(), 60_000);
      says = { study: { ...study, counted: false } };
      assert.equal(await taken(), 0);
      assert.deepEqual(await keptTimes(id), []);
    });

    it("says when the audio of a card plays, by its deck or the nearest one around it", async () => {
      says = { study };
      const plays = async () => (await studyTurn(me, id, { deck: "2" })).cards.map((c) => c.play);
      const shown = async () => Object.fromEntries((await listDecks(me, id)).map((d) => [d.name, d.play]));
      assert.deepEqual(await plays(), ["usual", "usual"]);
      // An Anki without the add-on shows no cards in Zuke, so there is nothing to choose.
      assert.deepEqual(await shown(), { Core: null, "Core::Nouns": null });
      await query("UPDATE connections SET state = state || '{\"ankiweb\": {\"account\": null}}' WHERE id = $1", [id]);
      await setDeckPlay(me, id, { deck: "Core", when: "before" });
      assert.deepEqual(await plays(), ["before", "usual"]);
      assert.deepEqual(await shown(), { Core: { own: "before", around: null }, "Core::Nouns": { own: null, around: { deck: "Core", when: "before" } } });
      await setDeckPlay(me, id, { deck: "Core::Nouns", when: "usual" });
      assert.deepEqual(await plays(), ["usual", "usual"]);
      await setDeckPlay(me, id, { deck: "Core::Nouns", when: null });
      // Changing something else about the app keeps it.
      await updateConnection(me, id, { config: { decks: { Core: "ko" } } });
      assert.deepEqual(await plays(), ["before", "usual"]);

      // Whoever studies the deck hears it all the same way after that, and nothing is kept that says nothing new.
      const kept = async () => (await query<{ play: object }>("SELECT config->'play' AS play FROM connections WHERE id = $1", [id]))[0]!.play;
      await setDeckPlay(me, id, { deck: "Core::Nouns", when: "usual" });
      await setDeckPlay(me, id, { deck: "Core", when: "after", inside: true });
      assert.deepEqual(await kept(), { Core: "after" });
      await setDeckPlay(me, id, { deck: "Core::Nouns", when: "after", inside: true });
      assert.deepEqual(await kept(), { Core: "after" });
      await setDeckPlay(me, id, { deck: "Core", when: "usual", inside: true });
      assert.deepEqual(await kept(), {});

      await assert.rejects(setDeckPlay(me, id, { deck: "Core", when: "never" }), /Choose when/);
      await assert.rejects(setDeckPlay(me, id, { deck: "Gone", when: "after" }), /no longer there/);
      await assert.rejects(setDeckPlay(other, id, { deck: "Core", when: "after" }), /does not exist/);
    });

    it("takes only an answer that could be one", async () => {
      says = { study };
      for (const answer of [{ card: "7", stamp: "1", rating: 6 }, { card: "7", stamp: "1", rating: 0 }, { card: "7", stamp: "1", rating: "3" }, { card: { id: 7 }, stamp: "1", rating: 3 }, { card: "7", rating: 3 }]) {
        await assert.rejects(studyTurn(me, id, { deck: "2", answer }), /not an answer/);
      }
      await assert.rejects(studyTurn(me, id, {}), /Choose a deck/);
      assert.equal(asked.length, 0);
      for (const [milliseconds, sent] of [[-5, 0], ["x", 0], [9e12, 3600_000]] as const) {
        await studyTurn(me, id, { deck: "2", answer: { card: "7", stamp: "1", rating: 1, milliseconds } });
        assert.equal((asked.at(-1)!.answer as { milliseconds: number }).milliseconds, sent);
      }
    });

    it("is only for whoever the cards belong to", async () => {
      says = { study, decks: [] };
      await assert.rejects(studyTurn(other, id, { deck: "2" }), /not connected/);
      await assert.rejects(studyFile(other.id, id, "a.png", request()), /not connected/);
      await assert.rejects(studyDue(other.id, id), /not connected/);
      assert.deepEqual(await studyDecks(other.id), { apps: [], groups: null });
      await query("UPDATE connections SET enabled = false");
      await assert.rejects(studyTurn(me, id, { deck: "2" }), /not connected/);
      await assert.rejects(studyTurn(me, "no id", { deck: "2" }), /not connected/);
      assert.equal(asked.length, 0);
    });

    it("says what is missing, and what can be set up", async () => {
      says = {};
      const old = await studyDue(me.id, id);
      assert.match(old.trouble!, /too old/);
      assert.equal(old.setup, true);
      says = { error: { kind: "other", text: "That deck is no longer in Anki." } };
      await assert.rejects(studyTurn(me, id, { deck: "2" }), /That deck is no longer in Anki\./);
      says = (res) => res.destroy();
      await assert.rejects(studyTurn(me, id, { deck: "2" }), /busy/);

      await query("UPDATE connections SET config = config || $1", [JSON.stringify({ url: "http://127.0.0.1:1" })]);
      const none = await studyDue(me.id, id);
      assert.match(none.trouble!, /no Zuke add\u2011on/);
      assert.equal(none.setup, true);
    });

    it("gives out pictures, sounds, and fonts, and nothing else", async () => {
      says = (res) => res.writeHead(200, { ETag: '"1"' }).end("0123456789");
      const file = (name: string, headers = {}) => studyFile(me.id, id, name, request(headers));
      const whole = (await file("a sound.MP3"))!;
      assert.deepEqual([whole.status, whole.headers.get("content-type"), whole.headers.get("etag"), await whole.text()], [200, "audio/mpeg", '"1"', "0123456789"]);
      assert.equal(asked.at(-1)!.name, "a sound.MP3");
      const part = (await file("a.mp3", { range: "bytes=2-4" }))!;
      assert.deepEqual([part.status, part.headers.get("content-range"), await part.text()], [206, "bytes 2-4/10", "234"]);
      const before = asked.length;
      for (const name of ["page.html", "code.js", "collection.anki2", "none", "a.png.exe", ""]) assert.equal(await file(name), null, name);
      assert.equal(asked.length, before);

      says = (res) => res.writeHead(304).end();
      assert.equal((await file("a.png", { "if-none-match": '"1"' }))!.status, 304);
      assert.equal(asked.at(-1)!.had, '"1"');
      says = (res) => res.writeHead(404).end("{}");
      assert.equal(await file("gone.png"), null);
    });

    it("offers more than is due, without what would bring nothing", async () => {
      says = { more: { session: false, cards: { new: 12, review: 0, all: 240, allNew: 12, allDue: 0, allReview: 228 }, days: { forgotten: { 1: 0, 3: 4, 7: 4, 30: 9 }, ahead: { 1: 0, 3: 0, 7: 0, 30: 0 }, preview: {} }, tags: ["n5"] } };
      assert.deepEqual(await studyMore(me.id, id, "2"), {
        app: "Anki", session: false, tags: ["n5"], ways: [
          { id: "new", effect: "plans", portions: [5, 10, 12].map((n) => ({ amount: n, cards: n })) },
          { id: "forgotten", effect: "keeps", portions: [{ amount: 3, cards: 4 }, { amount: 7, cards: 4 }, { amount: 30, cards: 9 }] },
          { id: "all", effect: "keeps", portions: [20, 50, 100, 240].map((n) => ({ amount: n, cards: n })) },
          { id: "allNew", effect: "plans", portions: [{ amount: 12, cards: 12 }] },
          { id: "allReview", effect: "plans", portions: [20, 50, 100, 228].map((n) => ({ amount: n, cards: n })) },
        ],
      });
      assert.deepEqual(asked[1], { action: "more", deck: "2", key: "a key" });
      says = { more: { session: true } };
      assert.deepEqual(await studyMore(me.id, id, "2"), { app: "Anki", session: true, ways: [], tags: [] });
    });

    it("gets cards ready, and says which deck they are in", async () => {
      says = { deck: "9" };
      assert.deepEqual(await studyBegin(me.id, id, { deck: "2", way: "all", amount: 50.2, tag: "n5", without: { x: 1 }, more: "x" }), { deck: "9" });
      assert.deepEqual(asked[1], { action: "begin", deck: "2", way: "all", amount: 50, tag: "n5", without: "", key: "a key" });
      await studyBegin(me.id, id, { deck: "9", way: "empty", amount: 1e9 });
      assert.equal(asked.at(-1)!.amount, 9999);
      const before = asked.length;
      for (const way of ["constructor", "", undefined, 3]) await assert.rejects(studyBegin(me.id, id, { deck: "2", way }), /Choose what to study/);
      await assert.rejects(studyBegin(me.id, id, { way: "all" }), /Choose a deck/);
      await assert.rejects(studyBegin(other.id, id, { deck: "2", way: "all" }), /not connected/);
      await assert.rejects(studyMore(other.id, id, "2"), /not connected/);
      assert.equal(asked.length, before);
      // An add-on from before that says only how it is.
      says = {};
      await assert.rejects(studyMore(me.id, id, "2"), /too old for custom\u00a0study/);
      await assert.rejects(studyBegin(me.id, id, { deck: "2", way: "all" }), /too old for custom\u00a0study/);
      says = { study: { ...study, session: true } };
      assert.equal((await studyTurn(me, id, { deck: "9" })).more, "session");
      says = { study };
      assert.equal((await studyTurn(me, id, { deck: "2" })).more, "ways");
    });

    it("has the answers read into the log soon after", async () => {
      await query("UPDATE connections SET last_polled_at = now()");
      const polled = async () => (await query<{ last_polled_at: Date | null }>("SELECT last_polled_at FROM connections"))[0]!.last_polled_at;
      await studyOver(other.id, id);
      assert.notEqual(await polled(), null);
      await studyOver(me.id, id);
      assert.equal(await polled(), null);
    });
  });

  describe("in WaniKani", () => {
    type Seen = { host: string; path: string; body: string; auth?: string };
    const seen: Seen[] = [];
    let level = 60, refuse = 0, burned = 2, id = "", restore = () => {};
    const word = (n: number) => ({ id: n, data: { characters: `語${n}`, meanings: [{ meaning: "Other", primary: false, accepted_answer: true }, { meaning: `Word <${n}>`, primary: true, accepted_answer: true }, { meaning: "Wrong", primary: false, accepted_answer: false }], readings: [{ reading: "ご", primary: true, accepted_answer: true }], meaning_mnemonic: "A <radical>drop</radical> <img src=x>", reading_mnemonic: "go", pronunciation_audios: [{ url: "https://files.wanikani.com/a.mp3", content_type: "audio/mpeg" }] } });
    const radical = { id: 1, data: { characters: null, character_images: [{ url: "https://files.wanikani.com/r.svg", content_type: "image/svg+xml" }], meanings: [{ meaning: "Gun", primary: true, accepted_answer: true }], meaning_mnemonic: "" } };
    const posts = () => seen.filter((s) => s.path === "/v2/reviews").map((s) => JSON.parse(s.body).review);
    before(async () => {
      restore = await standInFor((host, path, req, sent) => {
        seen.push({ host, path: decodeURIComponent(path), body: sent, auth: req.headers.authorization });
        if (host !== "api.wanikani.com") return { text: "file" };
        if (path.startsWith("/v2/user")) return { json: { data: { username: "me", subscription: { max_level_granted: level } } } };
        if (path.startsWith("/v2/reviews") && req.method === "POST") return refuse ? { status: refuse, json: { error: "no" } } : { status: 201, json: {} };
        if (/^\/v2\/assignments\/\d+\/start$/.test(path) && req.method === "PUT") return refuse ? { status: refuse, json: { error: "no" } } : { json: {} };
        if (path.includes("immediately_available_for_lessons")) return { json: { pages: { next_url: null }, data: [[3, "vocabulary", "2026-01-01T10:00:05.1Z"], [2, "vocabulary", "2026-01-01T10:00:05.2Z"], [1, "radical", "2026-01-01T10:00:06Z"], [4, "kanji", ago(-90)]].map(([n, type, unlocked_at]) => ({ id: 200 + Number(n), data: { subject_id: n, subject_type: type, available_at: null, unlocked_at, hidden: false } })) } };
        if (path.includes("burned=true")) return { json: { total_count: burned, pages: { next_url: null }, data: [2, 3].map((n) => ({ id: 400 + n, data: { subject_id: n, subject_type: "vocabulary", available_at: null, hidden: false } })) } };
        if (path.includes("started=true")) return { json: { pages: { next_url: null }, data: [[2, 60], [3, 5 * 1440], [1, 90 * 1440]].map(([n, minutes]) => ({ id: 300 + n!, data: { subject_id: n, subject_type: "vocabulary", started_at: ago(minutes!), available_at: null, hidden: false } })) } };
        if (path.startsWith("/v2/review_statistics")) return { json: { pages: { next_url: null }, data: [[1, 2, 1, 0, 9], [2, 3, 5, 0, 9], [3, 0, 9, 1, 1]].map(([n, meaning_incorrect, meaning_current_streak, reading_incorrect, reading_current_streak]) => ({ id: 500 + n!, data_updated_at: ago(60), data: { subject_id: n, subject_type: "vocabulary", meaning_incorrect, meaning_current_streak, reading_incorrect, reading_current_streak } })) } };
        if (path.startsWith("/v2/assignments")) return { json: { pages: { next_url: null }, data: [1, 2, 3].map((n) => ({ id: 100 + n, data: { subject_id: n, subject_type: n === 1 ? "radical" : "vocabulary", available_at: ago(60), hidden: false } })).concat([{ id: 199, data: { subject_id: 9, subject_type: "kanji", available_at: ago(-60), hidden: false } }]) } };
        if (path.startsWith("/v2/subjects")) return { json: { pages: { next_url: null }, data: [radical, word(2), word(3)] } };
        return { json: { pages: { next_url: null }, data: [] } };
      });
    });
    after(() => restore());
    beforeEach(async () => {
      level = 60;
      refuse = 0;
      id = await createConnection(me, { type: "wanikani", secret: "a token" });
      seen.length = 0;
    });
    const go = (input: object = {}) => studyTurn(me, id, { deck: "reviews", ...input });
    /** Answers whatever is on top until the wanted card is. */
    const until = async (kind: "radical" | "word") => {
      for (let turn = await go(); turn.cards.length; turn = await go({ answer: { card: turn.cards[0]!.id, stamp: turn.cards[0]!.stamp, rating: 2 } })) if ((turn.cards[0]!.id === "101") === (kind === "radical")) return turn;
      throw new Error("not found");
    };
    const answering = (turn: Awaited<ReturnType<typeof go>>, rating: number) => ({ answer: { card: turn.cards[0]!.id, stamp: turn.cards[0]!.stamp, rating } });

    it("asks once for the list and once for what is on the cards", async () => {
      const { decks } = await studyDue(me.id, id);
      assert.deepEqual(decks, [{ id: "reviews", name: "Reviews", new: 0, learning: 0, review: 3 }, { id: "lessons", name: "Lessons", new: 3, learning: 0, review: 0 }]);
      let turn = await go();
      while (turn.cards.length) turn = await go(answering(turn, turn.cards[0]!.answers.length));
      const gets = seen.filter((s) => s.path !== "/v2/reviews").map((s) => s.path.split("?")[0]);
      // The list is asked for a second time when it is empty, since more can have become due.
      assert.deepEqual(gets.filter((p) => p === "/v2/subjects").length <= 1, true);
      assert.ok(gets.filter((p) => p === "/v2/assignments").length <= 3, gets.join(" "));
      assert.equal(posts().length, 3);
      assert.ok(seen.every((s) => s.auth === "Bearer a token"));
      assert.doesNotMatch(seen.find((s) => s.path.startsWith("/v2/assignments"))!.path, /levels/);
    });

    it("counts what was wrong the way WaniKani does", async () => {
      const expected = [[1, 1], [0, 1], [1, 0], [0, 0]];
      for (const [i, [meaning, reading]] of expected.entries()) {
        const turn = await until("word");
        assert.equal(turn.cards[0]!.asks, "Which were right?");
        seen.length = 0;
        const next = await go(answering(turn, i + 1));
        assert.equal(next.counted, true);
        assert.deepEqual(posts(), [{ assignment_id: Number(turn.cards[0]!.id), incorrect_meaning_answers: meaning, incorrect_reading_answers: reading }]);
        await query("DELETE FROM connections");
        id = await createConnection(me, { type: "wanikani", secret: "a token" });
      }
      const turn = await until("radical");
      assert.deepEqual([turn.cards[0]!.answers.map((a) => a.label), turn.cards[0]!.asks], [["Wrong", "Right"], undefined]);
      seen.length = 0;
      await go(answering(turn, 1));
      assert.deepEqual(posts(), [{ assignment_id: 101, incorrect_meaning_answers: 1, incorrect_reading_answers: 0 }]);
    });

    it("keeps the time of each answer, which WaniKani has no place for", async () => {
      const kept = async () => (await keptTimes(id)).map((t) => [t.item, t.answers, t.ms]);
      const timing = (turn: Awaited<ReturnType<typeof go>>, rating: number, milliseconds: number) => ({ answer: { ...answering(turn, rating).answer, milliseconds } });
      const turn = await until("word"), item = String(Number(turn.cards[0]!.id) - 100);
      await query("UPDATE connections SET state = '{}' WHERE id = $1", [id]);
      // Meaning wrong once and right after, reading right.
      const next = await go(timing(turn, 2, 5000)), again = await go(timing(turn, 2, 5000));
      assert.deepEqual([next.taken, again.counted, again.taken], [5000, false, 0]);
      const wrong = turn.cards[0]!.answers.length;
      assert.equal(wrong, 4);
      assert.deepEqual(await kept(), [[item, 3, 5000]]);
      const lesson = await go({ deck: "lessons" });
      await go({ deck: "lessons", ...timing(lesson, 1, 8000) });
      assert.deepEqual((await kept())[1]!.slice(1), [0, 8000]);
    });

    it("counts one answer once, however often it arrives", async () => {
      const turn = await go(), same = answering(turn, 1);
      const both = await Promise.all([go(same), go(same)]);
      assert.deepEqual(both.map((t) => t.counted).sort(), [false, true]);
      assert.equal((await go(same)).counted, false);
      assert.equal(posts().length, 1);
    });

    it("keeps a card whose answer was not taken, and says why", async () => {
      const turn = await go();
      for (const [status, says] of [[403, /does not allow that\. It takes one that may create\u00a0reviews/], [429, /60 requests/], [500, /said 500/]] as const) {
        refuse = status;
        await assert.rejects(go(answering(turn, 1)), says);
        refuse = 0;
        assert.equal((await go()).cards[0]!.id, turn.cards[0]!.id);
      }
      // Answered elsewhere in the meantime.
      refuse = 422;
      const next = await go(answering(turn, 1));
      assert.deepEqual([next.counted, next.due.review], [false, 2]);
    });

    it("teaches the parts first, and starts a card only once it is learned", async () => {
      const lesson = (input: object = {}) => studyTurn(me, id, { deck: "lessons", ...input });
      const starts = () => seen.filter((s) => s.path.endsWith("/start")).map((s) => [s.path, Object.keys(JSON.parse(s.body).assignment)]);
      let turn = await lesson();
      assert.deepEqual([turn.name, turn.due, turn.cards.map((c) => c.id)], ["Lessons", { new: 3, learning: 0, review: 0 }, ["201", "202"]]);
      assert.deepEqual([turn.cards[0]!.kind, turn.cards[0]!.answers.map((a) => a.label), turn.cards[1]!.asks], ["new", ["Not yet", "Learned"], undefined]);
      assert.match(turn.cards[0]!.back, /<details open>/);

      // Comes back after the others, and WaniKani hears nothing.
      const first = turn;
      turn = await lesson(answering(first, 1));
      assert.deepEqual([turn.counted, turn.due.new, turn.cards[0]!.id, starts()], [false, 3, "202", []]);
      refuse = 403;
      await assert.rejects(lesson(answering(turn, 2)), /start\u00a0assignments/);
      refuse = 0;
      turn = await lesson(answering(turn, 2));
      assert.deepEqual([turn.counted, turn.due.new, turn.cards[0]!.id], [true, 2, "203"]);
      assert.deepEqual(starts().at(-1), ["/v2/assignments/202/start", ["started_at"]]);
      turn = await lesson(answering(turn, 2));
      assert.equal(turn.cards[0]!.id, "201");
    });

    it("offers what WaniKani calls extra study, and keeps those answers to itself", async () => {
      const { app, ways } = await studyMore(me.id, id, "reviews");
      assert.equal(app, "WaniKani");
      const all = (cards: number, days = [1, 3, 7, 30]) => days.map((amount) => ({ amount, cards }));
      // Learned an hour, five days, and three months ago. Missed lately: only where the row of right answers is short.
      assert.deepEqual(ways, [
        { id: "lessons", effect: "none", portions: [...all(1, [1, 3]), ...all(2, [7, 30])] },
        { id: "mistakes", effect: "none", portions: all(2) },
        { id: "burned", effect: "none", portions: [{ amount: 2, cards: 2 }] },
      ]);
      const gets = seen.length;
      await studyMore(me.id, id, "lessons");
      assert.equal(seen.length, gets);

      const { deck } = await studyBegin(me.id, id, { deck: "reviews", way: "mistakes", amount: 7 });
      let turn = await go({ deck });
      assert.deepEqual([turn.name, turn.due.review, turn.more, turn.practice, turn.cards.map((c) => c.id).sort()], ["Recent mistakes", 2, null, true, ["501", "503"]]);
      const [first, second] = turn.cards;
      // Not known, so it comes again after the others.
      turn = await go({ deck, ...answering(turn, 1) });
      assert.deepEqual([turn.counted, turn.due.review, turn.cards.map((c) => c.id)], [false, 2, [second!.id, first!.id]]);
      while (turn.cards.length) turn = await go({ deck, ...answering(turn, turn.cards[0]!.answers.length) });
      assert.deepEqual([turn.counted, turn.due.review], [true, 0]);
      assert.deepEqual(seen.filter((s) => s.path === "/v2/reviews" || s.path.endsWith("/start")), []);
    });

    it("looks through a few levels of somebody who burned thousands", async () => {
      burned = 6000;
      try {
        assert.deepEqual((await studyMore(me.id, id, "reviews")).ways.at(-1)!.portions.map((p) => p.amount), [20, 50, 100]);
        await studyBegin(me.id, id, { deck: "reviews", way: "burned", amount: 20 });
        assert.equal(/levels=([\d,]+)$/.exec(seen.at(-1)!.path)![1]!.split(",").length, 10);
      } finally { burned = 2; }
    });

    it("leaves out levels that need a subscription", async () => {
      level = 3;
      await go();
      assert.match(seen.find((s) => s.path.startsWith("/v2/assignments"))!.path, /&levels=1,2,3$/);
    });

    it("writes texts as text, and gets files without the token", async () => {
      const turn = await until("word"), [card] = turn.cards;
      assert.match(card!.back, /Word &lt;[23]&gt;<\/div><div class="also">Other</);
      assert.match(card!.back, /A <b>drop<\/b> &lt;img src=x&gt;/);
      assert.doesNotMatch(card!.back, /Wrong/);
      assert.equal(card!.language, "ja");
      seen.length = 0;
      const sound = /name="(sound-\d)"/.exec(card!.back)![1]!;
      const reply = (await studyFile(me.id, id, sound, request()))!;
      assert.deepEqual([reply.headers.get("content-type"), await reply.text()], ["audio/mpeg", "file"]);
      assert.equal((await studyFile(me.id, id, "picture-1", request()))!.headers.get("content-type"), "image/svg+xml");
      assert.ok(seen.every((s) => s.host === "files.wanikani.com" && s.auth === undefined));
      assert.equal((await studyFile(me.id, id, sound, request({ "if-none-match": `"${sound}"` })))!.status, 304);
      assert.equal(seen.length, 2);
    });
  });

  describe("in jpdb", () => {
    type Word = { spelling: string; card_state: string[] | null; due_at: number | null };
    const inHours = (hours: number) => Math.round(Date.now() / 1000 + hours * 3600);
    let words: Record<number, Word> = {}, id = "", restore = () => {};
    const graded: [vid: number, grade: string][] = [];
    before(async () => {
      restore = await standInFor((_host, path, _req, text) => {
        const sent = JSON.parse(text), what = path.replace("/api/v1/", "");
        if (what === "list-user-decks") return { json: { decks: [[5, "Core", 6, false], [6, "Songs", 1, false], [1, "Never forget", 1, true]] } };
        if (what === "deck/list-vocabulary") return { json: { vocabulary: ({ 5: [1, 2, 3, 4, 5, 6], 6: [7], 1: [8] } as Record<number, number[]>)[sent.id]!.map((v) => [v, v]) } };
        if (what === "lookup-vocabulary") return { json: { vocabulary_info: sent.list.map(([v]: [number]) => sent.fields.map((f: string) => ({ vid: v, sid: v, reading: "", meanings: ["x"], ...words[v] } as Record<string, unknown>)[f])) } };
        if (what === "review") { graded.push([sent.vid, sent.grade]); Object.assign(words[sent.vid]!, ["nothing", "something"].includes(sent.grade) ? { card_state: ["failed"], due_at: inHours(0.1) } : { card_state: ["known"], due_at: inHours(72) }); }
        return { json: {} };
      });
    });
    after(() => restore());
    beforeEach(async () => {
      const word = (spelling: string, card_state: string[] | null, due_at: number | null): Word => ({ spelling, card_state, due_at });
      words = { 1: word("一", ["new"], null), 2: word("二", ["new"], null), 3: word("三", ["new", "locked"], null), 4: word("四", ["due"], inHours(-3)), 5: word("五", ["known"], inHours(40)), 6: word("六", ["failed"], inHours(2)), 7: word("七", ["known"], inHours(900)), 8: word("八", ["never-forget"], null) };
      graded.length = 0;
      id = await createConnection(me, { type: "jpdb", secret: "a key" });
    });
    const go = (deck: string, turn?: Awaited<ReturnType<typeof studyTurn>>, rating = 4) => studyTurn(me, id, { deck, ...(turn ? { answer: { card: turn.cards[0]!.id, stamp: turn.cards[0]!.stamp, rating } } : {}) });
    const begin = async (way: string, amount = 0, deck = "5") => (await studyBegin(me.id, id, { deck, way, amount })).deck;

    it("lists decks with nothing due as well, but not the ones for words it never asks about", async () => {
      assert.deepEqual((await studyDue(me.id, id)).decks.map((d) => [d.name, d.new, d.learning, d.review]), [["Core", 0, 0, 1], ["Songs", 0, 0, 0]]);
    });

    it("offers new words, forgotten ones, and those of the next days", async () => {
      const { app, ways } = await studyMore(me.id, id, "5");
      assert.deepEqual([app, ways.map((w) => [w.id, w.effect, w.portions.map((p) => [p.amount, p.cards])])], ["jpdb", [
        ["new", "plans", [[2, 2]]], ["forgotten", "plans", [[0, 1]]], ["ahead", "plans", [[1, 2], [3, 3], [7, 3], [30, 3]]],
        ["all", "none", [[5, 5]]], ["allNew", "none", [[2, 2]]], ["allReview", "none", [[3, 3]]],
      ]]);
      assert.deepEqual((await studyMore(me.id, id, "6")).ways.map((w) => w.id), ["all", "allReview"]);
      await assert.rejects(studyMore(me.id, id, "77"), /no longer on\u00a0jpdb/);
      await assert.rejects(begin("ahead", 1, "6"), /no such cards/);
    });

    it("teaches as many new words as asked for, and says when a forgotten one comes back", async () => {
      const deck = await begin("new", 2);
      let turn = await go(deck);
      assert.deepEqual([turn.name, turn.due, turn.more, turn.practice, turn.cards[0]!.kind], ["Core::More new cards", { new: 2, learning: 0, review: 0 }, null, undefined, "new"]);
      const same = turn;
      turn = await go(deck, turn, 1);
      assert.deepEqual([turn.counted, turn.due.new, turn.later], [true, 1, null]);
      // The same answer arriving again finds nothing.
      assert.equal((await go(deck, same, 1)).counted, false);
      turn = await go(deck, turn);
      assert.deepEqual([turn.counted, turn.cards.length, turn.later?.cards], [true, 0, 1]);
      assert.deepEqual(graded, [[1, "nothing"], [2, "okay"]]);
    });

    it("asks words of the next days in the order of their dates, and jpdb hears of each answer", async () => {
      const deck = await begin("ahead", 3);
      let turn = await go(deck);
      while (turn.cards.length) turn = await go(deck, turn);
      assert.deepEqual(graded, [[4, "okay"], [6, "okay"], [5, "okay"]]);
      // Put together again after a restart, as an open page asks for it.
      assert.equal((await go("allReview:20:5")).due.review, 3);
    });

    it("lets somebody look through words without jpdb hearing of it", async () => {
      const deck = await begin("allReview", 20);
      let turn = await go(deck);
      assert.deepEqual([turn.practice, turn.cards.length, turn.due.review + turn.due.learning], [true, 2, 3]);
      const [first] = turn.cards;
      turn = await go(deck, turn, 2);
      assert.deepEqual([turn.counted, turn.cards.some((c) => c.id === first!.id)], [false, false]);
      for (let i = 0; i < 3; i++) turn = await go(deck, turn);
      assert.deepEqual([turn.counted, turn.cards.length, graded], [true, 0, []]);
    });
  });
});
