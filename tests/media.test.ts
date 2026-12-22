import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { rewritePlaylist } from "../lib/media";
import { jellyfin } from "../lib/sources/jellyfin";
import { plex } from "../lib/sources/plex";
import { decodeSubtitles, readSubtitles } from "../lib/subtitles";

test("srt: tags, two rows, and windows line endings", () => {
  assert.deepEqual(readSubtitles("\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>今日は</i>\r\n暑い\r\n\r\n2\r\n00:01:02,000 --> 00:01:04,250\r\nはい&amp;うん\r\n"), [
    { start: 1.5, end: 3, text: "今日は 暑い" }, { start: 62, end: 64.25, text: "はい&うん" },
  ]);
});

test("vtt: header, settings, and short clocks", () => {
  assert.deepEqual(readSubtitles("WEBVTT\n\nNOTE hello\n\nintro\n00:01.000 --> 00:02.000 align:start\n<v Aki>やあ\n"), [{ start: 1, end: 2, text: "やあ" }]);
});

test("ass: commas in the text, drawings, and stacked copies", () => {
  const event = (start: string, text: string) => `Dialogue: 0,${start},0:00:05.00,Default,,0,0,0,,${text}`;
  const file = `[Script Info]\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${[event("0:00:01.00", "{\\an8}ええ, そう\\Nだよ"), event("0:00:01.00", "{\\blur3}ええ, そう\\Nだよ"), event("0:00:02.00", "{\\p1}m 0 0 l 10 10{\\p0}")].join("\n")}`;
  assert.deepEqual(readSubtitles(file), [{ start: 1, end: 5, text: "ええ, そう だよ" }]);
});

test("srt: no blank lines between cues, and written out characters", () => {
  assert.deepEqual(readSubtitles("1\n00:00:01,000 --> 00:00:02,000\nit&#39;s &apos;a&#x27;\n2\n00:00:03,000 --> 00:00:04,000\n42\n\n3\n00:00:05,000 --> 00:00:06,000\n\0b&#0;\n").map((l) => l.text), ["it's 'a'", "42", "b&#0;"]);
});

test("subtitles in shift jis, euc-jp, and utf-16", () => {
  assert.equal(decodeSubtitles(Buffer.from([0x82, 0xa0])), "あ");
  assert.equal(decodeSubtitles(Buffer.from([0xa4, 0xb3, 0xa4, 0xf3, 0xa4, 0xcb, 0xa4, 0xc1, 0xa4, 0xcf])), "こんにちは");
  assert.equal(decodeSubtitles(Buffer.from([0xff, 0xfe, 0x42, 0x30])), "あ");
});

test("playlists lead back here and lose their tokens", () => {
  const text = '#EXTM3U\n#EXT-X-MAP:URI="hls1/main/-1.mp4?ApiKey=secret&a=1"\n#EXTINF:6,\nhls1/main/0.ts?api_key=secret\n/media/Videos/1/hls1/main/1.ts\n';
  assert.equal(
    rewritePlaylist(text, "http://server:8096/media/Videos/1/main.m3u8?x=1", "http://server:8096/media/", "/api/media/c/hls"),
    '#EXTM3U\n#EXT-X-MAP:URI="/api/media/c/hls/Videos/1/hls1/main/-1.mp4?a=1"\n#EXTINF:6,\n/api/media/c/hls/Videos/1/hls1/main/0.ts\n/api/media/c/hls/Videos/1/hls1/main/1.ts\n',
  );
});

test("only streams pass through", () => {
  const allowed = (source: typeof plex, path: string) => source.library!.streamable.test(path);
  for (const path of ["/video/:/transcode/universal/session/ab12/base/index.m3u8", "/video/:/transcode/universal/session/ab12/base/00012.ts", "/video/:/transcode/universal/session/ab12/base/header"]) assert.ok(allowed(plex, path), path);
  for (const path of ["/library/sections", "/:/prefs", "/video/:/transcode/universal/session/../../x", "/video/:/transcode/universal/session/a/b/c/d", "/video/:/transcode/universal/start.m3u8"]) assert.ok(!allowed(plex, path), path);
  for (const path of ["/Videos/ab12/main.m3u8", "/Videos/ab12/hls1/main/-1.mp4", "/Videos/18/hls1/main/21.ts", "/emby/Videos/18/main.m3u8"]) assert.ok(allowed(jellyfin, path), path);
  for (const path of ["/Users", "/System/Info", "/Videos/1/stream", "/Videos/1/../../Users/x.json", "/Items/1/Download"]) assert.ok(!allowed(jellyfin, path), path);
});

test("jellyfin and emby convert for safari's own player and copy for the rest", async () => {
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/Users") return res.end(JSON.stringify([{ Id: "u1", Name: "aki" }]));
    res.end(JSON.stringify({ Id: "18", Name: "Episode", Type: "Episode", MediaSources: [{ Id: "ms18" }], MediaStreams: [{ Index: 0, Type: "Video", Codec: "hevc" }] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const c = { id: "jf-play", user_id: "u", type: "jellyfin", name: "Jellyfin", config: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, account: "aki" }, secret: "s", state: {}, allow_private: true };
  const query = async (exact: boolean) => new URL(await jellyfin.library!.play(c, "18", { audio: null, session: "s1", hevc: true, exact }), "http://x").searchParams;
  try {
    const safari = await query(true);
    assert.equal(safari.get("AllowVideoStreamCopy"), "false");
    assert.equal(safari.get("AllowAudioStreamCopy"), "false");
    assert.equal(safari.get("VideoCodec"), "h264");
    assert.equal(safari.get("SegmentContainer"), "ts");
    const other = await query(false);
    assert.equal(other.get("AllowVideoStreamCopy"), null);
    assert.equal(other.get("AllowAudioStreamCopy"), null);
    assert.equal(other.get("VideoCodec"), "h264,hevc");
  } finally {
    server.close();
  }
});
