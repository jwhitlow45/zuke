import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { available, finish, person, serve } from "./helpers.mts";

const { one, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { encrypt } = await import("../lib/crypto");
const { easiest, libraryPage } = await import("../lib/libraryPage");
const { setLayout } = await import("../lib/layouts");
const { browse, newest } = await import("../lib/media");
const { setWatched, undoWatched } = await import("../lib/marks");
const { save } = await import("../lib/saved");
const { readSections, SECTIONS, USUAL, withHidden } = await import("../lib/sections");
const { saveWord } = await import("../lib/words");
type User = import("../lib/auth").User;
type Section = import("../lib/sections").Section;

describe("which sections a page has", () => {
  it("keeps what is one, each of them once", () => {
    assert.deepEqual(readSections(["books", "saved", "books", "nonsense", 4, null, "playlist:517385e9-f48e-4546-924c-57c99a5c0c3e", "playlist:'; --"]), ["books", "saved", "playlist:517385e9-f48e-4546-924c-57c99a5c0c3e"]);
    assert.deepEqual([readSections(null), readSections("books"), readSections([])], [[], [], []]);
    assert.ok(USUAL.every((id) => (SECTIONS as readonly string[]).includes(id)));
  });

  it("does not lose one that is not there right now", () => {
    const there = ["saved", "books"].map((id) => ({ id, name: id, about: "" }) as Section);
    assert.deepEqual(withHidden(["books", "saved"], ["saved", "new", "books"], there), ["books", "saved", "new"]);
    // One that is there and not among the shown was taken off.
    assert.deepEqual(withHidden(["books"], ["saved", "new", "books"], there), ["books", "new"]);
  });
});

describe("the Library page", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let me: User, other: User, plex = "", jellyfin = "";
  const asked: string[] = [];
  const member = async (username: string, invite?: string) => {
    const id = await person(username, { invite });
    return { id, username, timezone: "UTC", day_start_hour: 0, languages: [{ language: "ja" }] } as unknown as User;
  };
  const video = (n: number) => String(n).padStart(11, "v");
  const watch = (n: number, minutes: number, daysAgo: number, title = `Video ${n}`) => query(
    "INSERT INTO entries (user_id, title, series, seconds, occurred_at, status, category, language, source, media_ref) VALUES ($1, $2, 'A channel', $3, now() - $4 * interval '1 day', 'logged', 'watching', 'ja', 'browser', $5)",
    [me.id, title, minutes * 60, daysAgo, JSON.stringify({ youtube: video(n) })],
  );
  const titles = (of: { title: string }[]) => of.map((v) => v.title);

  const sound = (language: string) => [{ Part: [{ id: 1, key: "/p", Stream: [{ id: 1, streamType: 2, languageCode: language, selected: true }] }] }];
  const episode = (key: number, show: string, addedAt: number, more: object = {}) => ({ ratingKey: String(key), type: "episode", title: `Part ${key}`, grandparentTitle: `Show ${show}`, grandparentRatingKey: show, parentIndex: 1, index: key, addedAt, duration: 1_440_000, ...more });
  const films = [{ ratingKey: "20", type: "movie", title: "映画", addedAt: 50, duration: 6_000_000 }, { ratingKey: "21", type: "movie", title: "An English film", addedAt: 90, duration: 6_000_000 }];
  const added = [episode(12, "100", 80), episode(11, "100", 79), episode(10, "100", 78, { viewCount: 1 }), episode(31, "300", 60)];
  /** Tagged as English and made in Japan, and one that says nothing at all. */
  const mistagged = episode(41, "400", 10), silent = { ratingKey: "22", type: "movie", title: "A home video", addedAt: 1, duration: 600_000 };
  const shows = [{ ratingKey: "400", type: "show", title: "Show 400", originalTitle: "しろくまカフェ", Country: [{ tag: "Japan" }] }];
  const languages: Record<string, string> = { 20: "jpn", 21: "eng", 11: "jpn", 12: "jpn", 31: "jpn", 41: "eng" };

  before(async () => {
    await ready();
    me = await member("Reader");
    other = await member("Stranger", await auth.createInvite(me.id, null));
    const url = await serve((req, res) => {
      asked.push(req.url!);
      const at = new URL(req.url!, "http://x"), send = (data: unknown) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(data)); };
      const whole = /^\/library\/metadata\/([\d,]+)$/.exec(at.pathname)?.[1]?.split(",");
      if (at.pathname === "/library/sections") return send({ MediaContainer: { Directory: [{ key: "1", type: "movie" }, { key: "2", type: "show" }, { key: "3", type: "artist" }] } });
      if (at.pathname === "/library/sections/1/all") return send({ MediaContainer: { Metadata: films } });
      if (at.pathname === "/library/sections/2/all") return send({ MediaContainer: { Metadata: added } });
      if (at.pathname === "/library/onDeck") return send({ MediaContainer: { Metadata: [films[1], mistagged, films[0], silent, added[1]] } });
      if (whole) return send({ MediaContainer: { Metadata: whole.flatMap((id) => [...films, ...added, mistagged, silent, ...shows].filter((m) => m.ratingKey === id).map((m) => ({ ...m, ...(languages[id] ? { Media: sound(languages[id]) } : {}) }))) } });
      if (at.pathname === "/Users") return send([{ Id: "u1", Name: "owner" }]);
      if (at.pathname === "/Users/u1/Items") {
        const tracks = (Language: string) => ({ MediaStreams: [{ Type: "Audio", Index: 1, Language, IsDefault: true }] });
        return send({ Items: [{ Id: "a2", Type: "Episode", Name: "Two", SeriesName: "番組", SeriesId: "s1", ...tracks("jpn") }, { Id: "a1", Type: "Episode", Name: "One", SeriesName: "番組", SeriesId: "s1", ...tracks("jpn") }, { Id: "f1", Type: "Movie", Name: "A film", ...tracks("eng") }] });
      }
      if (at.pathname === "/Users/u1/Items/Resume") return send({ Items: [{ Id: "f1", Type: "Movie", Name: "A film", MediaStreams: [{ Type: "Audio", Index: 1, Language: "eng" }] }, { Id: "a1", Type: "Episode", Name: "One", SeriesName: "番組", SeriesId: "s1", MediaStreams: [{ Type: "Audio", Index: 1, Language: "eng" }, { Type: "Audio", Index: 2, Language: "jpn" }] }] });
      if (at.pathname === "/Shows/NextUp") return send({ Items: [{ Id: "b2", Type: "Episode", Name: "Two", SeriesName: "Drama", SeriesId: "s2", MediaStreams: [{ Type: "Audio", Index: 1, Language: "eng" }] }] });
      if (/^\/Items\/\w+\/Ancestors$/.test(at.pathname)) return send([{ Type: "CollectionFolder", Name: at.pathname.includes("s2") ? "Kept" : "Shows" }]);
      res.writeHead(404).end();
    });
    const connect = async (type: string, name: string) => (await one<{ id: string }>("INSERT INTO connections (user_id, type, name, config, secret, allow_private) VALUES ($1, $2, $3, $4, $5, true) RETURNING id", [me.id, type, name, JSON.stringify({ url, account: "owner", user: "owner" }), encrypt("key")]))!.id;
    plex = await connect("plex", "Plex");
    jellyfin = await connect("jellyfin", "Jellyfin");
    await query("UPDATE connections SET enabled = false WHERE id = $1", [jellyfin]);
  });
  after(finish);

  it("starts with a page for everybody, and offers what each of them can have", async () => {
    const page = await libraryPage(me), bare = await libraryPage(other);
    assert.deepEqual([page.order, bare.order], [[...USUAL], [...USUAL]]);
    assert.deepEqual(page.sections.map((s) => s.name), ["Continue watching", "Saved", "New on Plex", "Books", "From YouTube", "Easiest for you", "New words", "Watch again", "Surprise me"]);
    assert.deepEqual(bare.sections.map((s) => s.name), ["Saved", "Books", "Watched recently", "Easiest for you", "New words", "Watch again", "Surprise me"]);
    assert.deepEqual(["continue", "new"].map((id) => page.sections.find((s) => s.id === id)!.about), ["Begun on Plex in Japanese", "Added last in Japanese"]);
  });

  it("is put together by each person for themselves", async () => {
    await setLayout(me.id, "library", ["books", "words", "books", "what"]);
    assert.deepEqual([(await libraryPage(me)).order, (await libraryPage(other)).order], [["books", "words"], [...USUAL]]);
    await setLayout(me.id, "library", []);
    assert.deepEqual((await libraryPage(me)).order, []);
    await setLayout(me.id, "library", null);
    assert.deepEqual((await libraryPage(me)).order, [...USUAL]);
    await assert.rejects(setLayout(me.id, "library", "books"), /not how/);
  });

  it("looks up only what is on it", async () => {
    await saveWord(me.id, { language: "ja", word: "音", sentence: "" });
    await watch(1, 10, 2);
    await save(me.id, { item: `youtube:${video(2)}`, title: "Saved one", by: "A channel", seconds: 600 });
    await setLayout(me.id, "library", ["words"]);
    const words = await libraryPage(me);
    assert.deepEqual([words.newWords.map((w) => w.word), words.recent, words.surprise, words.again, words.words], [["音"], [], [], [], 1]);
    await setLayout(me.id, "library", ["recent", "surprise"]);
    const videos = await libraryPage(me);
    assert.deepEqual([videos.newWords, titles(videos.recent), titles(videos.surprise)], [[], ["Video 1"], ["Saved one"]]);
  });

  it("shows a playlist of somebody's own, and never one of somebody else", async () => {
    const mine = (await one<{ id: string }>("INSERT INTO playlists (user_id, name) VALUES ($1, 'Evenings') RETURNING id", [me.id]))!.id;
    await setLayout(me.id, "library", [`playlist:${mine}`]);
    await setLayout(other.id, "library", [`playlist:${mine}`]);
    const page = await libraryPage(me), theirs = await libraryPage(other);
    assert.deepEqual(page.lists.map((l) => l.title), ["Evenings"]);
    assert.equal(page.sections.at(-1)!.name, "Evenings");
    assert.deepEqual([theirs.lists, theirs.sections.some((s) => s.id === `playlist:${mine}`)], [[], false]);
  });

  it("brings back what was finished a while ago", async () => {
    // Watched over two days, half of it, all of it but lately, and one whose length only its transcript tells.
    await watch(3, 6, 50); await watch(3, 6, 49); await watch(4, 5, 50); await watch(5, 12, 5); await watch(6, 9, 60);
    for (const n of [3, 4, 5]) await save(me.id, { item: `youtube:${video(n)}`, title: `Video ${n}`, by: "A channel", seconds: 720 });
    await query("INSERT INTO transcripts (media_key, language, automatic, lines) VALUES ($1, 'ja', false, $2)", [`youtube:${video(6)}:ja`, JSON.stringify([{ start: 1, end: 4, text: "はい" }, { start: 500, end: 600, text: "おわり" }])]);
    await setLayout(me.id, "library", ["again"]);
    assert.deepEqual(titles((await libraryPage(me)).again), ["Video 3", "Video 6"]);
  });

  it("puts what somebody knows the most words of first, without what they have finished", async () => {
    // Which words each has in it, as places in its transcript.
    const holds = (n: number, words: Record<number, number>) => Promise.all(Object.entries(words).map(([entry, times]) => query("INSERT INTO vocabulary_words (media_key, entry_id, word, meaning, spots) VALUES ($1, $2, '語', 'word', $3)", [`youtube:${video(n)}:ja`, entry, Array.from({ length: times }, (_, i) => i)])));
    await holds(2, { 1: 1, 2: 3 }); await holds(4, { 1: 3, 2: 1 }); await holds(3, { 1: 5 });
    assert.deepEqual(await easiest(me), []);
    await query("INSERT INTO known_words (user_id, entry_id, known) VALUES ($1, 1, true)", [me.id]);
    assert.deepEqual((await easiest(me)).map((v) => [v.title, v.known]), [["Video 4", 75], ["Saved one", 25]]);
    assert.deepEqual(await easiest({ ...me, languages: [{ language: "de" }] } as unknown as User), []);
    assert.deepEqual(await easiest(other), []);
    const item = (await easiest(me))[0]!.item, left = async () => (await easiest(me)).map((v) => v.title), { undo } = await setWatched(me.id, { item, watched: true });
    assert.deepEqual(await left(), ["Saved one"], "one that was marked as watched");
    await undoWatched(me.id, undo);
    assert.deepEqual(await left(), ["Video 4", "Saved one"]);
  });

  it("goes on with what was begun in a language somebody learns", async () => {
    const [shelf] = await browse(me.id, "");
    assert.equal(shelf!.error, null);
    // A wrong tag hides nothing, and neither does a missing one. Only the English film is left out.
    assert.deepEqual(shelf!.items.map((i) => i.id), ["41", "20", "22", "11"]);
    await query("INSERT INTO language_rules (user_id, action, scope, value) VALUES ($1, 'skip', 'series', 'Show 100')", [me.id]);
    assert.deepEqual((await browse(me.id, ""))[0]!.items.map((i) => i.id), ["41", "20", "22"]);
    await query("DELETE FROM language_rules WHERE user_id = $1", [me.id]);
  });

  it("finds what was added to a server last, in a language somebody learns", async () => {
    const [shelf] = await newest(me.id);
    assert.deepEqual([shelf!.id, shelf!.error], [plex, null]);
    // Two new episodes are one show. One that was watched is not new, and neither is anything dubbed.
    assert.deepEqual(shelf!.items.map((i) => [i.kind, i.id, i.fresh]), [["show", "100", 2], ["video", "31", 1], ["video", "20", 1]]);
    assert.ok(!asked.some((url) => url.startsWith("/library/sections/3")));
    assert.deepEqual(await newest(other.id), []);
  });

  it("does the same for Jellyfin", async () => {
    await query("UPDATE connections SET enabled = id = $2 WHERE user_id = $1", [me.id, jellyfin]);
    const [shelf] = await newest(me.id);
    assert.equal(shelf!.error, null);
    assert.deepEqual(shelf!.items.map((i) => [i.kind, i.id, i.fresh]), [["show", "s1", 2]]);
    assert.ok(asked.some((url) => url.includes("IsUnplayed") && url.includes("SortBy=DateCreated")));
    assert.deepEqual((await browse(me.id, ""))[0]!.items.map((i) => i.id), ["a1"]);
    // What somebody chose for a whole library counts here too.
    await query("INSERT INTO language_rules (user_id, action, scope, value, language) VALUES ($1, 'assume', 'library', 'Kept', 'ja')", [me.id]);
    assert.deepEqual((await browse(me.id, ""))[0]!.items.map((i) => i.id), ["a1", "b2"]);
  });
});
