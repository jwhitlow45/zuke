import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { available, finish } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { recordWatching } = await import("../lib/player");
const { recordBrowsing, withoutSite } = await import("../lib/browser");
const { deleteEntry } = await import("../lib/entries");
const { firefoxId, packExtension } = await import("../lib/extension");
const { resolve } = await import("../lib/review");
const { dashboard } = await import("../lib/today");
const { readZip } = await import("../lib/zip");

describe("the browser extension", () => {
  const icon = async (size: number) => Buffer.from(`png ${size}`);
  type Manifest = {
    icons: Record<string, string>; host_permissions: string[]; content_scripts: { js: string[] }[]; background: { service_worker?: string; scripts?: string[] }; action: { default_popup: string };
    browser_specific_settings?: { gecko: { id: string } };
  };
  const open = (zip: Buffer, folder = "") => {
    const files = new Map([...readZip(zip)].map((f) => [f.name.slice(f.name.startsWith(folder) ? folder.length : 0), f.data().toString()]));
    const manifest = JSON.parse(files.get("manifest.json")!) as Manifest;
    const { service_worker, scripts = [service_worker!] } = manifest.background;
    for (const needed of [...Object.values(manifest.icons), ...manifest.content_scripts.flatMap((s) => s.js), ...scripts, "connection.js", manifest.action.default_popup]) assert.ok(files.has(needed), `${needed} is missing`);
    return { files, manifest };
  };

  it("is packed for Chrome with everything it needs", async () => {
    const { files, manifest } = open(await packExtension({ browser: "chrome", origin: "https://zuke.example:8443", token: "zuke_x" }, icon), "zuke-extension/");
    assert.deepEqual(JSON.parse(files.get("connection.json")!), { origin: "https://zuke.example:8443", token: "zuke_x" });
    assert.ok(manifest.host_permissions.includes("https://zuke.example/*"));
  });

  it("is packed for the Chrome Web Store as the same file for everybody", async () => {
    const { files, manifest } = open(await packExtension({ browser: "chrome-store" }, icon));
    assert.ok(!files.has("connection.json"));
    assert.deepEqual(manifest.host_permissions, ["https://*.crunchyroll.com/*"]);
  });

  it("is packed for Firefox with nothing Mozilla should not see", async () => {
    const pack = async (userId: string) => open(await packExtension({ browser: "firefox", id: firefoxId(userId) }, icon));
    const { files, manifest } = await pack("user-1");
    assert.ok(!files.has("connection.json"));
    assert.ok(![...files.values()].some((text) => text.includes("user-1")));
    const id = manifest.browser_specific_settings!.gecko.id;
    // An update counts as one only under the same id.
    assert.equal((await pack("user-1")).manifest.browser_specific_settings!.gecko.id, id);
    assert.notEqual((await pack("user-2")).manifest.browser_specific_settings!.gecko.id, id);
  });

  it("takes the name of the site off a title", () => {
    const titles: [string, string, string][] = [
      ["ねこの一日 第4話 | TVer", "TVer", "ねこの一日 第4話"], ["Frieren - Episode 3 - Crunchyroll", "Crunchyroll", "Frieren - Episode 3"],
      ["Frieren The Journey's End - Watch on Crunchyroll", "Crunchyroll", "Frieren The Journey's End"], ["Watch Midnight Diner | Netflix", "Netflix", "Midnight Diner"],
      ["Episode 2 – Natural Japanese", "nijapanese.com", "Episode 2 – Natural Japanese"], ["Netflix", "Netflix", "Netflix"], ["Watch", "example.com", "Watch"],
    ];
    for (const [page, site, title] of titles) assert.equal(withoutSite(page, site), title);
  });
});

describe("time watched in a browser", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let user: import("../lib/auth").User;
  let count = 0;
  const report = (over: Record<string, unknown>) => ({ session: `session-${count++}`, started: Date.now() - 600_000, seconds: 120, kind: "video", ...over });
  before(async () => {
    await ready();
    const id = await auth.createAccount({ username: "Viewer", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    user = { id, username: "Viewer" } as typeof user;
  });
  after(() => finish(() => pool().end()));

  it("counts the original and not the dub", async () => {
    const netflix = (language: string, subtitles: string) => recordBrowsing(user, report({ url: "https://www.netflix.com/watch/80113037", page: "Netflix", playing: { title: "S1E4 Omelette Rice", series: "Midnight Diner", audio: { language, name: null }, subtitles } }));
    assert.deepEqual(await netflix("en-US", "none"), { tracked: false, title: "S1E4 Omelette Rice", reason: "The audio track is English." });
    assert.equal((await netflix("ja-JP", "en")).tracked, true);
    assert.deepEqual(await query("SELECT status, series, library, source, subtitle_language, seconds FROM entries WHERE user_id = $1", [user.id]), [{ status: "logged", series: "Midnight Diner", library: "Netflix", source: "browser", subtitle_language: "en", seconds: 120 }]);
  });

  it("asks once about a site that says nothing", async () => {
    const show = (title: string) => recordBrowsing(user, report({ url: "https://www.crunchyroll.com/watch/G1/x", page: `${title} - Watch on Crunchyroll`, heading: "E1 - The Cafe", show: "Polar Bear Cafe" }));
    assert.match((await show("Polar Bear Cafe The Cafe")).reason ?? "", /History/);
    await resolve(user.id, { status: "review", source: "browser", name: "Polar Bear Cafe", library: "Crunchyroll", action: "count", language: "ja", remember: "library" });
    assert.equal((await show("Polar Bear Cafe The Cafe")).reason, undefined);
    assert.equal((await recordBrowsing(user, report({ url: "https://tver.jp/episodes/ep1", page: "Drama | TVer" }))).reason, undefined);
  });

  it("tells sites apart in the stats, YouTube included", async () => {
    const id = await auth.createAccount({ username: "sites", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC", invite: await auth.createInvite(user.id, null) });
    const other = { id, username: "sites", timezone: "UTC", day_start_hour: 0, languages: [{ language: "ja", goal_minutes: 60 }] } as typeof user;
    const youtube = `<script>var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails: { videoId: "abcdefghijk", title: "朝の散歩", author: "散歩", lengthSeconds: "900" }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: "ja", kind: "asr" }] } } })};</script>`;
    const real = globalThis.fetch;
    globalThis.fetch = async () => new Response(youtube);
    try {
      for (const [url, seconds] of [["https://www.youtube.com/watch?v=abcdefghijk", 300], ["https://music.youtube.com/watch?v=abcdefghijk", 60], ["https://tver.jp/episodes/ep1", 200], ["https://tver.jp/episodes/ep2", 220]] as const) {
        assert.equal((await recordBrowsing(other, report({ url, seconds, page: "Drama | TVer" }))).tracked, true, url);
      }
    } finally {
      globalThis.fetch = real;
    }
    const by = (seconds: number, count = 1) => ({ seconds, uncounted: 0, count, ways: [{ way: "browser", seconds, uncounted: 0, count }] });
    assert.deepEqual((await dashboard(other, null, 7)).places, [{ name: "TVer", ...by(420, 2) }, { name: "YouTube", ...by(300) }, { name: "YouTube Music", ...by(60) }]);
  });

  it("counts a video that plays in Zuke while YouTube turns the server away, and asks less often then", async () => {
    const real = globalThis.fetch;
    let pages = 0;
    globalThis.fetch = async (url) => (String(url).includes("/oembed") ? Response.json({ title: "昼の散歩", author_name: "散歩" }) : (pages++, new Response("", { status: 429 })));
    try {
      const watched = (seconds: number) => recordWatching(user, { session: "turnedaway1", started: Date.now() - 300_000, video: "turnedaway1", language: "ja", subtitles: "ja", seconds });
      for (const seconds of [15, 45, 90]) assert.equal((await watched(seconds)).tracked, true);
      assert.equal(pages, 1);
      assert.deepEqual(await query("SELECT series, language, status, seconds FROM entries WHERE title = '昼の散歩' AND user_id = $1", [user.id]), [{ series: "散歩", language: "ja", status: "logged", seconds: 90 }]);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("asks which subtitles were on while the page has no transcript, and takes its word once it does", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = async (url) => (String(url).includes("/oembed") ? Response.json({ title: "夜の散歩", author_name: "夜" }) : new Response("", { status: 429 }));
    try {
      const watched = (seconds: number, subtitles?: string) => recordWatching(user, { session: "transcript1", started: Date.now() - 300_000, video: "turnedaway2", language: "ja", subtitles, seconds });
      const said = async () => (await query("SELECT subtitle_language AS on, asks_subtitles AS asks FROM entries WHERE title = '夜の散歩' AND user_id = $1", [user.id]))[0];
      await watched(45);
      assert.deepEqual(await said(), { on: null, asks: true });
      await watched(60, "ja");
      assert.deepEqual(await said(), { on: "ja", asks: false });
      await watched(75);
      assert.deepEqual(await said(), { on: "ja", asks: false });
    } finally {
      globalThis.fetch = real;
    }
  });

  it("goes by what the page says when YouTube will not answer Zuke", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = async () => new Response("", { status: 429 });
    try {
      const watch = (id: string, playing: object | null) => recordBrowsing(user, report({ url: `https://www.youtube.com/watch?v=${id}`, playing }));
      // In the first minutes after midnight it began the day before, which is not what this is about.
      const { renew, ...heard } = await watch("refused0001", { title: "朝の散歩", series: "散歩", audio: { language: "ja", name: null } });
      assert.deepEqual(heard, { tracked: true, title: "朝の散歩", reason: undefined });
      assert.match((await watch("refused0002", { title: "夜の散歩", series: "散歩", audio: null })).reason ?? "", /History/);
      assert.equal((await watch("refused0003", null)).tracked, false);
      assert.deepEqual(await query("SELECT media_ref, status, seconds FROM entries WHERE title = '朝の散歩' AND user_id = $1", [user.id]), [{ media_ref: { youtube: "refused0001" }, status: "logged", seconds: 120 }]);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("asks for a new viewing once the day of this one is over, unless it was deleted", async () => {
    const yesterday = report({ url: "https://tver.jp/episodes/night", page: "夜のドラマ | TVer", started: Date.now() - 26 * 3_600_000, seconds: 300 });
    assert.equal((await recordBrowsing(user, yesterday)).renew, true);
    const [{ id }] = await query<{ id: string }>("SELECT id FROM entries WHERE external_id = $1", [`browser:${yesterday.session}`]) as [{ id: string }];
    await deleteEntry(user.id, id);
    const { tracked, renew } = await recordBrowsing(user, yesterday);
    assert.deepEqual([tracked, !!renew], [false, false]);
    assert.ok(!(await recordBrowsing(user, report({ url: "https://tver.jp/episodes/day", page: "昼のドラマ | TVer", started: Date.now() - 1000, seconds: 40 }))).renew);
  });

  it("keeps running totals, and refuses nonsense", async () => {
    const watching = report({ url: "https://example.org/a", page: "Cats", playing: { audio: { language: "ja" } }, seconds: 10 });
    await recordBrowsing(user, watching);
    const saved = () => query<{ seconds: number }>("SELECT seconds FROM entries WHERE external_id = $1", [`browser:${watching.session}`]);
    assert.equal((await saved()).length, 0);
    await recordBrowsing(user, { ...watching, seconds: 45 });
    await recordBrowsing(user, { ...watching, seconds: 90_000 });
    // Nobody watches for longer than the clock ran.
    const [entry] = await saved();
    assert.ok(entry!.seconds > 595 && entry!.seconds < 610, `${entry!.seconds}`);
    await assert.rejects(recordBrowsing(user, report({ url: "javascript:alert(1)" })), /http/);
    await assert.rejects(recordBrowsing(user, report({ url: "https://a.org", started: "yesterday" })), /start time/);
  });
});
