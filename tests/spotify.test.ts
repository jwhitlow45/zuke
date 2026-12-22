import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Rule } from "../lib/decide";
import { playedSongs, songLanguage, type Played } from "../lib/sources/spotify";

const song = (name: string, artist: string, isrc?: string, album = "Single") => ({ name, artists: [{ id: null, name: artist }], album: { name: album }, external_ids: isrc ? { isrc } : undefined });
const rule = (action: Rule["action"], value: string, language: string | null = null): Rule => ({ action, language, scope: "series", value });

describe("the language of a song", () => {
  it("is settled by kana or hangul in the title, artist, or album", () => {
    assert.deepEqual(songLanguage(song("マリーゴールド", "Aimyon"), [], ["ja"]), { language: "ja" });
    assert.deepEqual(songLanguage(song("Dynamite", "방탄소년단"), [], ["ja"]), { language: "ko" });
    assert.deepEqual(songLanguage(song("Lemon", "Kenshi Yonezu", "USSM11800001", "STRAY SHEEPの歌"), [], ["ja"]), { language: "ja" });
  });
  it("is guessed from the country in the ISRC, only for a language being learned", () => {
    assert.deepEqual(songLanguage(song("Lemon", "Kenshi Yonezu", "JPU901800001"), [], ["ja"]), { language: "ja", guessedFrom: "Japan" });
    assert.deepEqual(songLanguage(song("Lemon", "Kenshi Yonezu", "jpu901800001"), [], ["ja"]), { language: "ja", guessedFrom: "Japan" });
    assert.equal(songLanguage(song("Lemon", "Kenshi Yonezu", "JPU901800001"), [], ["ko"]), null);
    assert.equal(songLanguage(song("Lemon", "Kenshi Yonezu", "USSM11800001"), [], ["ja"]), null);
    assert.equal(songLanguage(song("Lemon", "Kenshi Yonezu"), [], ["ja"]), null);
    // Not a country code, and not something that happens to be a key of a plain object.
    assert.equal(songLanguage(song("Lemon", "Kenshi Yonezu", "1234"), [], ["ja"]), null);
  });
  it("follows an answer remembered for the artist over any guess", () => {
    assert.deepEqual(songLanguage(song("Lemon", "Kenshi Yonezu", "JPU901800001"), [rule("assume", "kenshi yonezu", "ja")], ["ja"]), { language: "ja" });
    assert.equal(songLanguage(song("Lemon", "Kenshi Yonezu", "JPU901800001"), [rule("skip", "Kenshi Yonezu")], ["ja"]), null);
    assert.equal(songLanguage(song("マリーゴールド", "Aimyon"), [rule("skip", "Aimyon")], ["ja"]), null);
  });
});

describe("songs read from the recently played list", () => {
  const at = (minute: number) => Date.parse("2026-12-21T22:00:00Z") + minute * 60_000;
  const play = (id: string, name: string, minutes: number, endedAt: number, isrc?: string): Played => ({
    played_at: new Date(at(endedAt)).toISOString(),
    track: { type: "track", id, name, duration_ms: minutes * 60_000, artists: [{ id: null, name: "Artist" }], album: { name: "Single" }, external_ids: isrc ? { isrc } : undefined, external_urls: { spotify: `https://open.spotify.com/track/${id}` } },
  });
  const context = { rules: [], targets: ["ja"] };

  it("counts each back from when it ended, to the end of the one before and at most its length", () => {
    const items = [play("c", "マリーゴールド", 4, 12), play("a", "Lemon", 4, 4, "JPU901800001"), play("b", "Idol", 3, 6.5), play("old", "アイドル", 3, -10)];
    const { played, until } = playedSongs(items, at(-5), at(20), "conn", context);
    // Idol has no language. Lemon is a guess for To check, and マリーゴールド ran from 6.5 to 12, but only 4 minutes long.
    assert.deepEqual(played.map((p) => [p.key, p.entry.title, p.entry.status, p.entry.occurred_at.toISOString(), p.entry.seconds, p.entry.estimated]), [
      ["track/a", "Lemon", "review", "2026-12-21T22:00:00.000Z", 240, true],
      ["track/c", "マリーゴールド", "logged", "2026-12-21T22:08:00.000Z", 240, true],
    ]);
    assert.deepEqual([played[1]!.entry.series, played[1]!.entry.url, played[1]!.entry.media_ref, played[1]!.entry.external_id], ["Artist", "https://open.spotify.com/track/c", { spotify: "c" }, `spotify:conn:played:track/c:${at(12)}`]);
    assert.equal(until, at(12));
  });
  it("leaves songs that may still be on their way from the live check for the next read", () => {
    const { played, until } = playedSongs([play("a", "アイドル", 3, 3), play("b", "マリーゴールド", 4, 7)], at(0), at(5), "conn", context);
    assert.deepEqual([played.map((p) => p.key), until], [["track/a"], at(3)]);
  });
  it("skips one played for less than a minute", () => {
    const { played } = playedSongs([play("a", "アイドル", 3, 3), play("b", "マリーゴールド", 4, 3.5)], at(-5), at(10), "conn", context);
    assert.deepEqual(played.map((p) => p.key), ["track/a"]);
  });
});
