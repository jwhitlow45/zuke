import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Rule } from "../lib/decide";
import { songLanguage } from "../lib/sources/spotify";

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
