import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import type { User } from "../lib/auth";
import { available, finish, standInFor } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const { decrypt, encrypt } = await import("../lib/crypto");
const { whereSaid } = await import("../lib/said");
const { jump, pasteLyrics, resetLyrics, shiftLyrics, songById, songLyrics, songNow, songPlaying, videoTranscript } = await import("../lib/songs");
const { spotify } = await import("../lib/sources/spotify");
const { prepareVocabulary, vocabulary } = await import("../lib/vocabulary");
const { wantWatched } = await import("../lib/wanted");

type Answer = { status?: number; json?: unknown };

// Every line in here was made up for these tests. No real lyrics belong in this repository.
const LINES = ["朝の駅で電車を待っている", "冷たい風が頬をなでる", "小さなかばんに本を一冊"];
const synced = LINES.map((text, i) => `[00:${10 + i * 5}.00] ${text}`).join("\n");
const id = (n: number) => `Song${n}`.padEnd(22, "0");
const track = (n: number, name = "朝の駅", over: object = {}) => ({ type: "track", id: id(n), name, duration_ms: 60_000, artists: [{ id: "a", name: "みずいろバンド" }], album: { name: "Album", images: [640, 300, 64].map((width) => ({ url: `https://i.scdn.co/image/${width}`, width })) }, ...over });
const record = (over: object = {}) => ({ trackName: "朝の駅", artistName: "みずいろバンド", duration: 60, plainLyrics: LINES.join("\n"), syncedLyrics: synced, ...over });
const SCOPES = "user-read-currently-playing user-modify-playback-state";

describe("following a song on Spotify", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const realFetch = globalThis.fetch, path = process.env.PATH;
  let restore = () => {}, folder = "", people = 0;
  let asked: string[] = [];
  let spotifySays: (path: string, req: IncomingMessage) => Answer = () => ({ status: 204 });
  let shared: object[] | Answer = [];
  let scope = SCOPES;

  /** Somebody new each time, since what Spotify said about waiting is remembered for each person. */
  const somebody = async (connected = true) => {
    const user = (await query<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id", [`listener${++people}`]))[0]!.id;
    await query("INSERT INTO user_languages (user_id, language) VALUES ($1, 'ja')", [user]);
    if (connected) await query("INSERT INTO connections (user_id, type, name, config, secret) VALUES ($1, 'spotify', 'Spotify', '{\"clientId\": \"id\"}', $2)", [user, encrypt(JSON.stringify({ clientSecret: "shh", refreshToken: "r1" }))]);
    return user;
  };
  /** As the server knows whoever is signed in. */
  const learner = (id: string, ...languages: string[]) => ({ id, languages: languages.map((language) => ({ language })) }) as unknown as User;
  const toLrclib = () => asked.filter((a) => a.includes("lrclib.net"));

  before(async () => {
    await ready();
    folder = await mkdtemp(join(tmpdir(), "zuke-"));
    process.env.PATH = `${folder}:${path}`;
    restore = await standInFor((host, path, req) => {
      asked.push(`${req.method} ${host}${path}`);
      if (path === "/api/token") return { json: { access_token: `a${asked.length}`, expires_in: 3600, scope } };
      if (host === "lrclib.net") return path.startsWith("/api/get") ? { status: 404, json: {} } : Array.isArray(shared) ? { json: shared } : shared;
      return spotifySays(path, req);
    });
  });
  beforeEach(() => { asked = []; shared = []; scope = SCOPES; spotifySays = () => ({ status: 204 }); });
  after(async () => { restore(); globalThis.fetch = realFetch; process.env.PATH = path; await rm(folder, { recursive: true, force: true }); await finish(() => pool().end()); });

  it("knows what plays and how far it is", async () => {
    const user = await somebody();
    assert.deepEqual(await songNow(user), { song: null, playing: false, position: 0, jumps: true });
    spotifySays = () => ({ json: { is_playing: true, progress_ms: 12_000, item: track(1) } });
    const now = await songNow(user);
    assert.deepEqual([now.song, now.playing, now.trouble], [{ id: id(1), title: "朝の駅", artist: "みずいろバンド", seconds: 60, cover: "https://i.scdn.co/image/300" }, true, undefined]);
    assert.ok(now.position >= 12 && now.position < 13, `${now.position}`);
    spotifySays = () => ({ json: { is_playing: false, progress_ms: 12_000, item: track(1) } });
    assert.deepEqual([(await songNow(user)).playing, (await songNow(user)).position], [false, 12]);
    // A podcast has no lyrics, and a file from somebody's own disk has no id.
    spotifySays = () => ({ json: { is_playing: true, progress_ms: 1, item: { type: "episode", id: "e", name: "x", show: { id: "s", name: "y" } } } });
    assert.deepEqual([(await songNow(user)).song, (await songNow(user)).playing], [null, false]);
    spotifySays = () => ({ json: { is_playing: true, progress_ms: 1, item: track(1, "x", { id: null }) } });
    assert.equal((await songNow(user)).song, null);
  });

  it("says what is in the way, and leaves Spotify alone when it is asked to", async () => {
    assert.equal((await songNow(await somebody(false))).trouble, "no-spotify");
    const user = await somebody();
    let taken = 0;
    // A token can be taken back before its time is up, and one more try with a new one settles it.
    spotifySays = () => (taken++ ? { json: { is_playing: true, progress_ms: 0, item: track(1) } } : { status: 401 });
    assert.equal((await songNow(user)).song?.id, id(1));
    assert.equal(asked.filter((a) => a.includes("/api/token")).length, 2);
    spotifySays = () => ({ status: 403 });
    assert.equal((await songNow(user)).trouble, "refused");
    spotifySays = () => ({ status: 502 });
    assert.equal((await songNow(user)).trouble, "silent");
    spotifySays = () => ({ status: 429 });
    asked = [];
    assert.deepEqual([(await songNow(user)).trouble, (await songNow(user)).trouble, asked.length], ["busy", "busy", 1]);
  });

  it("goes to a line only where Spotify allowed it", async () => {
    const user = await somebody();
    await jump(user, 21.5);
    assert.ok(asked.includes("PUT api.spotify.com/v1/me/player/seek?position_ms=21500"));
    for (const to of [-1, "5", Number.NaN]) await assert.rejects(jump(user, to), /not a moment/);
    await assert.rejects(jump(await somebody(false), 5), /not connected/);
    spotifySays = () => ({ status: 403 });
    await assert.rejects(jump(user, 5), /Premium/);
    scope = "user-read-currently-playing";
    assert.equal((await songNow(await somebody())).jumps, false);
  });

  it("offers the song the worker saw last, unless it is one nobody here learns from", async () => {
    const user = await somebody();
    const [row] = await query<{ id: string; secret: string }>("SELECT id, secret FROM connections WHERE user_id = $1", [user]);
    const poll = async (item: object | null, playing = true) => {
      spotifySays = () => (item ? { json: { is_playing: playing, progress_ms: 0, item } } : { status: 204 });
      const { state } = await spotify.poll({ id: row!.id, user_id: user, type: "spotify", name: "Spotify", config: { clientId: "id" }, secret: decrypt(row!.secret), state: {}, allow_private: false, created_at: new Date() }, { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 });
      await query("UPDATE connections SET state = $2, last_ok_at = now() WHERE id = $1", [row!.id, JSON.stringify(state)]);
      return (await songPlaying(user))?.id ?? null;
    };
    assert.equal(await poll(track(1)), id(1));
    assert.equal(await poll(track(1), false), null, "paused");
    assert.equal(await poll(track(2, "Morning", { artists: [{ id: "b", name: "Somebody" }], external_ids: { isrc: "USABC2600001" } })), null, "a song from elsewhere");
    assert.equal(await poll(track(3, "Morning", { artists: [{ id: "b", name: "Somebody" }] })), id(3), "one that nothing is known about");
    assert.equal(await poll(null), null);
    await poll(track(1));
    await query("UPDATE connections SET last_ok_at = now() - interval '5 minutes' WHERE id = $1", [row!.id]);
    assert.equal(await songPlaying(user), null, "over by now");
  });

  it("looks for lyrics once, whether there are any or not", async () => {
    const user = await somebody();
    spotifySays = (path) => (path.startsWith("/v1/tracks/") ? { json: track(Number(/Song(\d)/.exec(path)![1])) } : { status: 204 });
    shared = [record({ duration: 90 }), record()];
    const found = await songLyrics(user, id(4));
    assert.deepEqual([found.language, found.transcript!.origin, found.transcript!.lines.map((l) => [l.start, l.text])], ["ja", "LRCLIB", LINES.map((text, i) => [10 + i * 5, text])]);
    assert.equal(toLrclib().length, 1);
    await songLyrics(await somebody(false), id(4));
    assert.equal(toLrclib().length, 1, "kept for everybody");

    shared = [];
    assert.deepEqual(await songLyrics(user, id(5)), { language: "ja", transcript: null });
    const tries = toLrclib().length;
    await songLyrics(user, id(5));
    assert.equal(toLrclib().length, tries);
    await query("DELETE FROM missing_lyrics");
    shared = [record()];
    assert.equal((await songLyrics(user, id(5))).transcript!.lines.length, 3, "shared since");

    await assert.rejects(songLyrics(user, "../me"), /not a song/);
    await assert.rejects(songLyrics(await somebody(false), id(6)), /has to be connected/);
  });

  it("moves lyrics in time, but never the subtitles of a video", async () => {
    const user = await somebody();
    spotifySays = () => ({ json: track(7) });
    shared = [record()];
    await songLyrics(user, id(7));
    await shiftLyrics({ song: id(7) }, "ja", 1.5);
    assert.equal((await songLyrics(user, id(7))).transcript!.shift, 1.5);
    await query("INSERT INTO transcripts (media_key, language, automatic, lines) VALUES ('youtube:ooooooooooo:ja', 'ja', false, '[]')");
    await shiftLyrics({ video: "ooooooooooo" }, "ja", 3);
    assert.equal((await query<{ shift: number }>("SELECT shift FROM transcripts WHERE media_key = 'youtube:ooooooooooo:ja'"))[0]!.shift, 0);
    await assert.rejects(shiftLyrics({ song: id(7) }, "ja", 4000), /too far/);
  });

  it("opens a song from History after Spotify was removed, and finds its words elsewhere", async () => {
    const user = await somebody(false);
    assert.equal(await songById(user, id(8)), null);
    const log = (n: number, title: string) => query("INSERT INTO entries (user_id, category, title, series, source, library, occurred_at, seconds, language, media_ref) VALUES ($1, 'listening', $2, 'みずいろバンド', 'spotify', 'Spotify (Music)', now(), 60, 'ja', $3)", [user, title, JSON.stringify({ spotify: id(n) })]);
    await log(8, "朝の駅");
    await log(9, "紙の舟");
    assert.deepEqual(await songById(user, id(8)), { id: id(8), title: "朝の駅", artist: "みずいろバンド", seconds: 0, cover: null });
    assert.equal(await songById(await somebody(false), id(8)), null, "somebody else's history");
    await wantWatched();
    assert.deepEqual([await query("SELECT 1 FROM wanted_transcripts"), toLrclib()], [[], []], "nobody is told what was heard");

    await query("INSERT INTO dictionary_versions (language, version, loaded_at) VALUES ('ja', '1', now())");
    await query("INSERT INTO dictionary_entries (id, common, data) VALUES (1, true, $1)", [JSON.stringify({ kanji: ["風"], kana: ["かぜ"], senses: [{ pos: ["n"], notes: [], glosses: ["wind"] }] })]);
    await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ('風', 1), ('かぜ', 1)");
    for (const [n, lines] of [[8, [{ start: 10, end: 15, text: LINES[1] }]], [9, [{ start: 0, end: 0, text: "雨" }, { start: 0, end: 0, text: "風が吹いた" }]]] as const) {
      await query("INSERT INTO transcripts (media_key, language, automatic, lines, origin) VALUES ($1, 'ja', false, $2, 'LRCLIB')", [`spotify:${id(n)}:ja`, JSON.stringify(lines)]);
      await prepareVocabulary(`spotify:${id(n)}:ja`);
    }
    const [word] = await query<{ id: string }>("INSERT INTO saved_words (user_id, language, word, reading, sentence) VALUES ($1, 'ja', '風', 'かぜ', '') RETURNING id", [user]);
    assert.deepEqual((await whereSaid(user, word!.id))!.videos.map((v) => [v.url, v.timeless ?? false, v.lines.map((l) => l.at)]).sort(), [[`/watch?s=${id(8)}`, false, [10]], [`/watch?s=${id(9)}`, true, [1]]]);
  });

  it("gives a music video lyrics in place of automatic captions, but never of written ones", async () => {
    const video = { music: "mmmmmmmmmmm", talk: "ttttttttttt", written: "wwwwwwwwwww", longer: "lllllllllll" };
    const page = (id: string, category: string, seconds: number) => `<script>var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails: { videoId: id, title: "みずいろバンド「朝の駅」Music Video", author: "みずいろバンド", lengthSeconds: String(seconds) }, microformat: { playerMicroformatRenderer: { category } } })};</script>`;
    globalThis.fetch = async (url) => {
      const at = new URL(String(url));
      if (at.pathname === "/captions") return Response.json({ events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "字幕" }] }] });
      const id = at.searchParams.get("v")!;
      return new Response(page(id, id === video.talk ? "Education" : "Music", id === video.longer ? 95 : 60));
    };
    const captions = (kind: string) => writeFile(join(folder, "yt-dlp"), `#!/bin/sh\necho '${JSON.stringify({ [kind]: { "ja-orig": [{ ext: "json3", url: "https://www.youtube.com/captions" }], ja: [{ ext: "json3", url: "https://www.youtube.com/captions" }] } })}'\n`, { mode: 0o755 });
    shared = [record()];
    await captions("automatic_captions");
    const read = async (id: string) => { const t = await videoTranscript(id, "ja"); return [t!.origin ?? null, t!.automatic, t!.lines.length]; };
    assert.deepEqual(await read(video.music), ["LRCLIB", false, 3]);
    assert.deepEqual(await read(video.music), ["LRCLIB", false, 3]);
    assert.equal(toLrclib().length, 1);
    assert.deepEqual(await read(video.talk), [null, true, 1]);
    assert.deepEqual(await read(video.longer), [null, true, 1]);
    asked = [];
    await read(video.longer);
    assert.deepEqual(toLrclib(), []);
    await captions("subtitles");
    assert.deepEqual(await read(video.written), [null, false, 1]);
    assert.deepEqual(toLrclib(), []);
  });

  it("takes pasted lyrics in place of any others, for everybody, until somebody takes them away", async () => {
    const user = await somebody(), me = learner(user, "ja"), song = { song: id(3) };
    const other = ["紙の舟を川に浮かべた", "どこまで行くのか聞いてみた"], lines = async (who = user) => (await songLyrics(who, id(3))).transcript?.lines.map((l) => [l.start, l.text]) ?? null;
    spotifySays = () => ({ json: track(3) });
    assert.equal(await lines(), null);
    const pasted = await pasteLyrics(me, song, "ja", synced);
    assert.deepEqual([pasted.origin, pasted.picked, pasted.automatic, pasted.lines.length], ["Pasted", true, false, 3]);
    assert.deepEqual(await lines(await somebody(false)), LINES.map((text, i) => [10 + i * 5, text]));

    await shiftLyrics(song, "ja", 2);
    assert.equal((await songLyrics(user, id(3))).transcript!.shift, 2);
    const words = async () => (await vocabulary(user, { song: id(3) }))!.map((w) => w.word);
    assert.deepEqual(await words(), ["風"]);
    // Refused, so the ones before stay.
    await assert.rejects(pasteLyrics(me, song, "ja", "asa no eki de densha wo matteiru\ntsumetai kaze ga hoho wo naderu"), { message: "That text is not written in Japanese." });
    assert.equal((await lines())!.length, 3);
    await pasteLyrics(me, song, "ja", `[Chorus]\n${other.join("\n")}`);
    assert.deepEqual(await lines(), other.map((text) => [0, text]));
    assert.equal((await songLyrics(user, id(3))).transcript!.shift, 0, "moved for the text before");
    assert.deepEqual(await words(), []);

    // Nothing was found for this song a moment ago, so nobody is asked again.
    asked = [];
    assert.deepEqual([await resetLyrics(me, song, "ja"), toLrclib()], [{ language: "ja", transcript: null }, []]);
    await query("DELETE FROM missing_lyrics");
    shared = [record()];
    await lines();
    await pasteLyrics(me, song, "ja", other.join("\n"));
    assert.deepEqual((await resetLyrics(me, song, "ja")).transcript!.origin, "LRCLIB");
    await resetLyrics(me, song, "ja");
    assert.equal((await lines())!.length, 3, "what LRCLIB has cannot be taken away");
    for (const of of [{ song: "../me" }, { video: "x" }]) {
      await assert.rejects(pasteLyrics(me, of, "ja", synced), /not a (song on Spotify|YouTube video)/);
      await assert.rejects(resetLyrics(me, of, "ja"), /not a (song on Spotify|YouTube video)/);
    }
  });

  it("lets go of pasted lyrics also where nothing else can be looked for", async () => {
    const user = await somebody(false), me = learner(user, "ja");
    await pasteLyrics(me, { song: "Unheard000000000000000" }, "ja", synced);
    const { transcript, problem } = await resetLyrics(me, { song: "Unheard000000000000000" }, "ja");
    assert.deepEqual([transcript, problem], [null, "Spotify has to be connected to look for the words of a song."]);
    assert.deepEqual(await query("SELECT 1 FROM transcripts WHERE media_key LIKE 'spotify:Unheard%'"), []);
  });

  it("keeps pasted lyrics in the language they are in, before those of a likelier one", async () => {
    const user = await somebody(), me = learner(user, "ja", "ko"), korean = "아침 역에서 기차를 기다린다\n차가운 바람이 뺨을 스친다";
    await query("INSERT INTO user_languages (user_id, language, position) VALUES ($1, 'ko', 1)", [user]);
    spotifySays = () => ({ json: track(33) });
    shared = [record()];
    assert.equal((await songLyrics(user, id(33))).language, "ja");
    assert.equal((await pasteLyrics(me, { song: id(33) }, "ja", korean)).language, "ko");
    const found = await songLyrics(user, id(33));
    assert.deepEqual([found.language, found.transcript!.origin], ["ko", "Pasted"]);
    assert.equal((await songLyrics(await somebody(), id(33))).language, "ja", "somebody who learns only Japanese");
    await assert.rejects(pasteLyrics(learner(user, "ja"), { song: id(33) }, "ja", korean), /not written in Japanese\.$/);
    // The likelier one again, once somebody pastes that later.
    await pasteLyrics(me, { song: id(33) }, "ko", synced);
    assert.equal((await songLyrics(user, id(33))).language, "ja");
    assert.deepEqual([(await resetLyrics(me, { song: id(33) }, "ja")).transcript!.origin, await query("SELECT 1 FROM transcripts WHERE origin = 'Pasted' AND media_key LIKE $1", [`spotify:${id(33)}:%`])], ["LRCLIB", []]);
  });

  it("takes lyrics for a video, but never over captions somebody wrote for it", async () => {
    const me = learner(await somebody(false), "ja", "ko"), video = { video: "ppppppppppp" }, read = () => videoTranscript(video.video, "ja", ["ja", "ko"]);
    await query("INSERT INTO transcripts (media_key, language, automatic, lines) VALUES ('youtube:ppppppppppp:ja', 'ja', true, '[]')");
    await pasteLyrics(me, video, "ja", LINES.join("\n"));
    assert.deepEqual([(await read())!.origin, (await read())!.automatic, (await read())!.lines[1]], ["Pasted", false, { start: 0, end: 0, text: LINES[1] }]);
    await pasteLyrics(me, video, "ja", synced);
    await shiftLyrics(video, "ja", 1);
    assert.deepEqual([(await read())!.shift, (await read())!.lines[0]!.start], [1, 10]);
    await pasteLyrics(me, video, "ja", "아침 역에서 기차를 기다린다\n차가운 바람이 뺨을 스친다");
    assert.equal((await read())!.language, "ko", "the language of the video was only a guess");
    // One in a language nobody here studies.
    assert.equal((await pasteLyrics(me, video, "es", "El tren llega tarde\nLlevo un libro en la bolsa")).language, "es");
    await query("INSERT INTO transcripts (media_key, language, automatic, lines) VALUES ('youtube:qqqqqqqqqqq:ja', 'ja', false, '[]')");
    await assert.rejects(pasteLyrics(me, { video: "qqqqqqqqqqq" }, "ja", synced), /subtitles of its own/);
  });

  // The last one, since it is all quiet from here on.
  it("asks LRCLIB nothing for a while once it wants fewer requests, and does not take that for an answer", async () => {
    const user = await somebody();
    spotifySays = (path) => ({ json: track(path.includes("Song1") ? 1 : 2) });
    shared = { status: 429 };
    for (const n of [1, 2]) await assert.rejects(songLyrics(user, id(n)), n === 1 ? /status 429/ : /too many requests/);
    assert.equal(toLrclib().length, 1);
    assert.deepEqual(await query("SELECT 1 FROM missing_lyrics WHERE media_key LIKE 'spotify:Song1%' OR media_key LIKE 'spotify:Song2%'"), []);
  });
});
