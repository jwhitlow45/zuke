import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { matroskaSubtitles } from "../lib/matroska";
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

test("jellyfin's subtitles for signs only are the last choice, whether marked or only named so", async () => {
  let partial: object = {};
  const server = http.createServer((req, res) => {
    if (req.url === "/Users") return res.end(JSON.stringify([{ Id: "u1", Name: "aki" }]));
    const file = /Subtitles\/(\d)\/Stream\.srt$/.exec(req.url!)?.[1];
    if (file) return res.end(`1\n00:00:01,000 --> 00:00:02,000\n${file === "3" ? "Everything" : "Signs"}\n`);
    const track = { Type: "Subtitle", Language: "eng", IsTextSubtitleStream: true };
    res.end(JSON.stringify({ Id: "18", Type: "Episode", MediaSources: [{ Id: "ms18" }], MediaStreams: [{ ...track, Index: 2, ...partial }, { ...track, Index: 3, Title: "English" }] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const connection = { id: "signs", config: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, account: "aki" }, secret: "k", allow_private: true } as unknown as Parameters<NonNullable<typeof jellyfin.library>["subtitles"]>[0];
  try {
    for (partial of [{ IsForced: true }, { Title: "Signs & Songs" }, { Title: "English (Forced)" }]) {
      assert.deepEqual((await jellyfin.library!.subtitles(connection, "18", "en"))?.map((l) => l.text), ["Everything"], JSON.stringify(partial));
    }
  } finally {
    server.close();
  }
});

test("jellyfin and emby convert for safari's own player and copy for the rest", async () => {
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/Users") return res.end(JSON.stringify([{ Id: "u1", Name: "aki" }]));
    res.end(JSON.stringify({ Id: "18", Name: "Episode", Type: "Episode", MediaSources: [{ Id: "ms18", Bitrate: 9_000_000 }], MediaStreams: [{ Index: 0, Type: "Video", Codec: "hevc", Width: 1920, Height: 1080 }] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const c = { id: "jf-play", user_id: "u", type: "jellyfin", name: "Jellyfin", config: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, account: "aki" }, secret: "s", state: {}, allow_private: true };
  const query = async (exact: boolean, quality: 720 | 1080 | null = null) => new URL(await jellyfin.library!.play(c, "18", { audio: null, session: "s1", hevc: true, exact, quality }), "http://x").searchParams;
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
    const sized = (q: URLSearchParams) => ["AllowVideoStreamCopy", "VideoCodec", "MaxWidth", "MaxHeight", "VideoBitrate", "AudioBitrate"].map((k) => q.get(k));
    assert.deepEqual(sized(await query(false, 720)), ["false", "h264", "1280", "720", "3808000", "192000"], "4000 kbit/s together");
    assert.deepEqual(sized(await query(false, 1080)), sized(other), "no fewer lines than the file has");
  } finally {
    server.close();
  }
});

test("jellyfin is asked anew who has the name for an import, and for the library after a while", async (t) => {
  const first = "u1", second = "u2", asked: string[] = [];
  let id = first;
  const server = http.createServer((req, res) => {
    asked.push(req.url!.split("?")[0]!);
    res.end(JSON.stringify(req.url === "/Users" ? [{ Id: id, Name: "aki" }] : { Id: "18", Items: [] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const c = { id: "jf-past", user_id: "u", type: "jellyfin", name: "Jellyfin", config: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, account: "aki" }, secret: "s", state: {}, allow_private: true };
  const play = () => jellyfin.library!.play(c, "18", { audio: null, session: "s1", hevc: false, exact: false, quality: null });
  try {
    await play();
    id = second;
    await jellyfin.history!(c, { targets: ["ja"], rules: [], countSubtitles: true } as unknown as Parameters<NonNullable<typeof jellyfin.history>>[1], { since: null, before: new Date(), cursor: null });
    await play();
    assert.deepEqual(asked, ["/Users", `/Users/${first}/Items/18`, "/Users", `/Users/${second}/Items`, `/Users/${second}/Items/18`]);
    id = first;
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 11 * 60_000 });
    asked.length = 0;
    await play();
    await play();
    assert.deepEqual(asked, ["/Users", `/Users/${first}/Items/18`, `/Users/${first}/Items/18`]);
  } finally {
    server.close();
  }
});

/** A small MKV with one Japanese subtitle in each of its clusters, two seconds long and five apart. */
function mkv({ indexed, indexFirst = false, packed }: { indexed: boolean; indexFirst?: boolean; packed?: (text: string) => Buffer }): Buffer {
  const id = (n: number) => { const hex = n.toString(16); return Buffer.from(hex.padStart(hex.length + (hex.length % 2), "0"), "hex"); };
  const num = (n: number, bytes = 4) => { const b = Buffer.alloc(bytes); b.writeUIntBE(n, 0, bytes); return b; };
  const el = (n: number, ...parts: Buffer[]) => { const data = Buffer.concat(parts), size = Buffer.alloc(8); size.writeBigUInt64BE((1n << 56n) | BigInt(data.length)); return Buffer.concat([id(n), size, data]); };
  const info = el(0x1549a966, el(0x2ad7b1, num(1_000_000)));
  const packing = packed ? [el(0x6d80, el(0x6240, el(0x5034, el(0x4254, num(0, 1)))))] : [];
  const track = (number: number, type: number, codec: string) => el(0xae, ...packing, el(0xd7, num(number, 1)), el(0x83, num(type, 1)), el(0x86, Buffer.from(codec)), el(0x22b59c, Buffer.from("jpn")));
  const tracks = el(0x1654ae6b, track(1, 1, "V_MPEG4/ISO/AVC"), track(2, 17, "S_TEXT/UTF8"));
  const clusters = Array.from({ length: 6 }, (_, i) => {
    const before = Buffer.concat([el(0xe7, num(i * 5000)), el(0xa3, Buffer.from([0x81, 0, 0, 0x80]), Buffer.alloc(3000, 7))]);
    return { relative: before.length, data: el(0x1f43b675, before, el(0xa0, el(0xa1, Buffer.from([0x82, 0, 100, 0]), packed?.(`行${i}`) ?? Buffer.from(`行${i}`)), el(0x9b, num(2000)))) };
  });
  // Every number has a fixed width, so writing it all once shows where each part ends up.
  const write = (index: number, places: number[]) => {
    const cues = el(0x1c53bb6b, ...clusters.map((c, i) => el(0xbb, el(0xb3, num(i * 5000 + 100)), el(0xb7, el(0xf7, num(indexed ? 2 : 1, 1)), el(0xf1, num(places[i] ?? 0)), el(0xf0, num(c.relative))))));
    const front = [el(0x114d9b74, el(0x4dbb, el(0x53ab, id(0x1c53bb6b)), el(0x53ac, num(index)))), info, tracks];
    const parts: Buffer[] = [...front, ...(indexFirst ? [cues] : []), ...clusters.map((c) => c.data), ...(indexFirst ? [] : [cues])];
    const at = (part: Buffer) => parts.slice(0, parts.indexOf(part)).reduce((sum, p) => sum + p.length, 0);
    return { index: at(cues), places: clusters.map((c) => at(c.data)), segment: el(0x18538067, ...parts) };
  };
  const first = write(0, []);
  return Buffer.concat([el(0x1a45dfa3, el(0x4282, Buffer.from("matroska"))), write(first.index, first.places).segment]);
}

test("mkv: subtitles from a whole file, and none from one that is only partly downloaded", async () => {
  let read = 0;
  const lines = async (bytes: Buffer) => {
    read = 0;
    return (await matroskaSubtitles({
      read: async (start, length) => bytes.subarray(start, start + length),
      stream: async (start) => (async function* () { for (let at = start; at < bytes.length; at += 4096) { read += 4096; yield bytes.subarray(at, at + 4096); } })(),
    }, (tracks) => tracks.find((t) => t.language === "jpn")))?.map((l) => [l.text, l.start, l.end]);
  };
  const all = Array.from({ length: 6 }, (_, i) => [`行${i}`, i * 5 + 0.1, i * 5 + 2.1]);
  assert.deepEqual(await lines(mkv({ indexed: true, indexFirst: true })), all);
  assert.deepEqual(await lines(mkv({ indexed: true, packed: (text) => deflateSync(text) })), all);
  const huge = deflateSync(Buffer.alloc(40_000_000, "a"));
  await assert.rejects(lines(mkv({ indexed: true, packed: () => huge })), "no subtitle is 40 MB long");
  for (const file of [mkv({ indexed: true }), mkv({ indexed: false })]) {
    assert.deepEqual(await lines(file), all);
    // A download that keeps room for the whole file leaves zeros where nothing has arrived yet.
    const partly = Buffer.concat([file.subarray(0, Math.floor(file.length * 0.6)), Buffer.alloc(2_000_000)]);
    // What it has so far would be kept for good, without the rest.
    await assert.rejects(lines(partly), /^Error: That video could not be read\.$/);
    assert.ok(read < 100_000, `went on through ${read} bytes of nothing`);
    await assert.rejects(lines(file.subarray(0, Math.floor(file.length * 0.6))), /^Error: That video could not be read\.$/);
    // Every line comes before the index, so one that is cut short does no harm.
    assert.deepEqual(await lines(file.subarray(0, file.length - 10)), all);
  }
  const front = mkv({ indexed: true, indexFirst: true });
  for (const share of [0.3, 0.6, 0.99]) {
    const arrived = front.subarray(0, Math.floor(front.length * share));
    for (const partly of [arrived, Buffer.concat([arrived, Buffer.alloc(front.length - arrived.length)])]) {
      if (share === 0.99 && partly.length === front.length) continue; // Only the end of the last line is missing.
      await assert.rejects(lines(partly), /^Error: That video could not be read\.$/, `${share}`);
    }
  }
});
