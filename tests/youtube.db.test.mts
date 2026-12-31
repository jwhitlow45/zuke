import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it, mock } from "node:test";
import { available, body, finish, serve } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { lookAtPlaylists } = await import("../lib/connections");
const { insertEntry } = await import("../lib/entries");
const { aboutVideo, openVideo } = await import("../lib/player");
const { youtubePlaylist } = await import("../lib/sources/youtubePlaylist");
const { TvListener } = await import("../lib/sources/youtubeTv");
const { knownVideo, lookupPlaying, lookupPlaylist, lookupVideo, namedVideo, videoInfo } = await import("../lib/youtube");
const { forgetOld } = await import("../lib/youtubeAnswers");
const { youtubeList } = await import("../lib/blocks");
const { youtubeTranscript } = await import("../lib/transcripts");
const { prepareSound, soundPlaylist } = await import("../lib/youtubeSound");
type Connection = import("../lib/sources/types").Connection;

describe("YouTube on a TV", () => {
  for (const [how, end] of [["is refused", 400], ["ends at once", 200]] as const) {
    it(`does not connect over and over when the stream ${how}`, async () => {
      let connections = 0, streams = 0;
      process.env.YOUTUBE_LOUNGE_URL = await serve(async (req, res) => {
        const path = req.url!.split("?")[0];
        await body(req);
        if (path === "/pairing/get_lounge_token_batch") return void res.end(JSON.stringify({ screens: [{ screenId: "s", loungeToken: "t" }] }));
        if (path === "/pairing/get_screen_availability") return void res.end(JSON.stringify({ screens: [{ status: "online" }] }));
        if (req.method === "GET") { streams++; res.statusCode = end; return void res.end(); }
        connections++;
        const events = JSON.stringify([[0, ["c", "sid"]], [1, ["S", "gs"]]]);
        res.end(`${events.length}\n${events}`);
      });
      const tv = new TvListener("screen", 200);
      await new Promise((r) => setTimeout(r, 700));
      tv.stop();
      assert.ok(connections >= 1 && connections <= 4 && streams <= 4, `${connections} connections and ${streams} streams in 0.7 seconds`);
    });
  }
});

const page = (id: string, seconds: number, title = `動画 ${id}です`, heard = ["ja"]) => `<script>var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails: { videoId: id, title, author: "Ch", lengthSeconds: String(seconds) }, captions: { playerCaptionsTracklistRenderer: { captionTracks: heard.map((languageCode) => ({ languageCode, kind: "asr" })) } } })};</script>`;
const refusing = (status: string, reason: string) => `<script>var ytInitialPlayerResponse = ${JSON.stringify({ playabilityStatus: { status, reason } })};</script>`;

describe("a YouTube playlist", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const context = { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 };
  const real = globalThis.fetch;
  const path = process.env.PATH;
  let folder = "", userId = "", asked = 0;
  let answer: (id: string) => Response = (id) => new Response(page(id, 600));
  const video = (n: number, list: string) => `${list}${String(n).padStart(11 - list.length, "0")}`;

  before(async () => {
    await ready();
    userId = await auth.createAccount({ username: "Saver", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    folder = await mkdtemp(join(tmpdir(), "zuke-"));
    process.env.PATH = `${folder}:${path}`;
    globalThis.fetch = async (url) => { asked++; return answer(new URL(String(url)).searchParams.get("v")!); };
  });
  after(async () => {
    globalThis.fetch = real;
    process.env.PATH = path;
    await rm(folder, { recursive: true, force: true });
    await finish(() => pool().end());
  });

  const saying = (answer: unknown) => writeFile(join(folder, "yt-dlp"), `#!/bin/sh\necho x >> ${folder}/programs\necho '${JSON.stringify(answer)}'\n`, { mode: 0o755 });
  const holding = (ids: string[]) => saying({ title: "List", entries: ids.map((id) => ({ id })) });
  /** How often yt-dlp ran during this. */
  const programs = async (work: () => Promise<unknown>) => {
    const count = async () => (await readFile(join(folder, "programs"), "utf8").catch(() => "")).length / 2;
    const before = await count();
    await work();
    return (await count()) - before;
  };
  const following = (list: string): Connection => ({ id: `c-${list}`, user_id: userId, type: "youtube-playlist", name: "List", config: { url: `https://www.youtube.com/playlist?list=PL${list.repeat(16)}` }, secret: "", state: {}, allow_private: false });
  const look = async (c: Connection) => {
    const { entries = [], state } = await youtubePlaylist.poll(c, context);
    c.state = { ...c.state, ...state };
    return entries.map((e) => e.entry.media_ref!.youtube);
  };

  it("takes what is in a playlist chosen later as already there, like the first one", async () => {
    const c = following("a");
    await holding([video(1, "a")]);
    assert.deepEqual(await look(c), []);
    await holding([video(1, "a"), video(2, "a")]);
    assert.deepEqual(await look(c), [video(2, "a")]);
    c.config = following("b").config;
    await holding([video(1, "b"), video(2, "b")]);
    assert.deepEqual(await look(c), []);
    await holding([video(1, "b"), video(2, "b"), video(3, "b")]);
    assert.deepEqual(await look(c), [video(3, "b")]);
  });

  it("logs one again that was taken out and saved again", async () => {
    const c = following("z"), a = video(1, "z"), b = video(2, "z"), d = video(3, "z"), e = video(4, "z");
    answer = (id) => new Response(page(id, 600));
    /** As if that many hours had gone by since anything was logged, and the worker had stored the entries. */
    const later = async (hours: number) => {
      const { entries = [], state } = await youtubePlaylist.poll(c, context);
      c.state = { ...c.state, ...state };
      for (const found of entries) await insertEntry(pool(), userId, { ...found.entry, connection_id: null });
      await pool().query("UPDATE entries SET occurred_at = occurred_at - make_interval(hours => $1) WHERE external_id LIKE 'youtube-playlist:c-z:%'", [hours]);
      return entries.map((e) => e.entry);
    };
    const ids = (entries: { media_ref?: Record<string, string> }[]) => entries.map((e) => e.media_ref!.youtube);
    await holding([a]);
    await later(0);
    await holding([a, b, d]);
    assert.deepEqual(ids(await later(24)), [b, d]);
    await pool().query("UPDATE entries SET language = 'ko', title = 'Mine' WHERE external_id LIKE $1", [`youtube-playlist:c-z:${b}`]);
    await holding([a, d]);
    assert.deepEqual(await later(0), []);
    await holding([a, d, b]);
    const back = await later(0);
    assert.deepEqual([ids(back), back[0]!.language, back[0]!.title], [[b], "ko", "Mine"]);
    // Saved again before the next look, so it has only moved to the end.
    await holding([a, b, d]);
    assert.deepEqual(ids(await later(0)), [d]);
    // Not again within its own length, and not for an answer without anything in it.
    await holding([b, d, a]);
    await later(1);
    await holding([b, a, d]);
    await later(0);
    await holding([a, d, b]);
    assert.deepEqual(ids(await later(0)), [b]);
    await holding([a, b, d]);
    assert.deepEqual(await later(24), []);
    await holding([]);
    assert.deepEqual(await later(24), []);
    await holding([a, b, d]);
    assert.deepEqual(await later(24), []);
    // Sorted the other way around, with a new one at the start from then on.
    await holding([d, b, a]);
    assert.deepEqual(await later(24), []);
    await holding([e, d, b, a]);
    assert.deepEqual(ids(await later(24)), [e]);
    await holding([a, e, d, b]);
    assert.deepEqual(ids(await later(24)), [a]);
  });

  it("logs one again without asking about it, and so also while YouTube turns the server away", async () => {
    const c = following("w"), a = video(1, "w"), b = video(2, "w"), d = video(3, "w");
    const listing = (ids: string[]) => saying({ title: "List", channel: "Mine", entries: ids.map((id) => ({ id, title: `Title ${id}`, channel: "Ch", duration: 600 })) });
    await pool().query("DELETE FROM youtube_answers");
    answer = (id) => new Response(page(id, 600));
    const look = async () => { const { entries = [], state } = await youtubePlaylist.poll(c, context); c.state = { ...c.state, ...state }; return entries.map((e) => e.entry); };
    await listing([a]);
    await look();
    await listing([a, b, d]);
    for (const found of await look()) await insertEntry(pool(), userId, { ...found, connection_id: null });
    await pool().query("UPDATE entries SET occurred_at = occurred_at - interval '1 day' WHERE external_id LIKE 'youtube-playlist:c-w:%'");
    await pool().query("DELETE FROM youtube_answers");
    answer = () => new Response("Sign in to confirm you're not a bot", { status: 429 });
    asked = 0;
    await listing([a, d, b]);
    const [again, ...more] = await look();
    assert.deepEqual([again!.media_ref!.youtube, again!.title, again!.language, again!.seconds, more.length, asked], [b, `動画 ${b}です`, "ja", 600, 0, 0]);
    // One that is not in the log is still asked about.
    await listing([a, d, b, video(4, "w")]);
    assert.deepEqual([await look(), asked], [[], 1]);
    answer = (id) => new Response(page(id, 600));
  });

  it("is looked at again sooner while somebody adds to it, and later after a refusal", async () => {
    const c = following("v"), wait = () => youtubePlaylist.wait!(c.state, 0), quiet = () => assert.ok(wait() >= 2100 && wait() <= 3600, `${wait()} seconds`);
    assert.equal(wait(), 600);
    answer = (id) => new Response(page(id, 600));
    await holding([video(1, "v")]);
    await look(c);
    quiet();
    await holding([video(1, "v"), video(2, "v")]);
    for (let i = 0; i < 2; i++) {
      await look(c);
      assert.ok(wait() >= 600 && wait() <= 1200, `${wait()} seconds`);
    }
    assert.deepEqual([youtubePlaylist.wait!({ wait: 700 }, 1), youtubePlaylist.wait!({ wait: 700 }, 9)], [1400, 3600]);
    await holding([]);
    c.state.added = new Date(Date.now() - 3 * 3600_000).toISOString();
    await look(c);
    quiet();
  });

  it("is looked at within seconds once somebody opens Today after a while, and no more often for opening it again", async () => {
    const [{ id }] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, state) VALUES ($1, 'youtube-playlist', 'List', '{}', '{\"wait\": 3000, \"seen\": [\"a\"]}') RETURNING id", [userId]) as [{ id: string }];
    const state = async () => (await query<{ state: { wait: number; seen: string[] } }>("SELECT state FROM connections WHERE id = $1", [id]))[0]!.state;
    await lookAtPlaylists(userId);
    const { wait, seen } = await state();
    assert.ok(wait >= 600 && wait <= 900, `${wait} seconds`);
    assert.deepEqual(seen, ["a"]);
    await lookAtPlaylists(userId);
    assert.equal((await state()).wait, wait);
    await query("DELETE FROM connections WHERE id = $1", [id]);
  });

  it("keeps following one from before the playlist was remembered", async () => {
    const c = following("k");
    c.state = { seen: [video(1, "k")] };
    await holding([video(1, "k"), video(2, "k")]);
    assert.deepEqual(await look(c), [video(2, "k")]);
  });

  it("comes back to a video YouTube would not talk about", async () => {
    const c = following("d");
    await holding([]);
    await look(c);
    await holding([video(1, "d")]);
    for (const refusal of [() => new Response("", { status: 429 }), () => new Response(refusing("LOGIN_REQUIRED", "Sign in to confirm you’re not a bot")), () => new Response("<html>Before you continue</html>")]) {
      answer = refusal;
      assert.deepEqual(await look(c), []);
      assert.ok(youtubePlaylist.wait!(c.state, 0) <= 1200);
    }
    answer = (id) => new Response(page(id, 600));
    assert.deepEqual(await look(c), [video(1, "d")]);
    assert.deepEqual(c.state.waiting, {});
  });

  it("logs the other new ones when YouTube refuses to talk about one, and in the end that one too", async () => {
    const c = following("t"), one = (n: number, channel: string, duration: number | null = 600) => ({ id: video(n, "t"), title: `動画 ${n}です`, channel, duration });
    const listing = (entries: object[]) => saying({ title: "List", entries });
    const find = async () => { const { entries = [], state } = await youtubePlaylist.poll(c, { ...context, rules: [{ action: "assume", language: "ja", scope: "series", value: "Known" }] }); c.state = { ...c.state, ...state }; return entries.map(({ entry: e }) => [e.media_ref!.youtube, e.status, e.series, e.occurred_at.getTime()]); };
    await listing([]);
    await find();
    answer = () => new Response(refusing("LOGIN_REQUIRED", "Sign in to confirm you're not a bot"));
    asked = 0;
    await listing([one(1, "New"), one(2, "New"), one(3, "Known"), one(4, "New", null)]);
    // What somebody said about the channel is enough, and the first refusal is enough for one look.
    assert.deepEqual((await find()).map((e) => e.slice(0, 3)), [[video(3, "t"), "logged", "Known"]]);
    assert.equal(asked, 1);
    assert.deepEqual(Object.keys(c.state.waiting as object), [video(1, "t"), video(2, "t"), video(4, "t")]);
    const first = Date.now() - 3 * 3600_000;
    c.state.waiting = Object.fromEntries(Object.keys(c.state.waiting as object).map((id) => [id, new Date(first).toISOString()]));
    // Asked about in History, at the time it was saved. One without a length has to wait.
    assert.deepEqual(await find(), [[video(1, "t"), "review", "New", first], [video(2, "t"), "review", "New", first]]);
    assert.deepEqual(Object.keys(c.state.waiting as object), [video(4, "t")]);
    answer = (id) => new Response(page(id, 600));
    assert.deepEqual(await find(), [[video(4, "t"), "logged", "Ch", first]]);
  });

  it("is read from Google's API with a key, and from its page when that does not answer", async () => {
    const list = `PL${"u".repeat(16)}`, ids = Array.from({ length: 60 }, (_, i) => video(i + 1, "u")), questions: string[] = [], { warn } = console, warned: string[] = [];
    let status = 200;
    const outside = globalThis.fetch;
    process.env.YOUTUBE_API_KEY = "secret-key";
    console.warn = (text: string) => void warned.push(text);
    globalThis.fetch = (async (url: string) => {
      const { hostname, pathname, searchParams: about } = new URL(url), what = pathname.split("/").pop()!, from = Number(about.get("pageToken") ?? 0);
      assert.deepEqual([hostname, about.get("key")], ["www.googleapis.com", "secret-key"]);
      questions.push(what);
      if (status !== 200) return new Response("{}", { status });
      if (what === "playlists") return Response.json({ items: [{ snippet: { title: "Mine", channelTitle: "Me" } }] });
      if (what === "playlistItems") return Response.json({ items: ids.slice(from, from + 50).map((id) => ({ snippet: { title: `T ${id}`, channelTitle: "Me", videoOwnerChannelTitle: "Ch" }, contentDetails: { videoId: id } })), ...(from + 50 < ids.length && { nextPageToken: String(from + 50) }) });
      return Response.json({ items: about.get("id")!.split(",").slice(1).map((id) => ({ id, contentDetails: { duration: "PT10M1S" } })) });
    }) as typeof fetch;
    try {
      assert.equal(await programs(async () => {
        const found = await lookupPlaylist(list, { maxAge: 0 });
        assert.deepEqual([found.title, found.channel, found.videos.map((v) => v.id)], ["Mine", "Me", ids]);
        // The API leaves out the length of one that is gone.
        assert.deepEqual(found.videos.slice(0, 2), [{ id: ids[0], title: `T ${ids[0]}`, channel: "Ch", seconds: null }, { id: ids[1], title: `T ${ids[1]}`, channel: "Ch", seconds: 601 }]);
        assert.equal((await lookupPlaylist(list, { most: 3, maxAge: 0 })).videos.length, 3);
      }), 0);
      assert.deepEqual(questions, ["playlists", "playlistItems", "playlistItems", "videos", "videos", "playlists", "playlistItems", "videos"]);
      status = 403;
      await holding([video(1, "u")]);
      assert.equal(await programs(async () => assert.equal((await lookupPlaylist(list, { maxAge: 0 })).title, "List")), 1);
      assert.ok(warned.length === 1 && !warned[0]!.includes("secret-key"), warned.join());
    } finally {
      delete process.env.YOUTUBE_API_KEY;
      globalThis.fetch = outside;
      console.warn = warn;
    }
  });

  it("waits for a live stream to end, since it has no length before", async () => {
    const c = following("e");
    await holding([]);
    await look(c);
    await holding([video(1, "e"), video(2, "e")]);
    answer = (id) => new Response(page(id, id === video(1, "e") ? 0 : 600));
    assert.deepEqual(await look(c), [video(2, "e")]);
    assert.ok(!(c.state.seen as string[]).includes(video(1, "e")));
  });

  it("asks again by itself when YouTube fails to answer, but not when it asks for fewer questions", async () => {
    const times = async (failing: () => Response, id: string) => {
      asked = 0;
      answer = (v) => (asked < 3 ? failing() : new Response(page(v, 600)));
      const video = await lookupVideo(id).catch(() => "refused");
      return [asked, typeof video === "string" ? video : video?.seconds];
    };
    assert.deepEqual(await times(() => new Response("", { status: 503 }), video(1, "g")), [3, 600]);
    assert.deepEqual(await times(() => { throw new DOMException("The operation timed out.", "TimeoutError"); }, video(2, "g")), [3, 600]);
    assert.deepEqual(await times(() => new Response("", { status: 429 }), video(3, "g")), [1, "refused"]);
  });

  it("does not ask about a private video again with every look", async () => {
    answer = () => new Response(refusing("LOGIN_REQUIRED", "This is a private video."));
    asked = 0;
    for (let i = 0; i < 3; i++) assert.equal(await lookupVideo(video(1, "f")), null);
    assert.equal(asked, 1);
  });

  it("keeps what YouTube said about a video for as long as it stays true", async () => {
    const days = async (n: number) => Number((await query<{ days: number }>("SELECT extract(epoch FROM until - now()) / 86400 AS days FROM youtube_answers WHERE key = $1", [`video:${video(n, "h")}`]))[0]?.days).toFixed(2);
    answer = (id) => new Response(page(id, id === video(3, "h") ? 0 : 600, "A title", id === video(2, "h") ? [] : ["ja"]));
    asked = 0;
    for (let i = 0; i < 3; i++) for (const n of [1, 2, 3]) assert.equal((await lookupVideo(video(n, "h")))?.title, "A title");
    assert.equal(asked, 3);
    assert.deepEqual([await days(1), await days(2), await days(3)], ["30.00", "1.00", "0.01"]);

    await query("UPDATE youtube_answers SET until = now() WHERE key = $1", [`video:${video(1, "h")}`]);
    await forgetOld();
    answer = (id) => new Response(page(id, 600, "Another title"));
    assert.deepEqual([(await lookupVideo(video(1, "h")))?.title, (await lookupVideo(video(2, "h")))?.title], ["Another title", "A title"]);
    // Two pages at once are one question.
    asked = 0;
    await Promise.all([lookupVideo(video(4, "h")), lookupVideo(video(4, "h"))]);
    assert.equal(asked, 1);
  });

  it("still answers with a title the database refuses", async () => {
    const { warn } = console;
    console.warn = () => {};
    answer = (id) => new Response(page(id, 600, "cut \ud83d"));
    assert.equal((await lookupVideo(video(1, "i")))?.seconds, 600);
    console.warn = warn;
  });

  it("leaves YouTube alone for a while when it refuses to talk about a video that plays, but not when somebody opens it", async () => {
    answer = () => new Response("", { status: 429 });
    asked = 0;
    for (let i = 0; i < 3; i++) await assert.rejects(lookupPlaying(video(1, "j")), /YouTube/);
    assert.equal(asked, 1);
    await assert.rejects(lookupVideo(video(1, "j")), /YouTube/);
    await assert.rejects(lookupPlaying(video(1, "j")), /YouTube/);
    assert.equal(asked, 2);
    answer = () => Response.json({ title: "Named", author_name: "Ch" });
    for (let i = 0; i < 3; i++) assert.equal((await namedVideo(video(1, "j")))?.title, "Named");
    assert.equal(asked, 3);
    answer = (id) => new Response(page(id, 600));
    await lookupVideo(video(1, "j"));
    assert.equal((await lookupPlaying(video(1, "j")))?.seconds, 600);
  });

  describe("that somebody opens", () => {
    const refuses = () => writeFile(join(folder, "yt-dlp"), `#!/bin/sh\necho x >> ${folder}/programs\necho "ERROR: [youtube] x: Sign in to confirm you're not a bot" >&2\nexit 1\n`, { mode: 0o755 });
    const details = { title: "A song", channel: "Ch", duration: 200, categories: ["Music"], automatic_captions: { "ja-orig": [{ ext: "json3", url: "https://captions.test/" }] } };
    const outside = (id: string) => (id ? new Response("", { status: 500 }) : Response.json({ title: "Named", author_name: "Ch", events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "動画" }] }] }));
    let user: import("../lib/auth").User;
    before(async () => { user = (await auth.userForApiToken(await auth.createApiToken(userId, "Test")))!; });

    it("shows its name at once, and asks one time for the rest, its transcript, and what counts the time", async () => {
      const id = video(1, "p");
      answer = outside;
      await saying(details);
      asked = 0;
      assert.equal(await programs(async () => {
        const { video } = await openVideo(user, id);
        assert.deepEqual([video!.title, video!.guessed, asked], ["Named", true, 1]);
      }), 0);
      assert.equal(await programs(async () => {
        const [{ video }, playing, transcript] = await Promise.all([aboutVideo(user, id), lookupPlaying(id), youtubeTranscript(id, "ja")]);
        assert.deepEqual([video!.title, video!.language, video!.music, video!.seconds, video!.guessed, playing!.seconds, transcript!.lines.length], ["A song", "ja", true, 200, undefined, 200, 1]);
      }), 1);
      // Its name and its captions, and never its page.
      assert.equal(asked, 2);
      assert.deepEqual([(await openVideo(user, id)).video!.title, asked], ["A song", 2]);
    });

    it("reads its page when it has no name, or nothing else can be learned", async () => {
      answer = (v) => (v ? new Response(page(v, 600, "A page")) : new Response("", { status: 401 }));
      assert.deepEqual(await openVideo(user, video(2, "p")).then(({ video, refused }) => [video!.title, video!.guessed, refused]), ["A page", undefined, false]);
      await writeFile(join(folder, "yt-dlp"), "#!/bin/sh\necho 'ERROR: [youtube] x: Premieres in 2 hours' >&2\nexit 1\n", { mode: 0o755 });
      assert.equal((await aboutVideo(user, video(3, "p"))).video!.title, "A page");
      await saying(null);
      assert.equal((await aboutVideo(user, video(7, "p"))).video!.title, "A page");
      answer = () => new Response(refusing("LOGIN_REQUIRED", "This is a private video."));
      assert.deepEqual(await openVideo(user, video(4, "p")), { video: null, refused: false });
    });

    it("asks a second time after a refusal, then leaves it alone, and learns the rest once YouTube answers", async () => {
      const id = video(5, "p"), { warn } = console, pauses: number[] = [], wait = globalThis.setTimeout;
      const settled = () => new Promise((r) => wait(r, 100));
      console.warn = () => {};
      answer = outside;
      await refuses();
      mock.timers.enable({ apis: ["Date"], now: Date.now() });
      // Only the pause before the second try is skipped. The database has timers of its own.
      mock.method(globalThis, "setTimeout", ((work: () => void, ms: number) => {
        const pause = ms >= 10_000 && ms < 20_000;
        if (pause) pauses.push(ms);
        return wait(work, pause ? 0 : ms);
      }) as typeof setTimeout);
      try {
        assert.equal(await programs(async () => {
          const [{ video }] = await Promise.all([aboutVideo(user, id), assert.rejects(youtubeTranscript(id, "ja"), /bot/)]);
          assert.equal(video!.title, "Named");
        }), 2);
        assert.equal(pauses.length, 1);
        asked = 0;
        assert.equal(await programs(async () => {
          await assert.rejects(videoInfo(id), /bot/);
          await assert.rejects(lookupPlaying(id), /bot/);
          assert.equal((await openVideo(user, id)).video!.guessed, true);
        }), 0);
        assert.equal(asked, 0);
        // Its two tries in a row are used up.
        mock.timers.tick(61_000);
        assert.equal(await programs(() => assert.rejects(videoInfo(id), /bot/)), 1);
        mock.timers.tick(61_000);
        await saying(details);
        await videoInfo(id);
        await settled();
        assert.equal((await knownVideo(id))!.answer!.title, "A song");
        assert.equal((await lookupPlaying(id))!.seconds, 200);
        assert.equal(asked, 0);
        // Nobody waits for this one.
        await refuses();
        assert.equal(await programs(() => assert.rejects(youtubeTranscript(video(6, "p"), "ja", false), /bot/)), 1);
      } finally {
        mock.timers.reset();
        mock.restoreAll();
        console.warn = warn;
      }
    });
  });

  it("shows a playlist from what following it found, and follows it with a new look each time", async () => {
    const c = following("m"), id = `PL${"m".repeat(16)}`;
    const shown = async () => (await youtubeList(id)).videos.map((v) => v.id);
    await holding([video(1, "m")]);
    assert.equal(await programs(() => look(c)), 1);
    assert.equal(await programs(async () => { for (let i = 0; i < 3; i++) assert.deepEqual(await shown(), [video(1, "m")]); }), 0);
    await holding([video(1, "m"), video(2, "m")]);
    answer = (v) => new Response(page(v, 600));
    assert.equal(await programs(async () => assert.deepEqual(await look(c), [video(2, "m")])), 1);
    assert.deepEqual(await shown(), [video(1, "m"), video(2, "m")]);
    await query("UPDATE youtube_answers SET asked_at = asked_at - interval '16 minutes' WHERE key LIKE 'playlist:%'");
    await holding([video(3, "m")]);
    assert.equal(await programs(async () => { for (let i = 0; i < 3; i++) assert.deepEqual(await shown(), [video(3, "m")]); }), 1);
  });

  it("does not look for a transcript again right after there was none", async () => {
    await saying({ subtitles: {} });
    const look = () => youtubeTranscript(video(1, "n"), "ja");
    assert.equal(await programs(async () => { for (let i = 0; i < 3; i++) assert.equal(await look(), null); }), 1);
    assert.equal((await query("SELECT 1 FROM youtube_answers WHERE key = $1 AND until < now() + interval '61 minutes'", [`no-transcript:${video(1, "n")}:ja`])).length, 1);
  });

  it("has the sound of a video at hand after a restart", async () => {
    process.env.EXPERIMENTAL_YOUTUBE_BACKGROUND = "true";
    try {
      const sound = { head: 10, pieces: [{ offset: 10, size: 5, seconds: 10 }, { offset: 15, size: 5, seconds: 4 }], url: "https://sound.test/", headers: {}, until: Date.now() + 3600_000 };
      await query("INSERT INTO youtube_answers (key, answer, until) VALUES ($1, $2, now() + interval '1 hour')", [`sound:${video(1, "o")}:ja`, JSON.stringify(sound)]);
      assert.equal(await programs(async () => {
        assert.deepEqual(await prepareSound(video(1, "o"), "ja"), { ready: true });
        assert.match(await (await soundPlaylist(video(1, "o"), "ja", 12)).text(), /TIME-OFFSET=12\.00[\s\S]*#EXTINF:10\.000,[\s\S]*#EXTINF:4\.000,/);
      }), 0);
    } finally {
      delete process.env.EXPERIMENTAL_YOUTUBE_BACKGROUND;
    }
  });
});
