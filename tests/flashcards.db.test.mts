import assert from "node:assert/strict";
import type http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { available, body, finish, serve, standInFor } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { createConnection } = await import("../lib/connections");
const { studyDue, studyFile, studyOver, studyRefs, studyTurn } = await import("../lib/study");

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
        async (req, res) => { const { action } = JSON.parse(await body(req)); res.end(JSON.stringify({ result: action === "deckNamesAndIds" ? { Core: 2 } : [], error: null })); },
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
      assert.deepEqual(await studyRefs(me.id), [{ id, type: "anki", name: "Anki" }]);
      assert.deepEqual(await studyDue(me.id, id), { decks: [{ id: "2", name: "Core", new: 1, learning: 0, review: 2 }], syncing: true, open: null, error: null, setup: false });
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
      assert.deepEqual(await studyRefs(other.id), []);
      await query("UPDATE connections SET enabled = false");
      await assert.rejects(studyTurn(me, id, { deck: "2" }), /not connected/);
      await assert.rejects(studyTurn(me, "no id", { deck: "2" }), /not connected/);
      assert.equal(asked.length, 0);
    });

    it("says what is missing, and what can be set up", async () => {
      says = {};
      const old = await studyDue(me.id, id);
      assert.match(old.error!, /too old/);
      assert.equal(old.setup, true);
      says = { error: { kind: "other", text: "That deck is no longer in Anki." } };
      await assert.rejects(studyTurn(me, id, { deck: "2" }), /That deck is no longer in Anki\./);
      says = (res) => res.destroy();
      await assert.rejects(studyTurn(me, id, { deck: "2" }), /busy/);

      await query("UPDATE connections SET config = config || $1", [JSON.stringify({ url: "http://127.0.0.1:1" })]);
      const none = await studyDue(me.id, id);
      assert.match(none.error!, /no Zuke add\u2011on/);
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
    let level = 60, refuse = 0, id = "", restore = () => {};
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
});
