import assert from "node:assert/strict";
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { ankiConnect, available, finish, person, plainDecks, serve, standInFor } from "./helpers.mts";
import { ask } from "./ask.mts";

const { query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { encrypt } = await import("../lib/crypto");
const media = await import("../lib/media");
const { youtubeTranscript } = await import("../lib/transcripts");
const { recordWatching } = await import("../lib/player");
const { deleteEntry } = await import("../lib/entries");
const { AudioPending, audioOf, audioReply, fetchNextClip, readMoment } = await import("../lib/clips");
const { open } = await import("../lib/connections");
const { deliverSubtitles } = await import("../lib/sentSubtitles");
const { chooseAudio, deliverWords, listWords, removeWord, saveWord } = await import("../lib/words");
const { chooseAnime, likeness, seasonIn } = await import("../lib/anilist");
const { chooseEntries, findFiles } = await import("../lib/sources/jimaku");
const { chooseParts, numbersIn, subdl } = await import("../lib/sources/subdl");
type User = import("../lib/auth").User;

/** Uneven pauses, as in real talk. Regular ones would fit anywhere. The same numbers come out every run. */
function pauses(seed: number): number[] {
  const starts: number[] = [];
  for (let i = 0, t = 20; i < 120; i++) { seed = (seed * 1664525 + 1013904223) % 4294967296; starts.push(t += 2.6 + (seed / 4294967296) ** 3 * 14); }
  return starts;
}
const talking = pauses(1), otherEpisode = pauses(2);
const stamp = (t: number) => new Date(t * 1000).toISOString().slice(11, 23).replace(".", ",");
const srt = (starts: number[], text: string) => starts.map((t, i) => `${i + 1}\n${stamp(t)} --> ${stamp(t + 2.4)}\n${text}${i}\n`).join("\n");

describe("videos from a media server", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let user: User, stranger: User, plexId = "";
  const asked: string[] = [];
  const member = async (username: string, invite?: string) => {
    const id = await person(username, { invite });
    return { id, username, timezone: "UTC", day_start_hour: 0, languages: [{ language: "ja" }] } as unknown as User;
  };
  const item = {
    ratingKey: "7", type: "episode", title: "The Cafe", grandparentTitle: "Polar Bear Cafe", grandparentRatingKey: "1", parentIndex: 1, index: 3, duration: 760_000,
    Media: [{ bitrate: 4000, width: 1920, height: 1080, Part: [{ id: 5, key: "/library/parts/5/file.mp4", container: "mp4", Stream: [
      { id: 50, streamType: 1, codec: "h264" }, { id: 51, streamType: 2, languageCode: "eng", selected: true, displayTitle: "English" }, { id: 52, streamType: 3, codec: "srt", key: "/library/streams/52", languageCode: "eng", title: "Signs" }, { id: 53, streamType: 3, codec: "srt", key: "/library/streams/53", languageCode: "eng" },
    ] }] }],
  };

  type Beside = { id: number; streamType: number; codec?: string; key?: string; languageCode?: string; title?: string; selected?: boolean };
  const beside = item.Media[0]!.Part[0]!.Stream as Beside[], files: Record<string, string | Buffer> = {};
  let refuses = false;
  /** What the server says instead of starting a stream, such as 503 while it starts itself. */
  let instead = 0;

  before(async () => {
    await ready();
    user = await member("Watcher");
    stranger = await member("Stranger", await auth.createInvite(user.id, null));
    const url = await serve((req, res) => {
      asked.push(`${req.method} ${req.url}`);
      const send = (data: unknown) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ MediaContainer: data })); };
      const path = req.url!.split("?")[0];
      if (req.headers["x-plex-token"] !== "secret-token") { res.statusCode = 401; return res.end(); }
      if (path === "/library/metadata/7") return send({ Metadata: [item] });
      if (req.method === "POST" && path === "/library/metadata/7/subtitles") {
        if (refuses) { res.statusCode = 403; return res.end(); }
        const search = new URL(req.url!, url).searchParams, id = Math.max(...beside.map((s) => s.id)) + 1;
        const parts: Buffer[] = [];
        req.on("data", (part: Buffer) => parts.push(part)).on("end", () => {
          for (const s of beside) if (s.streamType === 3) s.selected = false;
          beside.push({ id, streamType: 3, codec: "srt", key: `/library/streams/${id}`, languageCode: "jpn", title: search.get("title")!.replace(".srt", ""), selected: true });
          files[id] = Buffer.concat(parts).toString("utf8");
          res.end();
        });
        return;
      }
      if (req.method === "PUT" && path === "/library/parts/5") { for (const s of beside) if (s.streamType === 3) s.selected = String(s.id) === new URL(req.url!, url).searchParams.get("subtitleStreamID"); return res.end(); }
      if (path?.startsWith("/library/streams/") && files[path.slice(17)]) {
        if (req.method === "DELETE") { delete files[path.slice(17)]; beside.splice(beside.findIndex((s) => String(s.id) === path.slice(17)), 1); return res.end(); }
        return res.end(files[path.slice(17)]);
      }
      if (path === "/library/metadata/1") return send({ Metadata: [{ ratingKey: "1", type: "show", title: "Polar Bear Cafe", originalTitle: "しろくまカフェ", Country: [{ tag: "Japan" }] }] });
      if (path === "/library/parts/5/file.mp4") { res.statusCode = 206; res.setHeader("Content-Range", "bytes 4-7/8"); return res.end(req.headers.range); }
      if (path === "/library/streams/52") return res.end(srt([30, 90], "SIGN"));
      if (path === "/library/streams/53") return res.end(srt(talking, "Hello "));
      if (path?.endsWith("/00001.ts")) return res.end(Buffer.from("a short piece"));
      if (path?.endsWith("/00002.ts")) { res.write(Buffer.alloc(60 * 1024 * 1024, 1)); res.write(Buffer.alloc(50 * 1024 * 1024, 2)); return res.end("end"); }
      if (path === "/accounts") return send({ Account: [{ id: 1, name: "owner" }] });
      if (path === "/video/:/transcode/universal/decision") return send({ generalDecisionCode: 1000 });
      if (path === "/video/:/transcode/universal/start.m3u8" && instead) { res.statusCode = instead; return res.end(); }
      if (path === "/video/:/transcode/universal/start.m3u8") return res.end("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nsession/a/base/index.m3u8\n");
      if (path?.endsWith("/base/index.m3u8")) return res.end("#EXTM3U\n#EXTINF:4,\n00000.ts\n");
      res.statusCode = path === "/library/sections" ? 200 : 404;
      res.end("{}");
    });
    const connect = (type: string, config: object) => query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, secret, allow_private) VALUES ($1, $2, $2, $3, $4, true) RETURNING id", [user.id, type, JSON.stringify(config), encrypt("secret-token")]);
    plexId = (await connect("plex", { url, account: "owner" }))[0]!.id;
    await connect("jimaku", {});
  });
  after(finish);

  it("fetches the audio of a sentence from YouTube in line, and only where that is turned on", async () => {
    const bin = await mkdtemp(path.join(tmpdir(), "zuke-ffmpeg-"));
    const { PATH } = process.env, { warn } = console;
    const script = async (name: string, code: string) => { await writeFile(path.join(bin, name), `#!${process.execPath}\nconst fs = require("node:fs"), a = process.argv.slice(2), at = (k) => a[a.indexOf(k) + 1], here = ${JSON.stringify(`${bin}/`)};\n${code}\n`); await chmod(path.join(bin, name), 0o755); };
    await script("yt-dlp", `
      const fail = (why) => { console.error("ERROR: [youtube] " + why); process.exit(1); };
      fs.appendFileSync(here + "asked", a.at(-1).slice(-11) + " ");
      if (fs.existsSync(here + "busy")) fail("x: HTTP Error 429: Too Many Requests");
      if (a.at(-1).endsWith("dubbedonly1")) fail("dubbedonly1: Requested format is not available. Use --list-formats");
      fs.writeFileSync(at("--output").replace("%(ext)s", "webm"), [at("--format"), at("--download-sections"), a.includes("--force-keyframes-at-cuts")].join("|"));`);
    await script("ffmpeg", `if (at("-i") === "pipe:0") process.stdin.pipe(process.stdout); else process.stdout.write([at("-protocol_whitelist"), at("-ss"), at("-t"), fs.readFileSync(at("-i"), "utf8")].join("|").padEnd(6000));`);
    process.env.PATH = `${bin}:${PATH}`;
    console.warn = () => {};
    const asked = async () => (await readFile(path.join(bin, "asked"), "utf8").catch(() => "")).split(" ").filter(Boolean);
    const folders = async () => (await readdir(tmpdir())).filter((f) => f.startsWith("zuke-clip-")).length;
    const left = await folders();
    const save = (word: string, youtube: string, start = 12.3) => saveWord(user.id, { language: "ja", word, sentence: "", heard_at: { youtube, start, end: start + 2.7 } });
    const cards: string[] = [];
    const url = await ankiConnect({
      deckNames: ["Zuke"], deckNamesAndIds: { Zuke: 5 }, getDeckStats: {}, multi: ({ actions }) => plainDecks(actions), modelNames: ["Zuke"], modelFieldNames: ["Word", "Picture"],
      addNote: ({ note }) => { cards.push(note.fields.Picture); return 9; }, "*": null,
    });
    let now = Date.now();
    try {
      const id = await save("音", "KGeaBQJ4P74");
      assert.equal(await audioOf(id), null);
      assert.deepEqual([await fetchNextClip(now), await asked()], [[], []]);

      process.env.EXPERIMENTAL_YOUTUBE_AUDIO = "true";
      const [row] = await query<Parameters<typeof open>[0]>("INSERT INTO connections (user_id, type, name, config, secret, allow_private) VALUES ($1, 'anki', 'Anki', $2, $3, true) RETURNING *", [user.id, JSON.stringify({ url, wordDeck: "Zuke" }), encrypt("key")]);
      await deliverWords(open(row!));
      // The card waits, and the site itself asks YouTube for nothing.
      assert.deepEqual([cards, await asked()], [[], []]);
      await assert.rejects(audioOf(id), AudioPending);
      assert.deepEqual(await fetchNextClip(now), [{ id, user_id: user.id }]);
      const file = "file|0.00|3.10|bestaudio[language^=?ja]|*12.30-15.40|true";
      assert.equal((await audioOf(id))!.toString().trimEnd(), file);
      await deliverWords(open(row!));
      assert.deepEqual(cards, [`[sound:zuke-${id}.mp3]`]);

      // Saving it on and off asks no more.
      for (let i = 0; i < 5; i++) { await removeWord(user.id, (await listWords(user.id))[0]!.id); assert.equal((await audioOf(await save("音", "KGeaBQJ4P74")))!.toString().trimEnd(), file); }
      for (let i = 0; i < 5; i++) { const gone = await save("次", "removed0001"); await assert.rejects(audioOf(gone), AudioPending); await removeWord(user.id, gone); }
      // Neither does one that goes without audio after all, or one in a deck that does.
      const without = await save("無", "without0001");
      await assert.rejects(audioOf(without), AudioPending);
      await chooseAudio(user.id, without, false);
      await query("INSERT INTO audio_decks VALUES ($1, '5', false)", [row!.id]);
      const silent = await save("黙", "without0002");
      await deliverWords(open(row!));
      assert.deepEqual(cards.slice(-2).map((c) => c.includes("sound:")), [false, false]);
      await removeWord(user.id, without);
      await removeWord(user.id, silent);
      assert.deepEqual(await fetchNextClip(now += 60_000), []);
      assert.deepEqual(await asked(), ["KGeaBQJ4P74"]);

      // One at a time, with a pause between two.
      const dubbed = await save("声", "dubbedonly1"), other = await save("青", "abcdefghijk");
      for (const word of [dubbed, other]) await assert.rejects(audioOf(word), AudioPending);
      assert.deepEqual((await fetchNextClip(now)).map((w) => w.id), [dubbed]);
      assert.deepEqual(await fetchNextClip(now + 14_000), []);
      assert.equal(await audioOf(dubbed), null);
      assert.equal((await listWords(user.id)).find((w) => w.id === dubbed)!.audio_error, "YouTube has no sound in that language for this video.");

      // Turned away: longer and longer pauses, until the card has waited long enough.
      await writeFile(path.join(bin, "busy"), "");
      const before = (await asked()).length, start = (now += 60_000);
      let freed: { id: string }[] = [];
      for (; !freed.length && now < start + 3600_000; now += 10_000) freed = await fetchNextClip(now);
      assert.deepEqual(freed.map((w) => w.id), [other]);
      assert.equal((await asked()).length - before, 4);
      assert.equal(await audioOf(other), null);
      await rm(path.join(bin, "busy"));

      // Never more than so many in an hour, however many are waiting.
      now += 7 * 3600_000;
      await query("DELETE FROM saved_words WHERE user_id = $1", [user.id]);
      for (let i = 0; i < 65; i++) await assert.rejects(audioOf(await save(`語${i}`, "abcdefghijk", 100 + i)), AudioPending);
      await query("UPDATE youtube_clips SET asked_at = $1 WHERE done_at IS NULL", [new Date(now)]);
      const until = now + 3500_000, already = (await asked()).length;
      const fetched = new Set<string>();
      for (; now < until; now += 15_000) for (const w of await fetchNextClip(now)) fetched.add(w.id);
      assert.equal((await asked()).length - already, 60);
      assert.equal(fetched.size, 65);

      assert.equal(await folders(), left);
      assert.equal(readMoment({ youtube: "--exec=touch", start: 1, end: 2 }), null);
    } finally {
      delete process.env.EXPERIMENTAL_YOUTUBE_AUDIO;
      process.env.PATH = PATH;
      console.warn = warn;
      await rm(bin, { recursive: true, force: true });
      await query("DELETE FROM saved_words WHERE user_id = $1", [user.id]);
      await query("DELETE FROM connections WHERE user_id = $1 AND type = 'anki'", [user.id]);
    }
  });

  it("cuts the audio of a saved sentence out of the file, once", async () => {
    const bin = await mkdtemp(path.join(tmpdir(), "zuke-ffmpeg-"));
    const { PATH } = process.env;
    // Says what it was asked for and what it read, in place of sound. The second pass gets that and hands it on.
    await writeFile(path.join(bin, "ffmpeg"), `#!${process.execPath}\nconst a = process.argv.slice(2), at = (k) => a[a.indexOf(k) + 1];\nif (at("-i") === "pipe:0") process.stdin.pipe(process.stdout); else fetch(at("-i"), { headers: { Range: "bytes=4-" } }).then(async (r) => { if (!r.ok) { console.error("refused"); process.exit(1); } process.stdout.write([at("-ss"), at("-t"), at("-map"), r.status, r.headers.get("content-range"), await r.text()].join("|").padEnd(6000)); });\n`);
    await chmod(path.join(bin, "ffmpeg"), 0o755);
    process.env.PATH = `${bin}:${PATH}`;
    try {
      const save = (word: string, heard_at: unknown) => saveWord(user.id, { language: "ja", word, sentence: "", heard_at });
      const id = await save("例", { connection: plexId, item: "7", audio: "51", start: 12.3, end: 15 });
      const first = await audioOf(id);
      assert.equal(first!.toString().trimEnd(), "12.30|3.10|0:a:0|206|bytes 4-7/8|bytes=4-");
      const reads = asked.length;
      assert.deepEqual(await audioOf(id), first);
      assert.equal(asked.length, reads);
      // The token stays with Zuke, and so does somebody else's word.
      assert.ok(!first!.toString().includes("secret-token"));
      assert.equal(await audioReply(stranger.id, id, null), null);
      const part = (await audioReply(user.id, id, "bytes=0-1"))!;
      assert.deepEqual([part.status, part.headers.get("content-range"), (await part.arrayBuffer()).byteLength], [206, "bytes 0-1/6000", 2]);
      // A video that is gone leaves a word without sound, and a reason.
      const gone = await save("無", { connection: plexId, item: "8", audio: null, start: 1, end: 2 });
      assert.equal(await audioOf(gone), null);
      const shown = (await listWords(user.id)).map((w) => [w.word, w.audio, Boolean(w.audio_error)]);
      assert.deepEqual(shown, [["無", false, true], ["例", true, false]]);
      assert.equal(await audioOf(await save("何", undefined)), null);
      await saveWord(user.id, { language: "ja", word: "音楽", sentence: "[音楽]", heard_at: { connection: plexId, item: "7", start: 1, end: 2 } });
      // Nobody says this, and the music itself is what belongs on the card.
      assert.equal((await query("SELECT id FROM saved_words WHERE word = '音楽' AND heard_at->>'item' = '7'")).length, 1);
      assert.equal(readMoment({ connection: plexId, item: "7", start: 5, end: 5 }), null);
      assert.equal(readMoment({ connection: plexId, item: "7", start: 5, end: 500 })!.end, 35);
    } finally {
      process.env.PATH = PATH;
      await rm(bin, { recursive: true });
      await query("DELETE FROM saved_words WHERE user_id = $1", [user.id]);
    }
  });

  it("finds, fits, and keeps shared subtitles for a video that has none in Japanese", async () => {
    const downloads: string[] = [];
    const restore = await standInFor((host, path) => {
      assert.equal(host, "jimaku.cc");
      if (path.startsWith("/api/entries/search")) return { json: path.includes("anime=true") ? [{ id: 2, name: "Shirokuma Cafe Season 2", english_name: "Polar Bear Cafe Season 2" }, { id: 1, name: "Shirokuma Cafe", english_name: "Polar Bear Café", japanese_name: "しろくまカフェ" }, { id: 9, name: "Bear Hunters" }] : [] };
      if (path === "/api/entries/1/files?episode=3") return { json: [{ name: "cafe 03.zip", url: "https://jimaku.cc/a.zip" }, { name: "cafe.13.srt", url: "https://jimaku.cc/wrong.srt" }, { name: "cafe.03.srt", url: "https://jimaku.cc/right.srt" }] };
      if (path.startsWith("/api/entries/2/files")) return { json: [] };
      downloads.push(path);
      // The right file starts 12 seconds late. The wrong one is another episode.
      return { text: path === "/right.srt" ? srt(talking.map((t) => t + 12), "こんにちは") : srt(otherEpisode, "ちがう") };
    });
    try {
      const found = await media.mediaTranscript(user, plexId, "7", "ja");
      assert.deepEqual([found?.origin, found?.picked], ["cafe.03.srt", false]);
      assert.ok(Math.abs(found!.lines[50]!.start - talking[50]!) < 0.2, `line 50 is at ${found!.lines[50]!.start}, not ${talking[50]}`);
      assert.deepEqual(downloads, ["/wrong.srt", "/right.srt"]);
      await media.shiftSubtitles(user, plexId, "7", "ja", 1.5);
      const again = await media.mediaTranscript(user, plexId, "7", "ja");
      assert.deepEqual([again?.shift, again?.origin, downloads.length], [1.5, "cafe.03.srt", 2]);
      assert.deepEqual((await media.subtitleChoices(user, plexId, "7", "ja"))?.map((c) => [c.type, c.files.length, c.error]), [["jimaku", 2, null]]);
      assert.deepEqual([await media.subtitleChoices(user, plexId, "7", "ko"), await media.subtitleChoices(user, plexId, "7", "la")], [[], null]);
      await assert.rejects(media.applySubtitles(user, plexId, "7", "ja", { name: "x", url: "https://example.com/x.srt" }), /not from a connected/);
    } finally {
      restore();
    }
  });

  it("asks for shared subtitles by the number of the season, and by name where that is not known", async () => {
    const connection = { id: "1", user_id: "1", type: "jimaku", name: "Jimaku", config: {}, secret: "key", state: {}, allow_private: false };
    const about = { names: ["Coffee House!!"], season: 2, episode: 3, aired: "2011-10-15" };
    const second = { id: 77, format: "TV", episodes: 13, startDate: { year: 2011, month: 10, day: 1 }, endDate: { year: 2011, month: 12, day: 25 }, title: { romaji: "KISSATEN'!!", english: "Coffee House!!2", native: null }, synonyms: [] };
    let known = [second], shared = [{ id: 5, name: "KISSATEN'!!", anilist_id: 77 }];
    const paths: string[] = [];
    const restore = await standInFor((host, path) => {
      if (host === "graphql.anilist.co") return { json: { data: { Page: { media: known } } } };
      paths.push(path);
      if (path === "/api/entries/search?anilist_id=77") return { json: shared };
      // The first season has almost the same name, and the other one is by nobody's number.
      if (path.startsWith("/api/entries/search?query=")) return { json: [{ id: 4, name: "KISSATEN!!", english_name: "Coffee House!!", anilist_id: 76 }, { id: 6, name: "Coffee House!! Season 2", anilist_id: null }] };
      return { json: [{ name: `${path.split("/")[3]}.srt`, url: "https://jimaku.cc/x.srt" }] };
    });
    const names = async () => (await findFiles(connection, about)).map((f) => f.name);
    try {
      assert.deepEqual(await names(), ["5.srt"]);
      assert.deepEqual(paths, ["/api/entries/search?anilist_id=77", "/api/entries/5/files?episode=3"]);
      shared = [];
      assert.deepEqual(await names(), ["6.srt"]);
      known = [];
      assert.deepEqual(await names(), ["6.srt", "4.srt"]);
    } finally {
      restore();
    }
  });

  it("asks SubDL for what the first collection does not have, or cannot say", async () => {
    const [added] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, secret, allow_private) VALUES ($1, 'subdl', 'SubDL', '{}', $2, true) RETURNING id", [user.id, encrypt("subdl-key")]);
    await query("DELETE FROM transcripts WHERE media_key LIKE $1", [`media:${plexId}:7:%`]);
    const asked: string[] = [];
    const parts = (language: string) => [
      { name: "Cafe - 02.srt", season: 0, episode: 0, language, url: "/subtitle/aa/two?api_key=subdl-key", md5: "2" },
      { name: "Cafe - 03.srt", season: 0, episode: 0, language, url: "/subtitle/aa/three?api_key=subdl-key", md5: "3" },
    ];
    const restore = await standInFor((host, path) => {
      if (host === "jimaku.cc") return { status: 502, text: "" };
      const search = new URL(path, "https://x").searchParams;
      asked.push(`${host} ${path.split("?")[0]} ${["film_name", "season_number", "languages"].map((k) => search.get(k)).join(" ")}`);
      assert.equal(search.get("api_key"), "subdl-key");
      if (host === "dl.subdl.com") return { text: srt(talking.map((t) => t + 12), "こんにちは") };
      const language = search.get("languages")!.split(",").at(-1)!;
      // A pack that does not say what is in it only shows without a season.
      return { json: { status: true, results: [{ name: "Polar Bear Cafe", year: 2012 }], subtitles: search.has("season_number") ? [] : [{ name: "all.zip", season: 0, episode: null, language, unpack_files: parts(language) }] } };
    });
    try {
      const found = await media.mediaTranscript(user, plexId, "7", "ja");
      assert.equal(found?.origin, "Cafe - 03.srt");
      assert.ok(Math.abs(found!.lines[50]!.start - talking[50]!) < 0.2);
      assert.deepEqual(asked, ["api.subdl.com /api/v1/subtitles Polar Bear Cafe 1 JA", "api.subdl.com /api/v1/subtitles Polar Bear Cafe  JA", "dl.subdl.com /subtitle/aa/three   "]);
      const choices = await media.subtitleChoices(user, plexId, "7", "ja");
      assert.deepEqual(choices?.map((c) => [c.type, c.files, Boolean(c.error)]), [["jimaku", [], true], ["subdl", [{ url: "https://dl.subdl.com/subtitle/aa/three", name: "Cafe - 03.srt" }], false]]);
      await assert.rejects(media.applySubtitles(user, plexId, "7", "ja", { name: "x", url: "https://dl.subdl.com/api/other" }), /not from SubDL/);
      // Jimaku has nothing in other languages, so nobody asks it.
      assert.equal((await media.mediaTranscript(user, plexId, "7", "zh"))?.origin, "Cafe - 03.srt");
      assert.equal(asked.at(-2), "api.subdl.com /api/v1/subtitles Polar Bear Cafe  ZH,ZH_BG");
    } finally {
      restore();
      await query("DELETE FROM connections WHERE id = $1", [added!.id]);
      await query("DELETE FROM transcripts WHERE media_key LIKE $1", [`media:${plexId}:7:%`]);
    }
  });

  it("asks SubDL by the number a film has elsewhere, and by name when it does not know that", async () => {
    const connection = { id: "2", user_id: "1", type: "subdl", name: "SubDL", config: {}, secret: "key", state: {}, allow_private: false };
    const about = { names: ["Ogre's Swamp"], season: null, episode: null, aired: "2001-05-18", ids: { imdb: "tt1", tmdb: "2" } };
    let title = { name: "Ogres Swamp", year: 2001 };
    const asked: string[] = [];
    const restore = await standInFor((_, path) => {
      const search = new URL(path, "https://x").searchParams;
      asked.push(search.get("imdb_id") ?? `${search.get("film_name")} ${search.get("year")}`);
      assert.equal(search.has("tmdb_id"), false);
      return { json: search.has("imdb_id") ? { status: false, error: "can't find movie or tv" } : { status: true, results: [title], subtitles: [{ name: "x.zip", language: "KO", unpack_files: [{ name: "Swamp.srt", url: "/subtitle/a/b?api_key=key" }] }] } };
    });
    try {
      assert.deepEqual(await subdl.collection!.find(connection, about, "ko"), [{ url: "https://dl.subdl.com/subtitle/a/b", name: "Swamp.srt" }]);
      assert.deepEqual(asked, ["tt1", "Ogre s Swamp 2001"]);
      title = { name: "Ogres Swamp", year: 2020 };
      assert.deepEqual(await subdl.collection!.find(connection, about, "ko"), []);
    } finally {
      restore();
    }
  });

  it("takes a person's own file, and skips the track for signs when fitting it", async () => {
    const bytes = Buffer.from(srt(talking.map((t) => t - 8), "やあ"));
    const mine = await media.applySubtitles(user, plexId, "7", "ja", { name: "mine.srt", bytes });
    assert.ok(Math.abs(mine.lines[10]!.start - talking[10]!) < 0.2);
    assert.equal(mine.shift, 0);
    assert.equal((await media.mediaTranscript(user, plexId, "7", "ja"))?.picked, true);
    await assert.rejects(media.applySubtitles(user, plexId, "7", "ja", { name: "photo.jpg", bytes: Buffer.from([0xff, 0xd8, 0xff]) }), /no subtitles in that file/);
  });

  it("asks about a mistagged show and logs the time once", async () => {
    const shown = await media.viewing(user, plexId, "7");
    assert.deepEqual(shown.audio.map((a) => [a.id, a.language, a.counted]), [["51", "ja", true]]);
    const report = { connection: plexId, item: "7", audio: "51", session: "abcdef012345", stream: "fedcba543210", started: Date.now() - 600_000, position: 200, length: 760, state: "playing", subtitles: "ja" };
    await recordWatching(user, { ...report, seconds: 20 });
    assert.match((await recordWatching(user, { ...report, seconds: 60 })).reason ?? "", /History/);
    await recordWatching(user, { ...report, seconds: 95 });
    const logged = await query("SELECT status, language, tagged_language, seconds, subtitle_language, media_ref FROM entries WHERE user_id = $1", [user.id]);
    assert.deepEqual(logged, [{ status: "review", language: "ja", tagged_language: "en", seconds: 95, subtitle_language: "ja", media_ref: { plex: "7" } }]);
    assert.ok(asked.some((a) => a.startsWith("GET /:/timeline?") && a.includes("time=200000")), "the place was not passed on");
  });

  it("says that YouTube sent no transcript when it answers with nothing", async () => {
    const bin = await mkdtemp(path.join(tmpdir(), "zuke-yt-dlp-"));
    const { PATH } = process.env, { fetch } = globalThis;
    try {
      await writeFile(path.join(bin, "yt-dlp"), `#!/bin/sh\necho '{"subtitles":{"ja":[{"ext":"json3","url":"https://www.youtube.com/api/timedtext"}]}}'\n`);
      await chmod(path.join(bin, "yt-dlp"), 0o755);
      process.env.PATH = `${bin}:${PATH}`;
      globalThis.fetch = async () => new Response("");
      await assert.rejects(youtubeTranscript("aaaaaaaaaaa", "ja"), /YouTube did not send the transcript/);
    } finally {
      globalThis.fetch = fetch;
      process.env.PATH = PATH;
      await rm(bin, { recursive: true });
    }
  });

  it("goes back to the video's own subtitles when a file is removed", async () => {
    await media.applySubtitles(user, plexId, "7", "en", { name: "mine.srt", bytes: Buffer.from(srt(talking, "Mine ")) });
    const own = await media.resetSubtitles(user, plexId, "7", "en");
    assert.deepEqual([own?.origin, own?.lines[3]?.text], [null, "Hello 3"]);
  });

  it("adds what did not come with a video to Plex, keeps it up to date, and takes it back", async () => {
    const deliver = async (config: object = {}) => {
      await query("UPDATE connections SET config = config || $2 WHERE id = $1", [plexId, JSON.stringify(config)]);
      await deliverSubtitles(open((await query<Parameters<typeof open>[0]>("SELECT * FROM connections WHERE id = $1", [plexId]))[0]!));
    };
    const ours = () => beside.filter((s) => s.title === "Zuke").map((s) => (files[s.id] as string).split("\n").slice(0, 3)), chosen = () => beside.find((s) => s.streamType === 3 && s.selected)?.id;
    const add = (start: number) => media.applySubtitles(user, plexId, "7", "ja", { name: "mine.srt", bytes: Buffer.from(srt([start, start + 5], "やあ")) });
    beside.find((s) => s.id === 53)!.selected = true;
    await add(1);
    await deliver();
    assert.deepEqual(ours(), [], "added without being asked to");
    await deliver({ subtitles: "on" });
    assert.deepEqual([ours(), chosen()], [[["1", "00:00:01,000 --> 00:00:03,400", "やあ0"]], 53], "subtitles somebody chose stay chosen");
    const count = asked.length;
    await deliver();
    assert.equal(asked.length, count, "asked again with nothing new");
    await media.shiftSubtitles(user, plexId, "7", "ja", 2);
    await deliver();
    assert.deepEqual(ours(), [["1", "00:00:03,000 --> 00:00:05,400", "やあ0"]]);
    await add(9);
    refuses = true;
    await assert.rejects(deliver(), /refused the token/);
    refuses = false;
    await deliver();
    assert.deepEqual(ours(), [["1", "00:00:09,000 --> 00:00:11,400", "やあ0"]]);
    await deliver({ subtitles: "" });
    assert.deepEqual(ours(), []);
    await deliver({ subtitles: "on" });
    assert.equal(ours().length, 1);
    const restore = await standInFor(() => ({ json: [] }));
    try {
      assert.equal(await media.resetSubtitles(user, plexId, "7", "ja"), null, "what Zuke had added came back as the video's own");
    } finally {
      restore();
    }
    assert.deepEqual(ours(), []);
    await deliver({ subtitles: "" });
  });

  it("reads older files in the encoding of their language", async () => {
    const saved = (hex: string) => Buffer.concat(talking.map((t, i) => Buffer.concat([Buffer.from(`${i + 1}\n${stamp(t)} --> ${stamp(t + 2.4)}\n`), Buffer.from(hex, "hex"), Buffer.from("\n\n")])));
    const own = await media.applySubtitles(user, plexId, "7", "ru", { name: "mine.srt", bytes: saved("cff0e8e2e5f22c20eae0ea20e4e5ebe03f") });
    assert.equal(own.lines[0]!.text, "Привет, как дела?");
    beside.push({ id: 60, streamType: 3, codec: "srt", key: "/library/streams/60", languageCode: "kor" });
    files[60] = saved("b3aab4c220b0edbee7c0ccb0a120c1c1bec6");
    assert.equal((await media.mediaTranscript(user, plexId, "7", "ko"))?.lines[0]!.text, "나는 고양이가 좋아");
    beside.pop();
    delete files[60];
  });

  it("leaves corrections alone while the page goes on reporting", async () => {
    const report = { connection: plexId, item: "7", audio: "51", session: "corrections1", stream: "fedcba543210", started: Date.now() - 600_000, length: 760, state: "playing", subtitles: "ja" };
    const seconds = async () => (await query<{ seconds: number }>("SELECT seconds FROM entries WHERE user_id = $1 AND external_id LIKE '%corrections%'", [user.id])).map((r) => r.seconds);
    await recordWatching(user, { ...report, seconds: 80 });
    await recordWatching(user, { ...report, seconds: 60 });
    assert.deepEqual(await seconds(), [80], "an older total replaced a newer one");

    const [entry] = await query<{ id: string }>("UPDATE entries SET reported = COALESCE(reported, seconds), seconds = 40 WHERE external_id LIKE '%corrections%' RETURNING id");
    await recordWatching(user, { ...report, seconds: 80 });
    assert.deepEqual(await seconds(), [40]);
    await recordWatching(user, { ...report, seconds: 95 });
    assert.deepEqual(await seconds(), [55]);

    await query("UPDATE entries SET status = 'skipped' WHERE id = $1", [entry!.id]);
    assert.deepEqual([(await recordWatching(user, { ...report, seconds: 96 })).tracked, await seconds()], [false, [56]]);
    assert.ok(await deleteEntry(user.id, entry!.id));
    assert.equal((await recordWatching(user, { ...report, seconds: 98 })).renew, true);
    assert.deepEqual(await seconds(), [], "a deleted entry came back");
  });

  it("asks for a new viewing once the day is over", async () => {
    const report = { connection: plexId, item: "7", audio: "51", session: "overnight1234", stream: "fedcba543210", started: Date.now() - 25 * 3600_000, seconds: 3600, length: 760, state: "playing", subtitles: "ja" };
    const { tracked, renew } = await recordWatching(user, report);
    assert.deepEqual([tracked, renew], [true, true]);
    assert.equal((await query("SELECT 1 FROM entries WHERE external_id LIKE '%overnight%'")).length, 1);
  });

  it("moves the place on the server only when the video moved", async () => {
    const before = asked.length;
    await recordWatching(user, { connection: plexId, item: "7", session: "standstill12", stream: "fedcba543210", started: Date.now(), seconds: 0, position: 0, length: 760, state: "paused" });
    const since = asked.slice(before);
    assert.ok(since.some((a) => a.includes("/transcode/universal/ping")));
    assert.ok(!since.some((a) => a.includes("/:/timeline")));
  });

  it("asks Plex for pieces that start on time for Safari's own player, and copies the video for the rest", async () => {
    const started = async (exact: string, quality = "") => {
      const before = asked.length;
      const reply = await media.startStream(user, plexId, "7", new URLSearchParams({ stream: "pieces-on-time", audio: "", exact, quality }));
      assert.match(await reply.text(), /\/api\/media\/.+\/hls\/video\/:\/transcode\/universal\/session\/a\/base\/index\.m3u8/);
      const start = asked.slice(before).find((a) => a.includes("/start.m3u8"))!;
      const q = new URL(start.split(" ")[1]!, "http://plex").searchParams;
      return [q.get("directStream"), q.get("fastSeek"), q.get("maxVideoBitrate"), q.get("videoResolution")];
    };
    assert.deepEqual(await started("1"), ["0", "0", "8000", null]);
    assert.deepEqual(await started("0"), ["1", "1", null, null]);
    for (const exact of ["0", "1"]) assert.deepEqual(await started(exact, "480"), ["0", "0", "1500", "854x480"]);
    assert.deepEqual(await started("0", "1080"), await started("0"), "no fewer lines than the file has");
  });

  it("plays the version of a video that its size and sound are taken from", async () => {
    const played = async () => {
      const before = asked.length;
      await media.startStream(user, plexId, "7", new URLSearchParams({ stream: "one-of-two", exact: "0", quality: "720" }));
      const { searchParams } = new URL(asked.slice(before).find((a) => a.includes("/start.m3u8"))!.split(" ")[1]!, "http://plex");
      return [searchParams.get("mediaIndex"), searchParams.get("videoResolution")];
    };
    assert.deepEqual(await played(), ["0", null], "it takes less than 720p would");
    const versions = item.Media as (typeof item.Media[number] & { selected?: boolean })[];
    versions.push({ ...versions[0]!, bitrate: 20_000, selected: true });
    try {
      assert.deepEqual(await played(), ["1", "1280x720"]);
    } finally {
      versions.pop();
    }
  });

  it("tells a player whether its server is gone for now, or says no", async (t) => {
    const session = await auth.startVerifiedSession(user.id, "");
    const start = async () => { const { status, json } = await ask("GET", `media/${plexId}/play/7?stream=comes-back-soon`, session); return [status, json?.error ?? null]; };
    const said = (status: number) => `The media server could not play that. It answered with status ${status}.`;
    try {
      for (instead of [502, 503, 504]) assert.deepEqual(await start(), [502, said(instead)]);
      for (instead of [404, 500]) assert.deepEqual(await start(), [400, said(instead)]);
    } finally {
      instead = 0;
    }
    assert.equal((await start())[0], 200);
    // Nobody listens there anymore, as while a server starts again.
    const [{ config }] = (await query<{ config: { url: string } }>("SELECT config FROM connections WHERE id = $1", [plexId])) as [{ config: { url: string } }];
    const move = (url: string) => query("UPDATE connections SET config = config || jsonb_build_object('url', $2::text) WHERE id = $1", [plexId, url]);
    await move("http://127.0.0.1:9");
    try {
      assert.deepEqual(await start(), [502, "Nothing is listening at that address."]);
      const warned = t.mock.method(console, "warn", () => {}), report = (state: string) => recordWatching(user, { connection: plexId, item: "7", session: "gone12345678", stream: "fedcba543210", started: Date.now(), seconds: 0, state });
      await report("stopped");
      assert.equal(warned.mock.callCount(), 0);
      await report("playing");
      assert.match(String(warned.mock.calls[0]?.arguments[0]), /Could not report progress to plex/);
    } finally {
      await move(config.url);
    }
  });

  it("lets a second player join a stream at a given second, without starting it again", async () => {
    await media.startStream(user, plexId, "7", new URLSearchParams({ stream: "shared-by-two", exact: "1" }));
    const before = asked.length;
    const reply = await media.joinStream(user, plexId, new URLSearchParams({ stream: "shared-by-two", from: "62.704" }));
    assert.deepEqual((await reply.text()).split("\n").slice(0, 4), ["#EXTM3U", "#EXT-X-START:TIME-OFFSET=62.70,PRECISE=YES", "#EXTINF:4,", `/api/media/${plexId}/hls/video/:/transcode/universal/session/a/base/00000.ts`]);
    assert.deepEqual(asked.slice(before), ["GET /video/:/transcode/universal/session/a/base/index.m3u8"]);
    const only = await media.joinStream(user, plexId, new URLSearchParams({ stream: "shared-by-two", from: "0", only: "sound" }));
    assert.deepEqual((await only.text()).split("\n").slice(2, 4), ["#EXTINF:4,", `/api/media/${plexId}/hls/video/:/transcode/universal/session/a/base/00000.ts?only=sound`]);
    assert.equal((await media.joinStream(user, plexId, new URLSearchParams({ stream: "never-started", from: "1" }))).status, 404);
    await assert.rejects(media.joinStream(stranger, plexId, new URLSearchParams({ stream: "shared-by-two", from: "1" })), /not connected/);
  });

  it("answers an address no server could have with nothing found", async () => {
    assert.equal((await media.picture(user, plexId, "video", "abc", new Request("http://zuke/x"))).status, 404);
  });

  it("passes on every piece of video whole, even a huge one", async () => {
    const piece = (name: string) => media.streamPart(user, plexId, `/video/:/transcode/universal/session/a/base/${name}.ts`, new Request("http://zuke/api/media/x", { headers: { Range: "bytes=0-3" } }));
    const short = await piece("00001");
    assert.deepEqual([short.status, await short.text()], [200, "a short piece"]);
    // One that cannot be taken apart is better than none, and the server is asked as always.
    assert.equal(await (await media.streamPart(user, plexId, "/video/:/transcode/universal/session/a/base/00001.ts", new Request("http://zuke/api/media/x?only=sound"))).text(), "a short piece");
    assert.ok(asked.at(-1)!.endsWith("/00001.ts"));
    const huge = Buffer.from(await (await piece("00002")).arrayBuffer());
    assert.deepEqual([huge.length, huge[0], huge.at(-4), huge.subarray(-3).toString()], [110 * 1024 * 1024 + 3, 1, 2, "end"]);
    assert.equal((await piece("00003")).status, 404);
  });

  it("keeps other people and other addresses out", async () => {
    const req = new Request("http://zuke/api/media/x");
    await assert.rejects(media.streamPart(stranger, plexId, "/video/:/transcode/universal/session/a/base/00000.ts", req), /not connected/);
    await assert.rejects(media.mediaTranscript(stranger, plexId, "7", "ja"), /not connected/);
    const before = asked.length;
    assert.equal((await media.streamPart(user, plexId, "/library/sections", req)).status, 404);
    assert.equal(asked.length, before);
  });
});

describe("matching names", () => {
  it("tells seasons apart", () => {
    assert.deepEqual(["Sousou no Frieren", "Sousou no Frieren 2nd Season", "Oshi no Ko Season 3", "ハイキュー!! 第2期", "Overlord 4", "Coffee House!!2", "86"].map(seasonIn), [1, 2, 3, 2, 4, 2, 1]);
    const entries = [{ id: 1, name: "Sousou no Frieren", english_name: "Frieren: Beyond Journey's End" }, { id: 2, name: "Sousou no Frieren 2nd Season", english_name: "Frieren: Beyond Journey's End Season 2" }];
    const pick = (season: number) => chooseEntries(entries, { names: ["Frieren - Beyond Journeys End"], season, episode: 1, aired: null })[0]?.id;
    assert.deepEqual([pick(1), pick(2)], [1, 2]);
  });
  it("finds the season that was running when an episode was shown", () => {
    const day = (text: string) => { const [year, month, day] = text.split("-").map(Number); return { year: year!, month: month ?? null, day: day ?? null }; };
    const anime = (id: number, romaji: string, english: string, format: string, episodes: number | null, start: string, end: string) =>
      ({ id, format, episodes, startDate: day(start), endDate: end ? day(end) : { year: null, month: null, day: null }, title: { romaji, english, native: null }, synonyms: [] });
    const found = [
      anime(1, "KISSATEN!!", "Coffee House!!", "TV", 13, "2010-04-04", "2010-06-27"), anime(2, "KISSATEN'!!", "Coffee House!!2", "TV", 13, "2011-10-01", "2011-12-25"),
      anime(3, "KISSATEN!!!", "Coffee House!!3", "TV", 13, "2015-07-05", "2015-09-27"), anime(4, "KISSATEN!! Mini", "Coffee House!! Mini", "ONA", 13, "2010-04-01", "2010-06-30"),
      anime(5, "Kissaten Movie", "Coffee House!!", "MOVIE", 1, "2016-08", "2016-08"), anime(6, "KISSATEN!! Final", "Coffee House!! Final Season", "TV", null, "2020-01-05", ""),
    ];
    const pick = (season: number | null, episode: number | null, aired: string | null, names = ["Coffee House!!"]) => chooseAnime(found, { names, season, episode, aired });
    assert.deepEqual([pick(1, 3, "2010-04-18"), pick(2, 3, "2011-10-15"), pick(3, 13, "2015-09-26")].map((m) => m?.id), [1, 2, 3]);
    // One season there can be two here, and the files are numbered from the start of each.
    assert.deepEqual([pick(1, 16, "2011-10-15"), pick(2, 3, "2011-10-15")].map((m) => m?.episode), [3, null]);
    assert.deepEqual([pick(null, null, "2016-08-20")?.id, pick(4, 30, "2020-07-26")?.id], [5, 6]);
    assert.deepEqual([pick(1, 3, null), pick(1, 3, "2013-01-01"), pick(1, 3, "2010-04-18", ["Bear Hunters"])], [null, null, null]);
  });
  it("reads the episode out of the name of a file", () => {
    const read = (name: string) => { const { season, episode } = numbersIn(name); return [season, episode]; };
    assert.deepEqual(read("Show.S02E05.The.3.Bears.1080p.WEB-DL.DDP5.1.x264.srt"), [2, 5]);
    assert.deepEqual(read("[Group] Mob 100 - 05v2 [1080p][AAC 2.0].ass"), [null, 5]);
    assert.deepEqual(["Cafe_003.ass", "7.srt", "第12話.srt", "Show EP08 1080p.srt", "Show.09.ja.srt"].map((n) => read(n)[1]), [3, 7, 12, 8, 9]);
    assert.deepEqual(read("Film.2001.1080p.H.264.DDP5.1.srt"), [null, null]);
  });
  it("takes one episode out of what SubDL has, and nothing a machine translated", () => {
    const part = (name: string, more: object = {}) => ({ name, season: 0, episode: 0, url: `/subtitle/a/${name.replace(/\W/g, "")}?api_key=key`, ...more });
    const about = { names: ["Show"], season: 2, episode: 5, aired: null };
    const names = (entries: Parameters<typeof chooseParts>[0]) => chooseParts(entries, about, ["JA"]).map((f) => f.name);
    assert.deepEqual(names([
      { name: "season", season: 2, language: "JA", unpack_files: [part("04.srt"), part("05.srt", { md5: "x" }), part("05.sup")] },
      { name: "again", season: 2, language: "JA", unpack_files: [part("Show 05.srt", { md5: "x" })] },
      { name: "first season", season: 1, language: "JA", unpack_files: [part("Show - 05.srt")] },
      { name: "one", season: 2, episode: 5, language: "JA", unpack_files: [part("Nothing Left.srt"), part("Nothing_Forced.srt")] },
      { name: "translated", season: 2, episode: 5, language: "JA", ai_translated: true, unpack_files: [part("Machine.srt")] },
      { name: "other", season: 2, episode: 5, language: "EN", unpack_files: [part("English.srt")] },
      { name: "none", season: 2, episode: 5, language: "JA", unpack_files: [] },
    ]), ["05.srt", "Nothing Left.srt"]);
  });
  it("does not settle for a different show", () => {
    assert.ok(likeness("Polar Bear Cafe", "Polar Bear Café") > 0.85);
    assert.deepEqual(chooseEntries([{ id: 1, name: "Bear Hunters" }, { id: 2, name: "Cafe Terrace" }], { names: ["Polar Bear Cafe"], season: 1, episode: 1, aired: null }), []);
  });
});
