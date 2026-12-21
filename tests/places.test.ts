import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addUpPlaces, knownSite, placeLabel, placeNamed, placeOf, siteAt } from "../lib/places";

const totals = (seconds: number, uncounted = 0) => ({ seconds, uncounted, count: 1 });

describe("places", () => {
  it("names the site at an address", () => {
    const named = { "https://www.netflix.com/watch/1": "Netflix", "https://live.nicovideo.jp/x": "Niconico", "https://notnetflix.com/": "notnetflix.com", "https://www.example.org/": "example.org", "https://m.youtube.com/watch": "YouTube", "https://music.youtube.com/watch": "YouTube Music", "https://open.spotify.com/episode/1": "Spotify", "https://anilist.co/anime/1": null, "": null, "nonsense": null };
    for (const [address, name] of Object.entries(named)) assert.equal(siteAt(address), name, address);
    assert.equal(knownSite("https://www.example.org/"), null);
    assert.deepEqual([placeNamed(" bunpro ")?.name, placeNamed("bunpro")?.kind, placeNamed("Textbook")], ["Bunpro", "study", null]);
  });

  it("says where and how", () => {
    const labels: [Parameters<typeof placeOf>[0], string][] = [
      [{ source: "browser", library: "Netflix" }, "Netflix (Browser)"],
      [{ source: "browser", library: "hulu.com" }, "Hulu (Browser)"],
      [{ source: "browser", library: "player.example.org" }, "player.example.org (Browser)"],
      [{ source: "youtube-tv" }, "YouTube (TV)"],
      [{ source: "player", played: "youtube" }, "YouTube (Zuke)"],
      [{ source: "player", played: "plex" }, "Plex (Zuke)"],
      [{ source: "plex", library: "Anime" }, "Plex"],
      [{ source: "spotify", library: "Spotify (Music)" }, "Spotify (Music)"],
      [{ source: "spotify", library: "Spotify (Podcasts)" }, "Spotify (Podcasts)"],
      [{ source: "link", url: "https://youtu.be/x" }, "YouTube (By Hand)"],
      [{ source: "manual", site: "Netflix" }, "Netflix (By Hand)"],
      [{ source: "netflix" }, "Netflix (Import)"],
      [{ source: "import", url: "https://tver.jp/a" }, "TVer (Import)"],
      [{ source: "import" }, "Import"],
      [{ source: "manual" }, "Logged by hand"],
      [{ source: "timer" }, "Timer"],
      [{ source: "MyReader" }, "MyReader"],
      // What somebody chose beats what the rest suggests.
      [{ source: "link", url: "https://youtu.be/x", site: "Netflix" }, "Netflix (By Hand)"],
    ];
    for (const [origin, label] of labels) assert.equal(placeLabel(origin).replaceAll("\u00a0", " "), label, JSON.stringify(origin));
  });

  it("adds up one place however it was used", () => {
    const places = addUpPlaces([
      { source: "youtube-tv", ...totals(100) }, { source: "browser", library: "YouTube", ...totals(250) }, { source: "link", url: "https://www.youtube.com", ...totals(20) }, { source: "manual", site: "YouTube", ...totals(30) },
      { source: "plex", ...totals(300) }, { source: "manual", ...totals(5) }, { source: "timer", ...totals(6) },
    ]);
    assert.deepEqual(places, [
      { name: "YouTube", seconds: 400, uncounted: 0, count: 4, ways: [{ way: "browser", seconds: 250, uncounted: 0, count: 1 }, { way: "tv", seconds: 100, uncounted: 0, count: 1 }, { way: "hand", seconds: 50, uncounted: 0, count: 2 }] },
      { name: "Plex", seconds: 300, uncounted: 0, count: 1, ways: [{ way: "app", seconds: 300, uncounted: 0, count: 1 }] },
      { name: "Logged by hand", seconds: 11, uncounted: 0, count: 2, ways: [] },
    ]);
  });

  it("keeps what is left out apart, and puts it where its length belongs", () => {
    const [spotify, plex] = addUpPlaces([{ source: "plex", ...totals(300) }, { source: "spotify", library: "Spotify (Music)", ...totals(0, 400) }, { source: "spotify", library: "Spotify (Podcasts)", ...totals(50) }]);
    assert.deepEqual([spotify!.name, spotify!.seconds, spotify!.uncounted, spotify!.ways.map((w) => w.way), plex!.seconds], ["Spotify", 50, 400, ["music", "podcasts"], 300]);
  });

  it("tells the smallest as one when there are many", () => {
    const sites = (count: number) => Array.from({ length: count }, (_, i) => ({ source: "browser", library: `${i}.example`, ...totals(100 - i) }));
    assert.equal(addUpPlaces(sites(10)).at(-1)!.name, "9.example");
    const folded = addUpPlaces(sites(12));
    assert.deepEqual([folded.length, folded.at(-1)], [10, { name: "3 others", seconds: 91 + 90 + 89, uncounted: 0, count: 3, ways: [], others: true }]);
  });
});
