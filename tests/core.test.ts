import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decrypt, encrypt, hashPassword, verifyPassword } from "../lib/crypto";
import { decideLanguage, pickRule, type AudioTrack, type Rule } from "../lib/decide";
import { guessOriginalLanguage, languageNamedIn, normalizeLanguage } from "../lib/languages";
import { isPrivateAddress, request } from "../lib/net";
import { isOwnAddress } from "../lib/ownAddress";
import { base32Encode, matchTotp, totpAt } from "../lib/totp";

const track = (language: string | null, selected = true, title: string | null = null): AudioTrack => ({ language, selected, title });
const decide = (tracks: AudioTrack[], originalLanguage: string | null = null, rule: Rule | null = null, targets = ["ja"]) =>
  decideLanguage({ tracks, originalLanguage, rule, targets });
const animeRule: Rule = { action: "assume", language: "ja", scope: "library", value: "Anime" };

describe("languages", () => {
  it("normalizes every spelling to one code", () => {
    for (const [input, code] of [["jpn", "ja"], ["ja-JP", "ja"], ["Japanese", "ja"], ["日本語", "ja"], ["chi", "zh"], ["cmn", "zh"], ["pt_BR", "pt"], ["ger", "de"], ["nob", "no"]])
      assert.equal(normalizeLanguage(input), code, input);
    for (const input of ["und", "", null, "C.", "zxx", "not a language"]) assert.equal(normalizeLanguage(input), null, String(input));
  });
  it("reads a language out of a track title only when it is unambiguous", () => {
    assert.equal(languageNamedIn("Japanese 2.0 FLAC"), "ja");
    assert.equal(languageNamedIn("日本語 ステレオ"), "ja");
    assert.equal(languageNamedIn("English Dub"), "en");
    assert.equal(languageNamedIn("Japanese with English commentary"), null);
    assert.equal(languageNamedIn("Stereo"), null);
  });
  it("guesses the original language", () => {
    assert.equal(guessOriginalLanguage({ titles: ["緑の座"] }), "ja");
    assert.equal(guessOriginalLanguage({ titles: ["蟲師"], countries: ["Japan"], genres: ["Anime"] }), "ja");
    assert.equal(guessOriginalLanguage({ titles: ["蟲師"] }), null);
    assert.equal(guessOriginalLanguage({ genres: ["Anime"], countries: ["China"] }), "zh");
    assert.equal(guessOriginalLanguage({ language: "ko", countries: ["Japan"] }), "ko");
  });
});

describe("deciding what counts", () => {
  it("logs a target language track", () => assert.equal(decide([track("jpn")]).status, "logged"));
  it("skips a real dub, even in a library assumed to be Japanese", () => {
    const dubbed = [track("jpn", false), track("eng", true)];
    assert.equal(decide(dubbed, "ja").status, "skipped");
    assert.equal(decide(dubbed, "ja", animeRule).status, "skipped");
    assert.equal(decide([track("eng", true, "English Dub")], "ja", animeRule).status, "skipped");
  });
  it("asks about a Japanese show whose only track is tagged English", () => {
    const d = decide([track("eng")], "ja");
    assert.deepEqual([d.status, d.language, d.tagged], ["review", "ja", "en"]);
  });
  it("logs that same show once a rule covers it", () => {
    const d = decide([track("eng")], "ja", animeRule);
    assert.deepEqual([d.status, d.language, d.tagged], ["logged", "ja", "en"]);
  });
  it("trusts a track title over a wrong tag", () => assert.equal(decide([track("eng", true, "Japanese Stereo")]).status, "logged"));
  it("skips English shows, tagged or not", () => {
    assert.equal(decide([track("eng")], "en").status, "skipped");
    assert.equal(decide([track(null)], "en").status, "skipped");
  });
  it("asks when nothing is known", () => {
    assert.equal(decide([track("und")]).status, "review");
    assert.equal(decide([]).status, "review");
  });
  it("works for several target languages", () => assert.equal(decide([track("kor")], null, null, ["ja", "ko"]).language, "ko"));
  it("prefers a rule for the show over one for the library", () => {
    const skip: Rule = { action: "skip", language: null, scope: "series", value: "Mushi-Shi" };
    assert.equal(pickRule([animeRule, skip], "mushi-shi", "Anime"), skip);
    assert.equal(pickRule([animeRule, skip], "Frieren", "Anime"), animeRule);
  });
});

describe("security primitives", () => {
  it("matches the RFC 6238 test vectors", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    for (const [time, code] of [[59, "287082"], [1111111109, "081804"], [1234567890, "005924"], [20000000000, "353130"]] as const)
      assert.equal(totpAt(secret, Math.floor(time / 30)), code);
  });
  it("refuses a code that was already used", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    const now = 59_000;
    const step = matchTotp(secret, "287082", 0, now);
    assert.equal(step, 1);
    assert.equal(matchTotp(secret, "287082", step!, now), null);
  });
  it("verifies passwords and round trips secrets", async () => {
    const stored = await hashPassword("correct horse");
    assert.equal(await verifyPassword("correct horse", stored), true);
    assert.equal(await verifyPassword("wrong horse", stored), false);
    assert.equal(decrypt(encrypt("plex-token")), "plex-token");
    const sealed = encrypt("a");
    assert.throws(() => decrypt(sealed.slice(0, -2) + (sealed.at(-2) === "z" ? "A" : "z") + sealed.at(-1)));
  });
  it("blocks private addresses, including through a host name", async () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.5", "169.254.169.254", "100.100.1.1", "::1", "fd00::1", "::ffff:10.0.0.1"])
      assert.equal(isPrivateAddress(ip), true, ip);
    for (const ip of ["::7f00:1", "2002:7f00:1::", "2001:0:7f00:1::", "64:ff9b::7f00:1", "64:ff9b:1::7f00:1", "fec0::1", "fe80::1", "ff02::1"]) assert.equal(isPrivateAddress(ip), true, ip);
    for (const ip of ["1.1.1.1", "2606:4700::1111", "2001:4860:4860::8888", "2a00:1450:4001:80b::200e", "2400:cb00::1", "::ffff:1.1.1.1"]) assert.equal(isPrivateAddress(ip), false, ip);
    await assert.rejects(request("http://127.0.0.1:1/", { allowPrivate: false }), /private network/);
    await assert.rejects(request("http://[::1]:1/", { allowPrivate: false }), /private network/);
    await assert.rejects(request("http://localhost:1/", { allowPrivate: false }), /private network/);
    await assert.rejects(request("http://2130706433:1/", { allowPrivate: false }), /private network/);
  });
});

it("the first account is made only where no website can pretend to be Zuke", () => {
  for (const own of ["http://127.0.0.1:3939", "http://10.0.0.20:3939", "http://[::1]:3939", "http://localhost:3939", "http://nas:3939", "http://nas.local:3939", "http://zuke.fritz.box", "https://zuke.tail1234.ts.net", "http://zuke.home.arpa."])
    assert.equal(isOwnAddress(own, ""), true, own);
  for (const other of ["http://evil.example", "http://evil.example:3939", "http://local.evil.example", "http://evillocal.com", "http://1.2.3.4.evil.example", "null", ""]) assert.equal(isOwnAddress(other, ""), false, other);
  assert.equal(isOwnAddress("https://zuke.example.com", "https://zuke.example.com"), true);
  assert.equal(isOwnAddress("https://zuke.example.com.evil.example", "https://zuke.example.com"), false);
});
