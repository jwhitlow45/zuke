import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCsv, readNetflixCsv, readTakeout, readZukeCsv, toCsv } from "../lib/imports";
import { classMatches, deinflect } from "../lib/japanese";
import { clockSeconds, readFeed } from "../lib/links";
import { readChunks } from "../lib/sources/youtubeTv";
import { streaks } from "../lib/stats";
import { dayStart, localDay, zonedTime } from "../lib/time";
import { chooseTrack, readJson3 } from "../lib/transcripts";
import { isoDurationSeconds, readPlayerResponse, youtubeIds } from "../lib/youtube";
import { pageForLink, startSeconds } from "../lib/youtubeIds";

describe("files", () => {
  it("parses quoted CSV and survives a round trip", () => {
    const text = toCsv(["title", "minutes"], [['He said "hi", then\nleft', "5"], ["=cmd()", "1"]]);
    const rows = parseCsv(text);
    assert.equal(rows[0]!.title, 'He said "hi", then\nleft');
    assert.equal(rows[1]!.title, "'=cmd()");
  });
  it("reads Zuke's CSV with only a title and minutes, and names the bad line", () => {
    const [e] = readZukeCsv("date,title,minutes\n2026-03-08,Podcast,30\n", ["ja"], "America/Los_Angeles");
    assert.deepEqual([e!.language, e!.seconds, e!.category, e!.occurred_at.toISOString()], ["ja", 1800, "watching", "2026-03-08T19:00:00.000Z"]);
    assert.throws(() => readZukeCsv("title,minutes\nok,5\nbad,-3\n", ["ja"], "UTC"), /Line 3/);
  });
  it("reads Netflix sessions into review, without trailers or other profiles", () => {
    const csv = `Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country
J,2026-01-02 03:04:05,00:23:11,,Midnight Diner: Season 1: Tan-men (Episode 1),,TV,,,US
J,2026-01-02 03:00:00,00:01:30,,Trailer,TRAILER,TV,,,US
Other,2026-01-02 03:04:05,00:20:00,,The Crown,,TV,,,US
J,2020-01-02 03:04:05,00:20:00,,Old,,TV,,,US`;
    const { entries, profiles } = readNetflixCsv(csv, "J", new Date("2025-01-01"));
    assert.deepEqual(profiles, ["J", "Other"]);
    assert.equal(entries.length, 1);
    assert.deepEqual([entries[0]!.series, entries[0]!.seconds, entries[0]!.status], ["Midnight Diner", 1391, "review"]);
    assert.throws(() => readNetflixCsv("Title,Date\nX,1/1/26\n", null, new Date(0)), /ViewingActivity/);
  });
  it("reads Takeout, leaving out ads and removed videos", () => {
    const items = readTakeout(JSON.stringify([
      { title: "Watched A", titleUrl: "https://www.youtube.com/watch?v=jNQXAC9IVRw", time: "2026-02-01T00:00:00Z" },
      { title: "Watched Ad", titleUrl: "https://www.youtube.com/watch?v=jNQXAC9IVRx", time: "2026-02-01T00:00:00Z", details: [{ name: "From Google Ads" }] },
      { title: "Watched a video that has been removed", time: "2026-02-01T00:00:00Z" },
    ]), new Date(0));
    assert.deepEqual(items.map((i) => i.title), ["A"]);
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
    for (const [value, seconds] of [["90", 90], ["90s", 90], ["1h2m3s", 3723], ["", 0], [null, 0], ["soon", 0]] as const) assert.equal(startSeconds(value), seconds);
  });
  it("prefers the language YouTube heard over the one the title suggests", () => {
    const page = (captionTracks: object[], title = "日本語のタイトルです") =>
      `var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails: { videoId: "jNQXAC9IVRw", title, author: "Ch", lengthSeconds: "100" }, captions: { playerCaptionsTracklistRenderer: { captionTracks } } })};</script>`;
    const heard = readPlayerResponse(page([{ languageCode: "en", kind: "asr" }]))!;
    assert.deepEqual([heard.language, heard.likelyLanguage, heard.seconds], ["en", "ja", 100]);
    assert.equal(readPlayerResponse(page([{ languageCode: "ja" }]))!.language, "ja");
    assert.equal(readPlayerResponse(page([]))!.language, null);
    assert.equal(isoDurationSeconds("PT1H2M3S"), 3723);
  });
  it("never offers a machine translated transcript", () => {
    const t = [{ ext: "json3", url: "u" }];
    assert.equal(chooseTrack({}, { ja: t, "en-orig": t }, "ja"), null);
    assert.deepEqual(chooseTrack({}, { "ja-orig": t, en: t }, "ja"), { url: "u", automatic: true });
    assert.deepEqual(chooseTrack({ "ja-JP": t }, { "ja-orig": t }, "ja"), { url: "u", automatic: false });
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
  it("handles clock changes", () => {
    assert.equal(zonedTime("2026-03-08", 12, 0, "America/Los_Angeles").toISOString(), "2026-03-08T19:00:00.000Z");
    assert.equal(zonedTime("2026-03-07", 12, 0, "America/Los_Angeles").toISOString(), "2026-03-07T20:00:00.000Z");
    assert.equal(dayStart(new Date("2026-03-08T20:00:00Z"), "America/Los_Angeles", 0).toISOString(), "2026-03-08T08:00:00.000Z");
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
