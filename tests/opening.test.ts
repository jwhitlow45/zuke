import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { opening, type OpenFrom } from "../lib/opening";

const entry = (over: Partial<OpenFrom>): OpenFrom => ({ source: "manual", library: null, url: null, media_ref: {}, connection: null, ...over });
const server = (type: string, url: string | null, machine: string | null = null) => ({ id: "c1", type, url, machine });

describe("where an entry opens", () => {
  it("opens YouTube videos in Zuke and on YouTube", () => {
    assert.deepEqual(opening(entry({ source: "youtube-tv", media_ref: { youtube: "abc" } })), { zuke: "/watch?v=abc", site: { name: "YouTube", url: "https://www.youtube.com/watch?v=abc" } });
    assert.deepEqual(opening(entry({ source: "player", url: "https://youtu.be/abc", media_ref: { youtube: "abc" } })).site, { name: "YouTube", url: "https://youtu.be/abc" });
  });
  it("opens media server videos in Zuke, and in the server's own app where it can be reached", () => {
    const plex = opening(entry({ source: "plex", media_ref: { plex: "42" }, connection: server("plex", "http://plex:32400", "m1") }));
    assert.deepEqual(plex, { zuke: "/watch?c=c1&id=42", site: { name: "Plex", url: "https://app.plex.tv/desktop/#!/server/m1/details?key=%2Flibrary%2Fmetadata%2F42" } });
    assert.equal(opening(entry({ source: "plex", media_ref: { plex: "42" }, connection: server("plex", null) })).site, null);
    assert.deepEqual(opening(entry({ source: "jellyfin", media_ref: { jellyfin: "x" }, connection: server("jellyfin", "https://media.example.com/") })).site, { name: "Jellyfin", url: "https://media.example.com/web/#/details?id=x" });
    // Only Zuke's own server knows a Docker service by name.
    assert.equal(opening(entry({ source: "emby", media_ref: { emby: "x" }, connection: server("emby", "http://emby:8096") })).site, null);
    assert.deepEqual(opening(entry({ source: "audiobookshelf", media_ref: { audiobookshelf: "li/ep" }, connection: server("audiobookshelf", "https://books.example.com") })), { zuke: null, site: { name: "Audiobookshelf", url: "https://books.example.com/item/li" } });
  });
  it("does not open a video in Zuke once its server is removed", () => {
    assert.equal(opening(entry({ source: "player", media_ref: { plex: "42" }, connection: null })).zuke, null);
  });
  it("names the site of a link", () => {
    assert.deepEqual(opening(entry({ url: "https://www.netflix.com/watch/1" })).site, { name: "Netflix", url: "https://www.netflix.com/watch/1" });
    assert.deepEqual(opening(entry({ source: "anilist", url: "https://anilist.co/anime/1" })).site?.name, "AniList");
    assert.deepEqual(opening(entry({ url: "https://blog.example.org/post" })).site?.name, "blog.example.org");
  });
  it("opens Spotify and WaniKani without a stored link", () => {
    assert.deepEqual(opening(entry({ source: "spotify", library: "Spotify (Podcasts)", media_ref: { spotify: "e1" } })).site, { name: "Spotify", url: "https://open.spotify.com/episode/e1" });
    assert.equal(opening(entry({ source: "spotify", library: "Spotify (Podcasts)", media_ref: { spotify: "e1" } })).zuke, null);
    assert.equal(opening(entry({ source: "spotify", library: "Spotify (Music)", media_ref: { spotify: "s1" } })).zuke, "/watch?s=s1", "a song has lyrics to show");
    assert.deepEqual(["wanikani", "jpdb", "mochi"].map((source) => opening(entry({ source })).site?.name), ["WaniKani", "jpdb", "Mochi"]);
    assert.deepEqual(opening(entry({ source: "anki" })), { zuke: null, site: null });
  });
});
