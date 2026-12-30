import assert from "node:assert/strict";
import { test } from "node:test";
import { askedTwice, readInfo, YoutubeRefused, type SoundFormat, type VideoInfo } from "../lib/youtube";
import { chooseSound, playlistOf, readIndex, steadily } from "../lib/youtubeSound";

const box = (type: string, content: Buffer) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(content.length + 8);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, content]);
};
const u32 = (...values: number[]) => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeUInt32BE(v, i * 4)); return b; };
const u64 = (value: number) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(value)); return b; };
const count = (n: number) => { const b = Buffer.alloc(4); b.writeUInt16BE(n, 2); return b; };
const entries = (...pieces: [size: number, length: number][]) => Buffer.concat(pieces.map(([size, length]) => u32(size, length, 0x90000000)));
const start = [box("ftyp", Buffer.from("dash")), box("moov", Buffer.alloc(100))];

test("finds every piece of a sound from the index in the file", () => {
  const short = Buffer.concat([...start, box("sidx", Buffer.concat([u32(0, 1, 44100, 0, 0), count(2), entries([5000, 441000], [300, 22050])])), box("moof", Buffer.alloc(20))]);
  const head = 12 + 108, first = head + 8 + 20 + 4 + 24;
  assert.deepEqual(readIndex(short), { head, pieces: [{ offset: first, size: 5000, seconds: 10 }, { offset: first + 5000, size: 300, seconds: 0.5 }] });

  const long = Buffer.concat([...start, box("sidx", Buffer.concat([u32(0x01000000, 1, 1000), u64(0), u64(16), count(1), entries([700, 9000])]))]);
  assert.deepEqual(readIndex(long), { head, pieces: [{ offset: long.length + 16, size: 700, seconds: 9 }] });
});

test("says so when the index is missing or cut off", () => {
  assert.equal(readIndex(Buffer.concat(start)), null);
  assert.equal(readIndex(Buffer.concat([...start, box("sidx", Buffer.concat([u32(0, 1, 44100, 0, 0), count(2), entries([5000, 441000], [300, 22050])]))]).subarray(0, -4)), null);
  assert.equal(readIndex(Buffer.from("not a video at all")), null);
});

test("picks the sound YouTube's player would play, in a form an iPhone reads", () => {
  const sound = (format_id: string, more: Partial<SoundFormat> = {}): SoundFormat => ({ format_id, url: format_id, protocol: "https", container: "m4a_dash", acodec: "mp4a.40.2", abr: 129, language: "ja", language_preference: -1, ...more });
  const id = (formats: SoundFormat[], language = "ja") => chooseSound(formats, language)?.format_id;
  assert.equal(id([sound("139", { abr: 48 }), sound("140-drc", { abr: 130 }), sound("140"), sound("251", { container: "webm_dash", acodec: "opus" }), sound("18", { container: undefined })]), "140");
  const dubbed = [sound("140-0", { language: "en-US", language_preference: 10 }), sound("140-1"), sound("140-2", { language: "ko" })];
  assert.equal(id(dubbed), "140-1");
  assert.equal(id(dubbed, "de"), "140-0");
  assert.equal(id([sound("140", { language: null })], "de"), "140");
  assert.equal(id([sound("233", { protocol: "m3u8_native", container: undefined })]), undefined);
});

test("writes a list of pieces that starts at the second the phone was locked", () => {
  const list = playlistOf({ head: 100, pieces: [{ offset: 200, size: 5, seconds: 9.985 }, { offset: 205, size: 5, seconds: 3.2 }] }, "/api/youtube/abc/sound", "ja", 12.3456);
  assert.equal(list, `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-TARGETDURATION:10
#EXT-X-START:TIME-OFFSET=12.35,PRECISE=YES
#EXT-X-MAP:URI="/api/youtube/abc/sound/start?language=ja"
#EXTINF:9.985,
/api/youtube/abc/sound/0?language=ja
#EXTINF:3.200,
/api/youtube/abc/sound/1?language=ja
#EXT-X-ENDLIST
`);
});

test("asks YouTube once more after a refusal, and no more than that", async () => {
  let asked = 0;
  const failing = (times: number, how: () => Error) => async () => { if (asked++ < times) throw how(); return "sound"; };
  assert.equal(await askedTwice(failing(1, () => new YoutubeRefused("bot")), 0), "sound");
  asked = 0;
  await assert.rejects(askedTwice(failing(9, () => new YoutubeRefused("bot")), 0), /bot/);
  assert.equal(asked, 2);
  asked = 0;
  await assert.rejects(askedTwice(failing(9, () => new Error("Private video")), 0), /Private/);
  assert.equal(asked, 1);
});

test("reads what a video is from the answer its transcript and sound come from", () => {
  const read = (info: VideoInfo) => { const video = readInfo("abcdefghijk", { title: "A title", channel: "Ch", duration: 61, ...info }); return [video?.language, video?.likelyLanguage, video?.music, video?.seconds]; };
  const heard = (...keys: string[]) => ({ automatic_captions: Object.fromEntries(keys.map((k) => [k, []])) });
  const audio = (language: string, language_preference: number) => ({ format_id: language, url: "", language, language_preference });
  assert.deepEqual(read({ ...heard("en", "ja-orig", "ja"), categories: ["Music"] }), ["ja", null, true, 61]);
  assert.deepEqual(read({ ...heard("ja-orig", "en-US-orig"), categories: ["Education"] }), [null, null, false, 61]);
  assert.deepEqual(read({ ...heard("ja-orig", "en-US-orig"), formats: [audio("ja", -1), audio("en-US", 10)] }), ["en", null, undefined, 61]);
  assert.deepEqual(read({ title: "動画です", subtitles: { "ja-x5YFpvug5sY": [], live_chat: [] } }), ["ja", "ja", undefined, 61]);
  assert.deepEqual(read({ subtitles: { fr: [] }, duration: null }), [null, "fr", undefined, 0]);
  assert.equal(readInfo("abcdefghijk", {}), null);
});

test("hands out a few pieces at once and then one at a time", () => {
  let now = 1_000_000;
  const { wait } = steadily(2_000, 3, () => now);
  assert.deepEqual([wait(), wait(), wait(), wait(), wait()], [0, 0, 0, 2_000, 4_000]);
  now += 60_000;
  assert.deepEqual([wait(), wait(), wait(), wait()], [0, 0, 0, 2_000]);
});

test("does not let somebody who starts to listen wait for what was asked for before", () => {
  let now = 1_000_000;
  const { wait, begin } = steadily(2_000, 5, () => now);
  begin();
  assert.deepEqual(Array.from({ length: 9 }, wait), [0, 0, 0, 0, 0, 2_000, 4_000, 6_000, 8_000]);
  now += 1_000;
  begin();
  assert.deepEqual([wait(), wait(), wait(), wait()], [0, 0, 0, 2_000]);
});
