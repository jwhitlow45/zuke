import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { available, body, finish, serve, standInFor } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { encrypt } = await import("../lib/crypto");
const { open } = await import("../lib/connections");
const { ankiFile, sentenceHtml } = await import("../lib/cards");
const { deliverWords, knownWords, listWords, saveWord } = await import("../lib/words");
const { fillFields } = await import("../lib/sources/anki");
const { wanikani } = await import("../lib/sources/wanikani");
const { spotify, finishSpotify } = await import("../lib/sources/spotify");
const { lookup } = await import("../lib/dictionary");
const { participle, readRow } = await import("../lib/wiktionary");
const { candidates, lookupKey } = await import("../lib/spelling");
type Connection = import("../lib/sources/types").Connection;

const context = { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 };

describe("words and flashcards", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let userId = "";
  const connect = async (type: string, config: object, secret = "key") => {
    const [row] = await query<Parameters<typeof open>[0]>("INSERT INTO connections (user_id, type, name, config, secret, allow_private) VALUES ($1, $2, $2, $3, $4, true) RETURNING *", [userId, type, JSON.stringify(config), encrypt(secret)]);
    return open(row!);
  };
  const reload = async (c: Connection) => (await query<{ state: Record<string, unknown> }>("SELECT state FROM connections WHERE id = $1", [c.id]))[0]!.state;
  const sent = (c: Connection) => query<{ word: string; error: string | null }>("SELECT w.word, d.error FROM word_deliveries d JOIN saved_words w ON w.id = d.word_id WHERE d.connection_id = $1 ORDER BY w.created_at", [c.id]);

  before(async () => {
    await ready();
    userId = await auth.createAccount({ username: "Words", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    await saveWord(userId, { language: "ja", word: "食べる", reading: "たべる", meaning: "to eat", sentence: "りんごを食べたい <b>。", matched: "食べたい", title: "Video", url: "https://www.youtube.com/watch?v=abc", image_url: "https://i.ytimg.com/vi/abc/mqdefault.jpg" });
    await saveWord(userId, { language: "es", word: "perro", meaning: "dog", sentence: "El perro" });
  });
  after(() => finish(() => pool().end()));

  it("keeps one copy of a word from the same sentence", async () => {
    const twice = { language: "es", word: "gato", meaning: "cat", sentence: "Un gato" };
    const ids = await Promise.all([saveWord(userId, twice), saveWord(userId, twice)]);
    assert.equal(ids[0], ids[1]);
    await query("DELETE FROM saved_words WHERE id = $1", [ids[0]]);
    await saveWord(userId, { language: "es", word: "perro", meaning: "dog", sentence: "El perro" });
    assert.equal((await listWords(userId)).length, 2);
    await assert.rejects(saveWord(userId, { language: "ja", word: "x", url: "javascript:alert(1)" }), /http/);
  });

  it("writes cards that cannot carry markup from a subtitle", () => {
    assert.equal(sentenceHtml({ sentence: "a <i>word</i>", matched: "word" }), "a &lt;i&gt;<b>word</b>&lt;/i&gt;");
  });

  it("writes a file Anki can import", async () => {
    const lines = ankiFile(await listWords(userId)).split("\n");
    assert.equal(lines[0], "#separator:tab");
    assert.ok(lines.some((l) => l.startsWith("食べる\tたべる\tto eat\tりんごを<b>食べたい</b>")));
    assert.ok(lines.slice(4, 6).every((l) => l.split("\t").length === 7));
  });

  it("makes Anki cards once, in a deck for each language", async () => {
    const calls: { action: string; params: Record<string, never> }[] = [];
    const url = await serve(async (req, res) => {
      const { action, params } = JSON.parse(await body(req));
      calls.push({ action, params });
      const result = { modelNames: ["Basic"], modelFieldNames: ["Word", "Reading", "Meaning", "Sentence", "Source", "Picture"], addNote: 1 }[action as string] ?? null;
      res.end(JSON.stringify({ result, error: action === "addNote" && params.note.fields.Word === "perro" ? "cannot create note because it is a duplicate" : null }));
    });
    const c = await connect("anki", { url, wordDeck: "zuke:automatic" });
    await deliverWords(c);
    await deliverWords(c);
    const notes = calls.filter((x) => x.action === "addNote").map((x) => (x.params as unknown as { note: { deckName: string; fields: Record<string, string> } }).note);
    assert.deepEqual(notes.map((n) => n.deckName), ["Zuke::Japanese", "Zuke::Spanish"]);
    assert.equal(notes[0]!.fields.Sentence, "りんごを<b>食べたい</b> &lt;b&gt;。");
    assert.deepEqual(await sent(c), [{ word: "食べる", error: null }, { word: "perro", error: null }]);
  });

  it("keeps words waiting while Anki is closed", async () => {
    const c = await connect("anki", { url: "http://127.0.0.1:9", wordDeck: "Deck" });
    await assert.rejects(deliverWords(c));
    assert.equal((await sent(c)).length, 0);
  });

  it("fills other people's note types by the names of their fields", () => {
    const word = { word: "犬", reading: "いぬ", meaning: "dog", sentence: "犬だ", matched: "犬", title: "T", url: null, image_url: null, id: "", language: "ja", created_at: new Date() };
    assert.deepEqual(fillFields(["Expression", "ExpressionReading", "MainDefinition", "Sentence", "PitchPosition"], word), { Expression: "犬", ExpressionReading: "いぬ", MainDefinition: "dog", Sentence: "<b>犬</b>だ" });
    assert.deepEqual(fillFields(["Front", "Back"], word), { Front: "犬", Back: "いぬ<br><br>dog<br><br><b>犬</b>だ" });
    assert.equal(fillFields(["Key Image", "Word"], word), null);
  });

  it("sends Japanese to jpdb, and says when it does not know a word", async () => {
    const seen: [string, unknown][] = [];
    const restore = await standInFor((host, path, req, text) => {
      assert.equal(host, "jpdb.io");
      assert.equal(req.headers.authorization, "Bearer key");
      const input = JSON.parse(text) as { text: string };
      seen.push([path, input]);
      if (path === "/api/v1/parse") return { json: { tokens: [], vocabulary: input.text === "食べる" ? [[1358280, 1, "食べる", "たべる"]] : [] } };
      return { json: {} };
    });
    try {
      await saveWord(userId, { language: "ja", word: "ズケ", sentence: "" });
      const c = await connect("jpdb", { wordDeck: "7" });
      await deliverWords(c);
      assert.deepEqual(seen.filter(([p]) => p !== "/api/v1/parse"), [
        ["/api/v1/deck/add-vocabulary", { id: 7, vocabulary: [[1358280, 1]] }],
        ["/api/v1/set-card-sentence", { vid: 1358280, sid: 1, sentence: "りんごを食べたい <b>。" }],
      ]);
      assert.deepEqual(await sent(c), [{ word: "食べる", error: null }, { word: "ズケ", error: "jpdb does not have this word." }]);
    } finally { restore(); }
  });

  it("writes Mochi cards in Markdown", async () => {
    const cards: { content: string }[] = [];
    const restore = await standInFor((host, path, req, text) => {
      assert.equal(`${host}${path}`, "app.mochi.cards/api/cards/");
      assert.equal(req.headers.authorization, `Basic ${Buffer.from("key:").toString("base64")}`);
      cards.push(JSON.parse(text));
      return { json: { id: "1" } };
    });
    try {
      await deliverWords(await connect("mochi", { wordDeck: "abc" }));
      assert.equal(cards[0]!.content, "# 食べる\n\nりんごを**食べたい** \\<b\\>。\n\n---\n\nたべる\n\nto eat\n\n[Video](https://www.youtube.com/watch?v=abc)");
    } finally { restore(); }
  });

  // Field names and paging are as WaniKani documents them.
  it("counts WaniKani answers from the change in totals", async () => {
    let answered = 10;
    const statistic = (id: number, total: number) => ({ id, object: "review_statistic", data: { subject_id: id, subject_type: "kanji", meaning_correct: total, meaning_incorrect: 1, reading_correct: total, reading_incorrect: 0, hidden: false } });
    const asked: string[] = [];
    const restore = await standInFor((host, path, req) => {
      asked.push(path);
      if (req.headers.authorization !== "Bearer key") return { status: 401, json: { error: "Unauthorized. Nice try.", code: 401 } };
      if (path === "/v2/user") return { json: { object: "user", data: { username: "crab", level: 7 } } };
      if (path.includes("page_after_id")) return { json: { object: "collection", pages: { per_page: 500, next_url: null, previous_url: null }, data: [statistic(2, 5)] } };
      return { json: { object: "collection", pages: { per_page: 500, next_url: `https://${host}/v2/review_statistics?page_after_id=1`, previous_url: null }, data: [statistic(1, answered)] } };
    });
    try {
      const c = await connect("wanikani", { secondsPerAnswer: 6 });
      assert.match((await wanikani.test(c)).message, /crab, level 7/);
      const first = await wanikani.poll(c, context);
      assert.equal(first.entries, undefined, "years of old reviews are not logged as today's");
      answered = 13;
      const second = await wanikani.poll({ ...c, state: first.state! }, context);
      assert.deepEqual([second.entries![0]!.entry.units, second.entries![0]!.entry.seconds], [6, 36]);
      assert.ok(asked.at(-2)!.includes("updated_after="));
      await assert.rejects(wanikani.test({ ...c, secret: "wrong" }), /refused the token/);
    } finally { restore(); }
  });

  it("counts Spotify podcasts, and songs only when asked", async () => {
    let playing: unknown = null;
    let refreshes = 0;
    const restore = await standInFor((host, path, req, text) => {
      if (host === "accounts.spotify.com") {
        const form = new URLSearchParams(text);
        assert.equal(req.headers.authorization, `Basic ${Buffer.from("id:shh").toString("base64")}`);
        if (form.get("grant_type") === "authorization_code") return { json: { access_token: "a1", expires_in: 3600, refresh_token: "r1" } };
        if (form.get("refresh_token") === "expired") return { status: 400, json: { error: "invalid_grant" } };
        refreshes++;
        return { json: { access_token: "a2", expires_in: 3600, refresh_token: "r2" } };
      }
      if (path === "/v1/me") return { json: { id: "u", display_name: "J" } };
      return playing ? { json: playing } : { status: 204 };
    });
    try {
      const signedIn = await finishSpotify("id", "shh", "code", "https://zuke.example/api/spotify/callback");
      assert.equal(signedIn.account, "J");
      const c = await connect("spotify", { clientId: "id" }, signedIn.secret);
      const idle = await spotify.poll(c, context);
      assert.deepEqual(idle.playing, []);
      assert.equal(JSON.parse(idle.secret!).refreshToken, "r2", "a replaced credential is handed back to be stored");
      playing = { is_playing: true, item: { type: "episode", id: "e", name: "#900", languages: ["ja-JP"], show: { id: "s", name: "Nihongo con Teppei" }, external_urls: { spotify: "https://open.spotify.com/episode/e" } } };
      const podcast = (await spotify.poll(c, context)).playing![0]!;
      assert.deepEqual([podcast.item.series, podcast.item.tracks[0]!.language, podcast.item.category], ["Nihongo con Teppei", "ja-JP", "listening"]);
      const song = (name: string, artist: string) => ({ is_playing: true, item: { type: "track", id: "t", name, artists: [{ id: "a", name: artist }], album: { name: "Album" } } });
      playing = song("アイドル", "YOASOBI");
      assert.equal((await spotify.poll(c, context)).playing!.length, 0);
      const counting = { ...c, config: { ...c.config, songs: "count" } };
      assert.equal((await spotify.poll(counting, context)).playing![0]!.key, "songs/ja");
      playing = song("Idol", "Somebody");
      assert.equal((await spotify.poll(counting, context)).playing!.length, 0);
      assert.equal(refreshes, 1, "one sign in lasts for many looks");
      await assert.rejects(spotify.poll({ ...c, id: "other", secret: JSON.stringify({ clientSecret: "shh", refreshToken: "expired" }) }, context), /sign in again/);
    } finally { restore(); }
  });

  it("looks words up in other languages", async () => {
    await query("INSERT INTO wiktionary_words (language, id, key, word, reading, data) VALUES ('es', 1, 'hablar', 'hablar', NULL, $1), ('zh', 1, '學生', '學生', 'xuéshēng', $1), ('es', 2, 'a lo largo de', 'a lo largo de', NULL, $1)", [JSON.stringify([{ pos: ["v"], notes: [], glosses: ["meaning"] }])]);
    await query("INSERT INTO wiktionary_forms (language, key, word, word_key, note) VALUES ('es', 'hablaba', 'hablar', 'hablar', 'imperfect'), ('zh', '学生', '學生', '學生', 'Simplified-Chinese')");
    const [verb] = await lookup("Hablaba con él", "es");
    assert.deepEqual([verb!.word, verb!.matched, verb!.steps], ["hablar", "Hablaba", ["imperfect"]]);
    assert.equal((await lookup("a lo largo de la calle", "es"))[0]!.matched, "a lo largo de");
    const [student] = await lookup("学生们都来了", "zh");
    assert.deepEqual([student!.word, student!.reading], ["学生", "學生 xuéshēng"]);
    assert.deepEqual(await lookup("!!", "es"), []);
  });

  it("says how to recognize saved words, once for each word", async () => {
    await query("INSERT INTO dictionary_entries (id, common, data) VALUES (1, true, $1), (2, false, $2)", [JSON.stringify({ kanji: ["食べる"], kana: ["たべる"], senses: [{ pos: ["v1", "vt"] }, { pos: ["v1"] }] }), JSON.stringify({ kanji: ["食べる"], kana: ["ほか"], senses: [{ pos: ["n"] }] })]);
    await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ('食べる', 1), ('食べる', 2)");
    await saveWord(userId, { language: "ja", word: "食べる", reading: "たべる", sentence: "たべた", matched: "たべた" });
    await saveWord(userId, { language: "es", word: "hablar", sentence: "Hablaba" });
    const known = (await knownWords(userId, "ja")).find((k) => k.word === "食べる")!;
    assert.deepEqual([known.ids.length, known.pos.toSorted(), known.kana], [2, ["v1", "vt"], true]);
    assert.deepEqual((await knownWords(userId, "es")).find((k) => k.word === "hablar")!.forms, ["hablaba"]);
    assert.deepEqual(await knownWords(userId, "fr"), []);
  });

  it("remembers nothing about a connection it did not save", async () => assert.deepEqual(await reload(await connect("mochi", {})), {}));
});

describe("Wiktionary", () => {
  it("tries the longest match first, and splits joined words", () => {
    assert.deepEqual(candidates("casa grande. El", "es"), ["casa grande", "casa"]);
    assert.deepEqual(candidates("l'homme est", "fr"), ["l'homme est", "l'homme", "homme", "l'"]);
    assert.deepEqual(candidates("학교에서 만나요", "ko"), ["학교에서", "학교에", "학교", "학"]);
  });
  it("ignores marks that only dictionaries print", () => {
    assert.equal(lookupKey("говори́ть", "ru"), "говорить");
    assert.equal(lookupKey("كِتَاب", "ar"), "كتاب");
    assert.equal(lookupKey("kȕća", "hr"), "kuća");
    assert.equal(lookupKey("Mamá", "es"), "mamá");
    assert.equal(lookupKey("IŞIK", "tr"), "ışık");
  });
  it("finds Croatian participles inside whole tenses", () => {
    const form = (form: string, note = "past perfect") => participle({ form, word: "govoriti", note });
    assert.deepEqual(form("bio sam govorio"), { form: "govorio", word: "govoriti", note: "past participle" });
    assert.deepEqual(form("govorit ćemo", "plural future future-i"), { form: "govorit", word: "govoriti", note: "future" });
    assert.equal(form("bu\u030Fde\u0304m govorio", "singular future future-ii")!.note, "past participle");
    assert.equal(form("govorim"), null);
    assert.equal(form("bilo je"), null);
  });
  it("keeps definitions and drops examples", () => {
    const item = { tag: "li", content: [{ tag: "div", content: [{ tag: "div", data: { content: "tags" }, content: [{ tag: "span", title: "slang", data: { content: "tag" }, content: "sl" }] }, "to eat", { tag: "details", content: "3 examples" }] }] };
    const word = readRow(["먹다", "", "v", "v", 0, [{ tag: "div", content: [{ tag: "div", data: { content: "Grammar-content" }, content: "먹다 • (meokda) (infinitive 먹어)" }, { tag: "ol", data: { content: "glosses" }, content: [item] }] }], 0, ""]);
    assert.deepEqual(word, { word: "먹다", reading: "meokda", senses: [{ pos: ["v"], notes: ["slang"], glosses: ["to eat"] }] });
    assert.deepEqual(readRow(["먹었어요", "", "non-lemma", "v", 0, [["먹다", ["past", "polite"]]], 0, ""]), [{ form: "먹었어요", word: "먹다", note: "past, polite" }]);
  });
});
