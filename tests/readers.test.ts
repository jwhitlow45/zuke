import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCsv, readNetflixCsv, readSpotify, readTakeout, readZukeCsv, toCsv, unpack } from "../lib/imports";
import { writeZip } from "../lib/zip";
import { classMatches, deinflect } from "../lib/japanese";
import { clockSeconds, readFeed } from "../lib/links";
import { readChunks } from "../lib/sources/youtubeTv";
import { streaks } from "../lib/stats";
import { isTimezone, dayStart, localDay, readDate, wallClock, zonedTime } from "../lib/time";
import { chooseTrack, readJson3 } from "../lib/transcripts";
import { isoDurationSeconds, readPlayerResponse, youtubeIds } from "../lib/youtube";
import { pageForLink, startSeconds } from "../lib/youtubeIds";
import { japaneseAt, markerFor, markerIn, mayHold, sameWord, splitWords, videoOf, type KnownWord } from "../lib/known";
import { soundOnly } from "../lib/soundOnly";
import { steady } from "../lib/steady";

describe("files", () => {
  it("parses quoted CSV and survives a round trip", () => {
    const text = toCsv(["title", "minutes"], [['He said "hi", then\nleft', "5"], ["=cmd()", "1"]]);
    const rows = parseCsv(text);
    assert.equal(rows[0]!.title, 'He said "hi", then\nleft');
    assert.equal(rows[1]!.title, "'=cmd()");
  });
  it("takes a spreadsheet with millions of blank lines", () => {
    const before = process.memoryUsage().heapUsed;
    const rows = parseCsv(`title,minutes\r\nA,5\r\n${"\r\n".repeat(2_000_000)}${",\n".repeat(100)}B,6`);
    assert.deepEqual(rows, [{ title: "A", minutes: "5" }, { title: "B", minutes: "6" }]);
    assert.ok(process.memoryUsage().heapUsed - before < 150e6, "none of them is kept");
  });
  it("turns away a small file that holds far more than any export", () => {
    const began = performance.now(), empty = `[${"{},".repeat(6_000_000)}{}]`;
    assert.throws(() => parseCsv(`${"a,".repeat(20_000)}\n${"1\n".repeat(20_000)}`), /too large/);
    assert.throws(() => readTakeout(empty, new Date(0)), /too large/);
    assert.throws(() => readSpotify([empty], { since: new Date(0), songs: false, targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 }), /too large/);
    assert.ok(performance.now() - began < 3000);
  });
  it("reads Zuke's CSV with only a title and minutes, and names the bad line", () => {
    const [e] = readZukeCsv("date,title,minutes\n2026-03-08,Podcast,30\n", ["ja"], "America/Los_Angeles");
    assert.deepEqual([e!.language, e!.seconds, e!.category, e!.occurred_at.toISOString()], ["ja", 1800, "watching", "2026-03-08T19:00:00.000Z"]);
    assert.throws(() => readZukeCsv("title,minutes\nok,5\nbad,-3\n", ["ja"], "UTC"), /Line 3/);
    assert.throws(() => readZukeCsv('title,minutes,notes\r\nok,5,"two\r\nlines"\r\n\r\nbad,-3,\r\n', ["ja"], "UTC"), /Line 5/, "as a text editor counts them");
  });
  it("reads what Excel writes in Europe, tables pasted into a file, and the line ends of old Macs", () => {
    const read = (file: string) => readZukeCsv(file, ["ja"], "UTC").map((e) => [e.title, e.seconds]);
    assert.deepEqual(read('title;minutes;notes\r\n"Kino; Teil 2";12,5;a, b\r\nBuch;30;'), [["Kino; Teil 2", 750], ["Buch", 1800]]);
    assert.deepEqual(read("title\tminutes\nA, B\t5"), [["A, B", 300]]);
    assert.deepEqual(read("title,minutes\rA; B; C,5\rD,6\r"), [["A; B; C", 300], ["D", 360]]);
  });
  it("brings back an export of a site with a very long name", () => {
    const host = `${"long-".repeat(13)}name.example`, [e] = readZukeCsv(`title,minutes,url,site\nA,5,https://${host}/1,${host}\n`, ["ja"], "UTC");
    assert.deepEqual([e!.title, e!.url], ["A", `https://${host}/1`]);
  });
  it("keeps repeated rows apart, and reads the same file the same way twice", () => {
    const file = "date,title,minutes,notes\n2026-12-01,Anki,10,\n2026-12-01,Anki,10,\n12/2/2026,Excel,30,'- first point\n,Undated,5,";
    const [first, second] = [readZukeCsv(file, ["ja"], "Pacific/Honolulu"), readZukeCsv(file, ["ja"], "Pacific/Honolulu")];
    assert.equal(new Set(first.map((e) => e.external_id)).size, 4);
    assert.deepEqual(first.map((e) => e.external_id), second.map((e) => e.external_id));
    assert.deepEqual([localDay(first[2]!.occurred_at, "Pacific/Honolulu", 0), first[2]!.notes], ["2026-12-02", "- first point"]);
    assert.throws(() => readZukeCsv("date,title,minutes\n2026-02-30,x,5", ["ja"], "UTC"), /Line 2: "2026-02-30" is not a date/);
    assert.deepEqual(readZukeCsv("date,title,minutes\n", ["ja"], "UTC"), []);
  });
  it("reads files that are not saved as UTF-8", () => {
    const titles = (bytes: Buffer) => readZukeCsv(unpack(bytes, /never/, "x")[0]!, ["ja"], "UTC").map((e) => e.title);
    const saved = (...title: (string | number)[]) => Buffer.concat(["title,minutes\r\n", ...title, ",20\r\n"].map((part) => (typeof part === "string" ? Buffer.from(part) : Buffer.of(part))));
    // よつばと! as Excel saves it in Japan, and Années as it does in the west.
    assert.deepEqual(titles(saved(0x82, 0xe6, 0x82, 0xc2, 0x82, 0xce, 0x82, 0xc6, "!")), ["よつばと!"]);
    assert.deepEqual(titles(saved("Ann", 0xe9, "es")), ["Années"]);
    assert.deepEqual(titles(Buffer.concat([Buffer.of(0xff, 0xfe), Buffer.from("title,minutes\r\n日本語の本,20\r\n", "utf16le")])), ["日本語の本"]);
    assert.deepEqual(titles(saved("しろくまカフェのはなし", 0xff)), ["しろくまカフェのはなし\ufffd"], "one bad byte spoils only itself");
  });
  it("brings in an export that lists something without a length", () => {
    assert.deepEqual(readZukeCsv("title,minutes,units\nLive,0.00,\nCards,0,12\nBook,20,\n", ["ja"], "UTC").map((e) => e.title), ["Cards", "Book"]);
    assert.throws(() => readZukeCsv("title,minutes\nForgotten,\n", ["ja"], "UTC"), /Line 2: Enter how long/);
  });
  it("reads dates as the person who wrote them meant", () => {
    const at = (text: string) => { const d = readDate(text, "Asia/Tokyo"); return d && wallClock(d.at, "Asia/Tokyo"); };
    assert.deepEqual(["2026-12-01 08:00", "2026-12-01T08:00:00", "12/1/2026", "31/12/2026 9:05 PM", "2026-12-01T00:00:00Z", "Dec 5, 2026", "12/1/2026 12:15 am"].map(at), ["2026-12-01T08:00", "2026-12-01T08:00", "2026-12-01T12:00", "2026-12-31T21:05", "2026-12-01T09:00", "2026-12-05T12:00", "2026-12-01T00:15"]);
    assert.deepEqual(["2025-13-01", "0000-00-00", "soon", "2026-01-01 25:99", "2026-01-01T99:00:00Z"].map(at), [null, null, null, null, null]);
  });
  it("applies remembered answers to Netflix", () => {
    const csv = `Profile Name,Start Time,Duration,Title,Supplemental Video Type\nJ,2026-01-02 03:04:05,00:23:11,深夜食堂: Season 1: A,\nJ,2026-01-02 04:04:05,00:23:11,The Crown: Season 1: B,\nJ,2026-01-02 05:04:05,00:23:11,New: Season 1: C,`;
    const rules = [{ action: "assume" as const, language: "ja", scope: "series" as const, value: "深夜食堂" }, { action: "skip" as const, language: null, scope: "series" as const, value: "The Crown" }];
    assert.deepEqual(readNetflixCsv(csv, null, new Date(0), ["ja"], rules).entries.map((e) => [e.series, e.status]), [["深夜食堂", "logged"], ["New", "review"]]);
  });
  it("reads Netflix sessions into review, without trailers or other profiles", () => {
    const csv = `Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country
J,2026-01-02 03:04:05,00:23:11,,Midnight Diner: Season 1: Tan-men (Episode 1),,TV,,,US
J,2026-01-02 03:00:00,00:01:30,,Trailer,TRAILER,TV,,,US
Other,2026-01-02 03:04:05,00:20:00,,The Crown,,TV,,,US
J,2020-01-02 03:04:05,00:20:00,,Old,,TV,,,US`;
    const { entries, profiles } = readNetflixCsv(csv, "J", new Date("2025-01-01"), ["ja"], []);
    assert.deepEqual(profiles, ["J", "Other"]);
    assert.equal(entries.length, 1);
    assert.deepEqual([entries[0]!.series, entries[0]!.seconds, entries[0]!.status], ["Midnight Diner", 1391, "review"]);
    assert.throws(() => readNetflixCsv("Title,Date\nX,1/1/26\n", null, new Date(0), ["ja"], []), /ViewingActivity/);
  });
  it("reads Takeout, leaving out ads and removed videos", () => {
    const items = readTakeout(JSON.stringify([
      { title: "Watched A", titleUrl: "https://www.youtube.com/watch?v=jNQXAC9IVRw", time: "2026-02-01T00:00:00Z" },
      { title: "Watched Ad", titleUrl: "https://www.youtube.com/watch?v=jNQXAC9IVRx", time: "2026-02-01T00:00:00Z", details: [{ name: "From Google Ads" }] },
      { title: "Watched a video that has been removed", time: "2026-02-01T00:00:00Z" },
    ]), new Date(0));
    assert.deepEqual(items.map((i) => i.title), ["A"]);
    assert.throws(() => readTakeout('[{"ts":"2026-02-01T00:00:00Z","ms_played":5}]', new Date(0)), /watch-history/);
    assert.deepEqual(readTakeout('[null,{"title":5,"titleUrl":7,"time":"2026-02-01T00:00:00Z","details":{"a":1}}]', new Date(0)), []);
  });
  it("reads both kinds of Spotify export", () => {
    const podcast = (ts: string, minutes: number, show: string, episode: string, id: string) => ({ ts, ms_played: minutes * 60_000, episode_name: episode, episode_show_name: show, spotify_episode_uri: `spotify:episode:${id}`, master_metadata_track_name: null });
    const song = (ts: string, minutes: number, name: string, artist: string) => ({ ts, ms_played: minutes * 60_000, master_metadata_track_name: name, master_metadata_album_artist_name: artist, episode_name: null });
    const full = [
      podcast("2026-02-01T10:00:00Z", 10, "Nihongo con Teppei", "#12", "a"), podcast("2026-02-01T12:00:00Z", 5, "Nihongo con Teppei", "#12", "a"),
      podcast("2026-02-01T13:00:00Z", 30, "News in English", "Monday", "b"), podcast("2026-02-01T14:00:00Z", 0.2, "Skipped quickly", "x", "c"), podcast("2020-02-01T14:00:00Z", 20, "Old", "x", "d"),
      song("2026-02-01T15:00:00Z", 4, "夜に駆ける", "YOASOBI"), song("2026-02-01T15:05:00Z", 4, "アイドル", "YOASOBI"), song("2026-02-01T15:10:00Z", 4, "Yellow", "Coldplay"), song("2026-02-02T15:10:00Z", 4, "馬と鹿", "米津玄師"),
    ];
    const options = { since: new Date("2025-01-01"), songs: true, targets: ["ja"], timezone: "America/Los_Angeles", dayStartHour: 0, rules: [{ action: "skip" as const, language: null, scope: "series" as const, value: "News in English" }] };
    const read = readSpotify([JSON.stringify(full.slice(0, 4)), JSON.stringify(full.slice(4))], options);
    assert.deepEqual(read.map((e) => [e.library, e.series, e.title, e.seconds, e.status, e.occurred_at.toISOString()]), [
      ["Spotify (Podcasts)", "Nihongo con Teppei", "#12", 900, "review", "2026-02-01T09:50:00.000Z"],
      ["Spotify (Music)", "Songs on Spotify", "Songs", 480, undefined, "2026-02-01T14:56:00.000Z"], ["Spotify (Music)", "Songs on Spotify", "Songs", 240, undefined, "2026-02-02T15:06:00.000Z"],
    ]);
    // Past midnight in Los Angeles, when a day starts at 4: the first song still belongs to the evening before, and the other does not.
    const late = [song("2026-02-02T09:00:00Z", 4, "夜に駆ける", "YOASOBI"), song("2026-02-03T04:00:00Z", 4, "アイドル", "YOASOBI")];
    assert.deepEqual(readSpotify([JSON.stringify(late)], { ...options, dayStartHour: 4 }).map((e) => [localDay(e.occurred_at, options.timezone, 4), e.seconds]), [["2026-02-01", 240], ["2026-02-02", 240]]);
    const short = readSpotify([JSON.stringify([{ endTime: "2026-02-01 10:00", podcastName: "ゆる言語学ラジオ", episodeName: "第1回", msPlayed: 600_000 }, { endTime: "2026-02-01 11:00", artistName: "YOASOBI", trackName: "群青", msPlayed: 200_000 }])], { ...options, songs: false });
    assert.deepEqual(short.map((e) => [e.title, e.language, e.seconds]), [["第1回", "ja", 600]]);
    assert.throws(() => readSpotify(['[{"a":1}]'], options), /streaming history/);
    assert.throws(() => readSpotify(["<html>"], options), /not JSON/);
  });
  it("finds the right file inside a zip", () => {
    const zip = writeZip([{ name: "Takeout/archive.html", data: Buffer.from("no") }, { name: "Takeout/history/watch-history.json", data: Buffer.from("[1]") }]);
    assert.deepEqual(unpack(zip, /watch-history\.json$/, "x"), ["[1]"]);
    const twin = writeZip([{ name: "__MACOSX/x/._watch-history.json", data: Buffer.from("junk") }, { name: "x/watch-history.json", data: Buffer.from("[2]") }]);
    assert.deepEqual(unpack(twin, /watch-history\.json$/, "x"), ["[2]"]);
    assert.deepEqual(unpack(Buffer.from("title,minutes"), /never/, "x"), ["title,minutes"]);
    assert.throws(() => unpack(zip, /ViewingActivity/, "ViewingActivity.csv"), /There is no ViewingActivity.csv/);
    assert.throws(() => unpack(zip.subarray(0, 60), /x/, "x"), /damaged/);
  });
  it("reads a podcast feed", () => {
    const feed = readFeed(`<rss><channel><title><![CDATA[日本語 & more]]></title><language>ja-JP</language><item><title>第1回</title><itunes:duration>1:02:03</itunes:duration></item><item><title>A &amp; B</title><itunes:duration>90</itunes:duration></item></channel></rss>`);
    assert.deepEqual([feed.title, feed.language], ["日本語 & more", "ja"]);
    assert.deepEqual(feed.items.map((i) => [i.title, i.seconds]), [["第1回", 3723], ["A & B", 90]]);
    assert.equal(clockSeconds("nonsense"), null);
  });
});

describe("YouTube", () => {
  it("finds ids in every kind of link", () => {
    for (const url of ["https://youtu.be/jNQXAC9IVRw?si=x", "https://m.youtube.com/watch?v=jNQXAC9IVRw&t=5", "https://www.youtube.com/shorts/jNQXAC9IVRw", "https://www.youtube.com/live/jNQXAC9IVRw"])
      assert.equal(youtubeIds(url)?.video, "jNQXAC9IVRw", url);
    assert.equal(youtubeIds("https://evil.example/watch?v=jNQXAC9IVRw"), null);
    assert.equal(youtubeIds("https://www.youtube.com/playlist?list=PLBCF2DAC6FFB574DE")?.playlist, "PLBCF2DAC6FFB574DE");
  });
  it("opens shared links on the right page", () => {
    assert.equal(pageForLink("https://youtu.be/jNQXAC9IVRw?si=abc"), "/watch?v=jNQXAC9IVRw");
    assert.equal(pageForLink("Look at this https://www.youtube.com/watch?v=jNQXAC9IVRw&t=1m30s"), "/watch?v=jNQXAC9IVRw&t=90");
    assert.equal(pageForLink("https://example.com/a?b=c"), "/log?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3Dc");
    assert.equal(pageForLink("nothing"), "/watch");
    assert.equal(pageForLink("youtu.be/jNQXAC9IVRw?t=90"), "/watch?v=jNQXAC9IVRw&t=90");
    assert.equal(pageForLink("https://youtu.be/jNQXAC9IVRw?t=0"), "/watch?v=jNQXAC9IVRw&t=0");
    assert.equal(pageForLink("notyoutube.com/x"), "/watch");
    for (const [value, seconds] of [["90", 90], ["90s", 90], ["1h2m3s", 3723], ["0", 0], ["0s", 0], ["", null], [null, null], ["soon", null]] as const) assert.equal(startSeconds(value), seconds);
  });
  it("opens playlists, and videos as part of theirs, but not what only one person can see", () => {
    const list = "PLBCF2DAC6FFB574DE";
    assert.equal(pageForLink(`https://www.youtube.com/playlist?list=${list}`), `/watch?list=${list}`);
    assert.equal(pageForLink(`https://www.youtube.com/watch?v=jNQXAC9IVRw&list=${list}&index=3&t=90s`), `/watch?v=jNQXAC9IVRw&list=${list}&t=90`);
    assert.equal(pageForLink("https://music.youtube.com/playlist?list=RDCLAK5uy_kFQXdnqMaQCVx2wpUM4ZfbsGCDibZtkJk"), "/watch?list=RDCLAK5uy_kFQXdnqMaQCVx2wpUM4ZfbsGCDibZtkJk");
    for (const mine of ["WL", "LL", "RDjNQXAC9IVRw"]) {
      assert.equal(pageForLink(`https://www.youtube.com/watch?v=jNQXAC9IVRw&list=${mine}`), "/watch?v=jNQXAC9IVRw", mine);
      assert.match(pageForLink(`https://www.youtube.com/playlist?list=${mine}`), /^\/log\?url=/, mine);
    }
  });
  it("prefers the language YouTube heard over the one the title suggests", () => {
    const page = (captionTracks: object[], title = "日本語のタイトルです") =>
      `var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails: { videoId: "jNQXAC9IVRw", title, author: "Ch", lengthSeconds: "100" }, captions: { playerCaptionsTracklistRenderer: { captionTracks } } })};</script>`;
    const heard = readPlayerResponse(page([{ languageCode: "en", kind: "asr" }]))!;
    assert.deepEqual([heard.language, heard.likelyLanguage, heard.seconds], ["en", "ja", 100]);
    assert.equal(readPlayerResponse(page([{ languageCode: "ja" }]))!.language, "ja");
    assert.equal(readPlayerResponse(page([]))!.language, null);
  });
  it("finds the original among automatic dubs", () => {
    const page = (audio: string[]) => `var ytInitialPlayerResponse = ${JSON.stringify({
      videoDetails: { videoId: "jNQXAC9IVRw", title: "は vs が", author: "Ch", lengthSeconds: "100" },
      captions: { playerCaptionsTracklistRenderer: { captionTracks: ["ar", "en", "ja"].map((languageCode) => ({ languageCode, kind: "asr" })) } },
      streamingData: { adaptiveFormats: [{}, ...audio.map((id) => ({ audioTrack: { id } }))] },
    })};</script>`;
    assert.equal(readPlayerResponse(page(["ar.10", "en-US.10", "ja.4"]))!.language, "ja");
    const unknown = readPlayerResponse(page([]))!;
    assert.deepEqual([unknown.language, unknown.likelyLanguage], [null, "ja"]);
  });
  it("reads lengths", () => {
    assert.equal(isoDurationSeconds("PT1H2M3S"), 3723);
  });
  it("never offers a machine translated transcript", () => {
    const t = [{ ext: "json3", url: "u" }];
    assert.equal(chooseTrack({}, { ja: t, "en-orig": t }, "ja"), null);
    assert.deepEqual(chooseTrack({}, { "ja-orig": t, en: t }, "ja"), { url: "u", automatic: true });
    assert.deepEqual(chooseTrack({ "ja-JP": t }, { "ja-orig": t }, "ja"), { url: "u", automatic: false });
  });
  it("finds captions that have a name of their own, after those without one", () => {
    const from = (url: string) => [{ ext: "json3", url }];
    assert.deepEqual(chooseTrack({ "ja-x5YFpvug5sY": from("named"), "live_chat": from("chat") }, {}, "ja"), { url: "named", automatic: false });
    assert.deepEqual(chooseTrack({ "ja-x5YFpvug5sY": from("named"), ja: from("plain") }, {}, "ja"), { url: "plain", automatic: false });
    assert.equal(chooseTrack({ "en-x5YFpvug5sY": from("named") }, {}, "ja"), null);
  });
  it("says so when YouTube takes the server for a bot", () => {
    const answer = (reason: string) => () => readPlayerResponse(`<script>var ytInitialPlayerResponse = ${JSON.stringify({ playabilityStatus: { status: "LOGIN_REQUIRED", reason } })};</script>`);
    assert.throws(answer("Sign in to confirm you\u2019re not a bot"), /takes this server for a bot/);
    assert.equal(answer("This video is private")(), null);
  });
  it("ends each transcript line where the next begins", () => {
    const lines = readJson3({ events: [{ tStartMs: 0, dDurationMs: 9000 }, { tStartMs: 200, dDurationMs: 3900, segs: [{ utf8: "はい、" }, { utf8: "皆さん" }] }, { tStartMs: 300, aAppend: 1, segs: [{ utf8: "\n" }] }, { tStartMs: 2000, dDurationMs: 1000, segs: [{ utf8: "次" }] }] });
    assert.deepEqual(lines, [{ start: 0.2, end: 2, text: "はい、皆さん" }, { start: 2, end: 3, text: "次" }]);
  });
  it("splits TV messages that arrive in pieces", () => {
    const message = JSON.stringify([[5, ["nowPlaying", { videoId: "jNQXAC9IVRw", state: "1" }]]]);
    const wire = `${message.length}\n${message}`;
    const first = readChunks(wire.slice(0, 20));
    assert.equal(first.events.length, 0);
    const second = readChunks(first.rest + wire.slice(20) + "7\n[[6,");
    assert.equal(second.events[0]![1][0], "nowPlaying");
    assert.equal(second.rest, "7\n[[6,");
  });
});

describe("days", () => {
  it("puts a late night in the evening before when the day starts later", () => {
    const oneAm = new Date("2026-06-02T08:30:00Z"); // 1:30 am in Los Angeles
    assert.equal(localDay(oneAm, "America/Los_Angeles", 0), "2026-06-02");
    assert.equal(localDay(oneAm, "America/Los_Angeles", 4), "2026-06-01");
  });
  it("takes time zones by name only", () => {
    assert.deepEqual(["Asia/Tokyo", "UTC", "+09:00", "-05:00", "Mars/Olympus", "", null].map(isTimezone), [true, true, false, false, false, false, false]);
  });
  it("handles clock changes", () => {
    assert.equal(zonedTime("2026-03-08", 12, 0, "America/Los_Angeles").toISOString(), "2026-03-08T19:00:00.000Z");
    assert.equal(zonedTime("2026-03-07", 12, 0, "America/Los_Angeles").toISOString(), "2026-03-07T20:00:00.000Z");
    assert.equal(dayStart(new Date("2026-03-08T20:00:00Z"), "America/Los_Angeles", 0).toISOString(), "2026-03-08T08:00:00.000Z");
    // The hour the day starts at is skipped, comes twice, and is skipped at midnight.
    for (const [zone, hour, noon] of [["America/New_York", 2, "2026-03-08T16:00:00Z"], ["Europe/Berlin", 2, "2026-10-25T11:00:00Z"], ["Europe/London", 1, "2026-10-25T12:00:00Z"], ["America/Havana", 0, "2026-03-08T16:00:00Z"]] as const) {
      const start = dayStart(new Date(noon), zone, hour), day = localDay(new Date(noon), zone, hour);
      assert.deepEqual([localDay(start, zone, hour) === day, localDay(new Date(start.getTime() - 1), zone, hour) < day], [true, true], zone);
    }
  });
  it("counts streaks, and today never breaks one", () => {
    assert.deepEqual(streaks(["2026-01-01", "2026-01-02", "2026-01-03", "2026-02-01", "2026-02-02"], "2026-02-03"), { current: 2, longest: 3 });
    assert.deepEqual(streaks(["2026-02-01"], "2026-02-03"), { current: 0, longest: 1 });
    assert.deepEqual(streaks([], "2026-02-03"), { current: 0, longest: 0 });
  });
});

describe("Japanese", () => {
  const reaches = (word: string, base: string, pos: string[]) => deinflect(word).some((c) => c.term === base && classMatches(c.class, pos));
  it("unwinds inflections", () => {
    for (const [word, base, pos] of [
      ["食べさせられなかった", "食べる", "v1"], ["書いて", "書く", "v5k"], ["行っちゃった", "行く", "v5k-s"], ["勉強していました", "勉強", "vs"], ["来なかった", "来る", "vk"],
      ["美味しくなかった", "美味しい", "adj-i"], ["話したいなら".slice(0, 4), "話す", "v5s"], ["泳いでる", "泳ぐ", "v5g"], ["買わない", "買う", "v5u"], ["見られる", "見る", "v1"],
      ["できれば", "できる", "v1"], ["しよう", "する", "vs-i"], ["読んでしまいました", "読む", "v5m"], ["行こう", "行く", "v5k-s"], ["待ってください", "待つ", "v5t"],
    ] as const) assert.ok(reaches(word, base, [pos]), `${word} should reach ${base}`);
  });
  it("rejects endings the word class cannot have", () => assert.ok(!reaches("書いる", "書う", ["v5u"])));
});

describe("words that can be tapped", () => {
  it("are all those with letters, also where the browser says a line is no word at all", () => {
    // Firefox does for a Japanese line that is one word.
    const firefox = { segment: (line: string) => [...new Intl.Segmenter("ja", { granularity: "word" }).segment(line)].map((s, _, all) => ({ ...s, isWordLike: all.length > 1 && s.isWordLike })) } as unknown as Intl.Segmenter;
    const tappable = (line: string, language = "ja") => splitWords(line, language, firefox).filter((p) => p.isWord).map((p) => p.text);
    assert.deepEqual(["ちょっと", "東京", "コーヒー"].map((line) => tappable(line)), [["ちょっと"], ["東京"], ["コーヒー"]]);
    assert.deepEqual(["！？", "♪", " ", "OK", "12"].flatMap((line) => tappable(line)), []);
    assert.deepEqual(tappable("Bonjour", "fr"), ["Bonjour"]);
  });
});

describe("saved words in a transcript", () => {
  it("knows the video a word was saved from, whatever moment and address the link has", () => {
    assert.equal(videoOf("https://www.youtube.com/watch?v=abcdefghijk&t=12s"), "abcdefghijk");
    assert.equal(videoOf("https://zuke.example.com/watch?c=plex&id=42&t=9"), videoOf("http://localhost:3939/watch?c=plex&id=42"));
    for (const other of ["https://example.com/a", "https://www.youtube.com/playlist?list=PL0123456789", "not a link", null]) assert.equal(videoOf(other), null);
  });
  const saved = (word: string, reading: string | null, pos: string, more: Partial<KnownWord> = {}): KnownWord => ({ ids: ["1"], word, reading, kana: false, pos: pos.split(" "), entries: [], forms: [], videos: [], ...more });
  const split = (line: string, language: string) => [...new Intl.Segmenter(language, { granularity: "word" }).segment(line)].map((s) => ({ text: s.segment, index: s.index, isWord: Boolean(s.isWordLike) }));
  const shown = (line: string, marked: ReturnType<ReturnType<typeof markerFor>>) => {
    assert.equal(marked.map((p) => p.text).join(""), line);
    return marked.map((p) => (p.saved ? `[${p.text}]` : p.text)).join("").replaceAll("][", "");
  };
  const mark = (line: string, words: KnownWord[], language: string) => {
    const marked = markerFor(words, language)(line, split(line, language));
    if (marked.some((p) => p.saved)) assert.ok(mayHold(words, language)(line), "a line with the word in it is never passed over");
    return shown(line, marked);
  };
  /** Where a Japanese line has the letters of one of these words. */
  const written = (line: string, words: KnownWord[]) => {
    const parts = split(line, "ja"), ends = new Set(parts.map((p) => p.index + p.text.length)), find = japaneseAt(words);
    const spots = parts.flatMap((p) => { const range = p.isWord && find(line, p.index, ends); return range ? [0, range[0], range[1] - range[0]] : []; });
    if (spots.length) assert.ok(mayHold(words, "ja")(line), "a line with the word in it is never passed over");
    return shown(line, markerIn([saved("x", null, "n", { entries: [1] })], [{ text: line }], [{ id: 1, word: "x", spots }])(line, parts));
  };

  it("finds a Japanese word in the forms it takes", () => {
    const words = [saved("食べる", "たべる", "v1"), saved("高い", "たかい", "adj-i"), saved("行く", "いく", "v5k-s"), saved("気をつける", "きをつける", "exp v1"), saved("勉強", "べんきょう", "n vs")];
    for (const line of ["[食べたかった]けど、[高かった]ね", "[食べ]に来た", "[行こう]か", "車に[気をつけて]", "[勉強]中"]) assert.equal(written(line.replace(/[[\]]/g, ""), words), line);
  });

  it("does not see a word inside another one", () => {
    const words = [saved("人", "ひと", "n"), saved("飲む", "のむ", "v5m"), saved("橋", "はし", "n"), saved("歯", "は", "n")];
    for (const line of ["人間はあの[人]だ", "飲み物", "はしるのが好き", "これは"]) assert.equal(written(line.replace(/[[\]]/g, ""), words), line);
  });

  it("recognizes kana when the word was saved that way, or is long enough", () => {
    assert.equal(written("ねこがいる", [saved("猫", "ねこ", "n")]), "ねこがいる");
    assert.equal(written("ねこがいる", [saved("猫", "ねこ", "n", { kana: true })]), "[ねこ]がいる");
    assert.equal(written("シロクマさん", [saved("白熊", "しろくま", "n")]), "[シロクマ]さん");
  });

  it("highlights a Japanese word only where the dictionary found it, and nouns inside longer ones", () => {
    const words = [saved("する", null, "vs-i", { kana: true, entries: [1] }), saved("話", "はなし", "n", { entries: [2] }), saved("動物", "どうぶつ", "n", { entries: [3] }), saved("本当", "ほんとう", "n", { entries: [4] }), saved("聞く", "きく", "v5k", { entries: [5] })];
    const lines = ["旅行も外していいよ", "仕事をしてる", "話します、話が", "動物園は本当に", "聞き取れた"].map((text) => ({ text }));
    const marker = markerIn(words, lines, [
      { id: 1, word: "する", spots: [1, 3, 3] }, { id: 2, word: "話", spots: [2, 5, 1] }, { id: 11, word: "外す", spots: [0, 3, 3] }, { id: 12, word: "話す", spots: [2, 0, 4] },
      { id: 13, word: "動物園", spots: [3, 0, 3] }, { id: 14, word: "本当に", spots: [3, 4, 3] }, { id: 15, word: "聞き取る", spots: [4, 0, 5] },
    ]);
    assert.deepEqual(lines.map(({ text }) => shown(text, marker(text, split(text, "ja")))), ["旅行も外していいよ", "仕事を[してる]", "話します、[話]が", "[動物]園は[本当]に", "聞き取れた"]);
  });

  it("finds words of other languages by their listed forms", () => {
    assert.equal(mark("Hablaba a lo largo de la calle", [saved("hablar", null, "v", { forms: ["hablaba"] }), saved("a lo largo de", null, "phrase")], "es"), "[Hablaba] [a lo largo de] la calle");
    assert.equal(mark("C'est l'homme", [saved("homme", null, "n")], "fr"), "C'est l'[homme]");
  });

  it("tells words apart that are only written the same", () => {
    assert.ok(sameWord({ word: "生", reading: "なま" }, { word: "生", reading: "なま、き" }));
    assert.ok(!sameWord({ word: "生", reading: "なま" }, { word: "生", reading: "せい" }));
  });
});

describe("frame timing", () => {
  /** One packet for each frame, with the time it is shown and the time it is decoded. */
  const segment = (frames: [shown: number, decoded: number][]) =>
    Buffer.concat(frames.map(([shown, decoded]) => {
      const time = (mark: number, t: number) => [mark | (Math.floor(t / 2 ** 30) << 1) | 1, (t >> 22) & 255, ((t >> 14) & 254) | 1, (t >> 7) & 255, ((t << 1) & 254) | 1];
      return Buffer.concat([Buffer.from([0x47, 0x41, 0, 0x10, 0, 0, 1, 0xe0, 0, 0, 0x80, 0xc0, 10, ...time(0x30, shown), ...time(0x10, decoded)])], 188);
    }));
  const shownIn = (b: Buffer) => Array.from({ length: b.length / 188 }, (_, i) => b.subarray(i * 188 + 13)).map((t) => ((t[0]! >> 1) & 7) * 2 ** 30 + (t[1]! << 22) + ((t[2]! >> 1) << 15) + (t[3]! << 7) + (t[4]! >> 1));
  const gaps = (b: Buffer) => { const s = shownIn(b).sort((x, y) => x - y); return new Set(s.slice(1).map((t, i) => t - s[i]!)); };
  const ms = (frame: number, rate: number) => Math.round((frame * 1000) / rate) * 90;
  const start = 2 ** 30 + 900_000;
  const film = (count: number, rate: number) => segment(Array.from({ length: count }, (_, i) => [start + ms((i % 2 ? i - 1 : i + 1) + 2, rate), start + ms(i, rate)]));

  it("puts frames kept in whole milliseconds back on their exact time", () => {
    for (const [rate, expected] of [[24000 / 1001, [3753, 3754]], [30000 / 1001, [3003]], [60, [1500]]] as const) {
      const b = film(240, rate);
      const before = shownIn(b);
      assert.ok(gaps(b).size > 1);
      assert.equal(steady(b), true);
      assert.deepEqual([...gaps(b)].sort(), expected);
      assert.ok(shownIn(b).every((t, i) => Math.abs(t - before[i]!) <= 92), "within a millisecond");
      assert.equal(steady(b), false);
    }
  });
  it("leaves alone what is steady already, has no steady rate, or is not video it knows", () => {
    const same = (b: Buffer) => { const copy = Buffer.from(b); assert.equal(steady(b), false); assert.ok(copy.equals(b)); };
    same(film(240, 25));
    same(film(10, 24000 / 1001));
    same(segment(Array.from({ length: 100 }, (_, i) => [start + i * 3753 + ((i * 7919) % 1500), start + i * 3000])));
    same(Buffer.from("not a transport stream"));
    same(Buffer.alloc(0));
  });
});

describe("video without its picture", () => {
  const packet = (id: number, starts: boolean, content: number[]) => Buffer.concat([Buffer.from([0x47, (starts ? 0x40 : 0) | (id >> 8), id & 255, 0x10, ...content]), Buffer.alloc(188, 0xff)], 188);
  const table = (kind: number, rest: number[]) => [0, kind, 0xb0, rest.length + 4, ...rest, 0, 0, 0, 0];
  const contents = packet(0, true, table(0, [0, 1, 0xc1, 0, 0, 0, 1, 0xf0, 0x00]));
  /** Says that the picture has the clock. */
  const list = (...streams: number[][]) => packet(0x1000, true, table(2, [0, 1, 0xc1, 0, 0, 0xe1, 0x00, 0xf0, 0, ...streams.flat()]));
  const picture = [0x1b, 0xe1, 0x00, 0xf0, 0], sound = [0x0f, 0xe1, 0x01, 0xf0, 6, 0x0a, 4, 0x6a, 0x70, 0x6e, 0];
  const piece = Buffer.concat([contents, list(picture, sound), packet(0x100, true, [1]), packet(0x101, true, [2]), packet(0x100, false, [3]), packet(0x101, false, [4])]);

  it("keeps the sound, and names nothing else", () => {
    const out = soundOnly(piece)!;
    assert.equal(out.length, 4 * 188);
    assert.ok(out.subarray(0, 188).equals(contents));
    assert.deepEqual([...out.subarray(188 + 4, 188 + 4 + 28)], [0, 2, 0xb0, 9 + sound.length + 4, 0, 1, 0xc1, 0, 0, 0xff, 0xff, 0xf0, 0, ...sound, ...out.subarray(188 + 4 + 24, 188 + 4 + 28)]);
    assert.ok(out.subarray(2 * 188).equals(Buffer.concat([packet(0x101, true, [2]), packet(0x101, false, [4])])));
  });
  it("writes the checksum of the new list", () => {
    // From the standard: over a table and its checksum together it comes to nothing.
    let left = 0xffffffff;
    for (const byte of soundOnly(piece)!.subarray(188 + 5, 188 + 5 + 27)) for (let bit = 7; bit >= 0; bit--) left = (left << 1) ^ (((left >>> 31) ^ ((byte >> bit) & 1)) * 0x04c11db7);
    assert.equal(left >>> 0, 0);
  });
  it("gives up on what has no sound, or is not such a stream", () => {
    for (const b of [Buffer.concat([contents, list(picture), packet(0x100, true, [1])]), Buffer.concat([contents, packet(0x100, true, [1])]), Buffer.from("not a transport stream"), Buffer.alloc(0)]) assert.equal(soundOnly(b), null);
  });
});
