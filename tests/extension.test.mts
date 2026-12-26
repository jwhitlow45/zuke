import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";

/** Runs the extension's own files with as much of a browser around them as they ask for. */
const file = (name: string) => new vm.Script(readFileSync(new URL(`../extension/${name}`, import.meta.url), "utf8"), { filename: name });
const settle = () => new Promise((r) => setTimeout(r, 20));
type Stored = Record<string, any>;

describe("the extension's reports", () => {
  const report = (session: string, seconds = 60) => ({ session, seconds, started: Date.now(), over: false, top: true, url: "https://tver.jp/a" });
  const matches = ["https://www.youtube.com/*"];

  /** The background script. `zuke` answers a report the way the server would. */
  function background(zuke: (report: Stored, signal?: AbortSignal) => unknown, stored: Stored = {}, origins: string[] = [], words: (url: string) => object = () => ({}), menus = true) {
    const data: Stored = { connection: { origin: "http://zuke.lan:3939", token: "t" }, ...stored };
    const heard: Record<string, ((...args: any[]) => any)[]> = {};
    const event = (name: string) => ({ addListener: (f: () => void) => { (heard[name] ??= []).push(f); } });
    const sites = new Set<string>(), badges: string[] = [], sent: string[] = [], asked: string[] = [], bodies: Stored[] = [], allowed = new Set(origins);
    const context = vm.createContext({
      URL, URLSearchParams, AbortSignal, TypeError, console, setTimeout, btoa,
      fetch: async (url: string, options: { body: string; signal?: AbortSignal }) => {
        if (!url.includes("/api/")) throw new TypeError("Failed to fetch");
        if (!url.includes("/ingest/")) { asked.push(`${(options as { method?: string }).method ?? "GET"} ${decodeURIComponent(url.split("/api/")[1]!)}`); if (options.body) bodies.push(JSON.parse(options.body)); return { ok: true, status: 200, json: async () => words(url) }; }
        const body = JSON.parse(options.body);
        sent.push(body.session);
        const answer = await zuke(body, options.signal);
        return typeof answer === "number"
          ? { ok: false, status: answer, json: async () => JSON.parse("<html>") }
          : { ok: true, status: 200, json: async () => answer };
      },
      chrome: {
        storage: { local: {
          get: async (key: string) => structuredClone(key in data ? { [key]: data[key] } : {}),
          set: async (values: Stored) => { Object.assign(data, structuredClone(values)); },
          remove: async (key: string) => { delete data[key]; },
        } },
        action: { setBadgeText: async ({ text }: { text: string }) => { badges.push(text); }, setBadgeBackgroundColor: async () => {}, setBadgeTextColor: async () => {} },
        scripting: {
          registerContentScripts: async ([{ id }]: [{ id: string }]) => { if (sites.has(id)) throw new Error("Duplicate script ID"); sites.add(id); },
          unregisterContentScripts: async ({ ids }: { ids: string[] }) => ids.forEach((id) => sites.delete(id)),
          executeScript: async () => [], insertCSS: async () => {},
        },
        tabs: { query: async () => [] },
        contextMenus: menus ? { onClicked: event("menu"), removeAll: (then: () => void) => then(), create: () => {} } : undefined,
        permissions: {
          getAll: async () => ({ origins: [...matches, ...allowed] }), contains: async ({ origins: [match] }: { origins: [string] }) => allowed.has(match),
          remove: async ({ origins: gone }: { origins: string[] }) => gone.forEach((o) => allowed.delete(o)), onAdded: event("added"), onRemoved: event("removed"),
        },
        runtime: {
          getURL: (name: string) => name, getManifest: () => ({ content_scripts: [{ matches }], host_permissions: ["https://*.crunchyroll.com/*"] }),
          onMessage: event("message"), onStartup: event("startup"), onInstalled: event("installed"),
        },
      },
    });
    file("connection.js").runInContext(context);
    file("background.js").runInContext(context);
    const tell = (message: object, tab: object = {}) => new Promise<any>((answer) => { if (heard.message![0]!(message, { tab: { id: 1, ...tab } }, answer) !== true) answer(undefined); });
    return { data, sites, badges, sent, asked, bodies, allowed, tell, happen: (name: string, about: object = {}) => heard[name]!.forEach((f) => f(about)) };
  }

  it("writes a report down before sending it, since the browser may stop the script while Zuke is silent", async () => {
    const { data, tell } = background(() => new Promise(() => {}));
    void tell({ report: report("first") });
    void tell({ report: report("second") });
    await settle();
    assert.deepEqual(Object.keys(data.unsent ?? {}), ["first", "second"]);
  });

  it("gives up on a server that does not answer", async () => {
    let signal: AbortSignal | undefined;
    const { data, tell } = background((_, s) => { signal = s; throw new DOMException("The operation timed out.", "TimeoutError"); });
    void tell({ report: report("first") });
    await settle();
    assert.ok(signal, "a limit on how long it waits");
    assert.match(data.problem, /cannot be reached/);
    assert.deepEqual(Object.keys(data.unsent), ["first"]);
  });

  it("sends the others when Zuke stumbles over one", async () => {
    const { data, tell, badges } = background(({ session }) => (session === "bad" ? 500 : { tracked: true, title: "A" }), { unsent: { bad: report("bad"), old: report("old") } });
    void tell({ report: report("current") });
    await settle();
    assert.deepEqual(Object.keys(data.unsent), ["bad"]);
    assert.equal(data.now.title, "A");
    assert.match(data.problem, /has a problem/);
    assert.deepEqual(badges, ["on"]);
  });

  it("does not go through the whole list when nothing behind the address works", async () => {
    const unsent = Object.fromEntries(["a", "b", "c"].map((s) => [s, report(s)]));
    const { data, sent, happen } = background(() => 502, { unsent });
    happen("startup");
    await settle();
    assert.deepEqual([sent, Object.keys(data.unsent)], [["a"], ["a", "b", "c"]]);
  });

  it("keeps what came in for a viewing while its last report was on its way", async () => {
    let answer = (_: object) => {};
    const { data, tell, badges } = background(({ seconds }) => (seconds === 60 ? new Promise((r) => { answer = r; }) : 502));
    void tell({ report: report("one", 60) });
    await settle();
    void tell({ report: { ...report("one", 75), over: true } });
    await settle();
    answer({ tracked: true });
    await settle();
    assert.equal(data.unsent.one.seconds, 75);
    assert.deepEqual(badges, ["on"]);
  });

  it("goes on counting the sites somebody added after an update, which makes browsers forget them", async () => {
    const { sites, happen } = background(() => ({}), {}, ["https://anime.example/*", "http://zuke.lan/*", "https://*.crunchyroll.com/*"]);
    happen("installed");
    await settle();
    assert.deepEqual([...sites], ["site https://anime.example/*"]);
    happen("startup");
    await settle();
    assert.equal(sites.size, 1);
  });

  const everywhere = ["https://*/*", "http://*/*"];

  it("does not take the permission for looking words up on every site for sites to count", async () => {
    const { sites, data, allowed, happen, tell } = background(() => ({}), { sites: ["https://anime.example/*"] }, ["https://anime.example/*", "http://zuke.lan/*"]);
    everywhere.forEach((o) => allowed.add(o));
    happen("added", { origins: everywhere });
    await settle();
    assert.deepEqual([...sites], ["lookup"]);
    happen("installed");
    await settle();
    assert.deepEqual([...sites].sort(), ["lookup", "site https://anime.example/*"]);
    assert.deepEqual(data.sites, ["https://anime.example/*"]);
    await tell({ everywhere: false });
    assert.deepEqual([...sites], ["site https://anime.example/*"]);
    assert.deepEqual([...allowed], ["https://anime.example/*", "http://zuke.lan/*"]);
  });

  it("keeps the permission for every site when one that is counted has no other", async () => {
    const { allowed, sites, tell } = background(() => ({}), { sites: ["https://anime.example/*"], lookup: true }, ["http://zuke.lan/*", ...everywhere]);
    await tell({ everywhere: false });
    assert.equal(sites.has("lookup"), false);
    assert.ok(everywhere.every((o) => allowed.has(o)));
  });

  it("forgets a site once somebody takes its permission away in the browser", async () => {
    const { data, sites, allowed, happen } = background(() => ({}), { sites: ["https://anime.example/*", "https://other.example/*"] }, ["https://anime.example/*", "https://other.example/*", "http://zuke.lan/*"]);
    happen("startup");
    await settle();
    allowed.delete("https://anime.example/*");
    happen("removed", { origins: ["https://anime.example/*"] });
    await settle();
    assert.deepEqual(data.sites, ["https://other.example/*"]);
    assert.deepEqual([...sites], ["site https://other.example/*"]);
    assert.ok(data.connection);
  });

  it("asks Zuke only about letters of the languages somebody learns", async () => {
    const { tell, asked } = background(() => ({}), {}, [], () => ({ letters: "[ぁ-んァ-ヶ一-鿿]", language: "ja", ready: true, results: [] }));
    const look = (text: string, forced = false) => tell({ lookup: { text, before: "", hint: "" }, forced });
    // Not known before the first answer.
    assert.equal((await look("食べる")).language, "ja");
    assert.equal(await look("private words"), null);
    assert.equal(asked.length, 1);
    // A right click is a question, and gets an answer.
    assert.ok(await look("private words", true));
    assert.equal(asked.length, 2);
  });

  it("saves a word from a player inside a frame with the address and name of the page around it", async () => {
    const { tell, asked, bodies } = background(() => ({}), {}, [], () => ({ id: "1" }));
    const around = { url: "https://tver.jp/episodes/1", title: "A | TVer" };
    assert.deepEqual({ ...(await tell({ save: { word: "a", top: false, url: "https://player.example/x", page: "" } }, around)) }, { id: "1" });
    await tell({ save: { word: "b", top: true, url: "https://tver.jp/episodes/1#x", page: "A" } }, around);
    assert.deepEqual(asked, ["POST words", "POST words"]);
    assert.deepEqual(bodies, [{ word: "a", url: around.url, page: around.title }, { word: "b", url: "https://tver.jp/episodes/1#x", page: "A" }]);
  });

  it("works in Firefox on Android, which has no menu to add to", async () => {
    const { tell, happen, asked } = background(() => ({}), {}, [], () => ({ id: "1" }), false);
    happen("installed");
    await tell({ save: { word: "a", top: true, url: "https://tver.jp/", page: "A" } }, { url: "https://tver.jp/", title: "A" });
    assert.deepEqual(asked, ["POST words"]);
  });

  it("passes on to the page that a new day began", async () => {
    const { tell } = background(() => ({ tracked: true, renew: true }));
    assert.equal((await tell({ report: report("one") }))?.renew, true);
  });
});

describe("the extension's counting", () => {
  class HTMLMediaElement {
    paused = false; ended = false; muted = false; volume = 1; readyState = 4; duration = 1500; currentTime = 0; playbackRate = 1;
    clientWidth = 640; clientHeight = 360; tagName = "VIDEO"; shadowRoot = null;
    constructor(public player: string | null = null) {}
    closest(selector: string) { return selector === this.player ? {} : null; }
  }

  /** A page with the counting script in it. Time passes only through `play`. */
  function page(address: string, media: HTMLMediaElement, answer: (report: Stored) => object | null = () => null) {
    let now = Date.now(), tick = () => {};
    const reports: Stored[] = [], heard: Record<string, (e: object) => void> = {};
    const location = { href: address, get pathname() { return new URL(this.href).pathname; }, get search() { return new URL(this.href).search; }, get origin() { return new URL(this.href).origin; } };
    const window = {};
    file("track.js").runInContext(vm.createContext({
      URL, URLSearchParams, crypto, HTMLMediaElement, location, window: Object.assign(window, { top: window }), navigator: {},
      Date: { now: () => now }, performance: { now: () => now },
      document: { title: "Page", querySelector: () => null, querySelectorAll: () => [media], addEventListener: (name: string, f: () => void) => { heard[name] = f; } },
      setInterval: (f: () => void) => { tick = f; }, clearInterval: () => {}, addEventListener: () => {},
      chrome: { runtime: { id: "x", sendMessage: async ({ report }: { report: Stored }) => { reports.push(structuredClone(report)); return answer(report); } } },
    }));
    const play = async (seconds: number) => {
      for (let i = 0; i < seconds; i++) {
        now += 1000;
        if (!media.paused) media.currentTime += media.playbackRate;
        tick();
        await null; await null; await null;
      }
    };
    /** What each viewing came to, in the order they began. */
    const total = () => [...reports.reduce((all, r) => all.set(r.session, { url: r.url, seconds: r.seconds, started: r.started }), new Map<string, { url: string; seconds: number; started: number }>()).values()];
    return { location, play, total, reports, wait: (ms: number) => { now += ms; }, clock: () => now, known: (detail: object | null) => heard["zuke-playing"]!({ detail: JSON.stringify(detail) }) };
  }

  it("counts a new viewing from where Zuke says that a new day began", async () => {
    const media = new HTMLMediaElement();
    let today = Infinity;
    const { play, total, wait, clock } = page("https://tver.jp/episodes/a", media, ({ started }) => ({ tracked: true, renew: started < today }));
    today = 0;
    await play(301);
    media.paused = true;
    await play(2);
    wait(9 * 3_600_000);
    media.paused = false;
    today = clock();
    await play(200);
    const [before, after, ...more] = total();
    assert.equal(more.length, 0);
    assert.ok(before!.seconds >= 300 && before!.seconds <= 302, `${before!.seconds} s on the first day`);
    assert.ok(after!.started >= today && after!.seconds > 175, `${after!.seconds} s on the second day`);
    assert.ok(before!.seconds + after!.seconds <= 500, "nothing twice");
  });

  it("follows YouTube's small player through other pages", async () => {
    const { location, play, total, known } = page("https://www.youtube.com/watch?v=aaaaaaaaaaa", new HTMLMediaElement("#movie_player"));
    await play(1);
    known({ id: "aaaaaaaaaaa", title: "A", audio: null });
    await play(100);
    for (const path of ["/", "/results?search_query=b", "/@channel"]) {
      location.href = `https://www.youtube.com${path}`;
      await play(100);
    }
    assert.deepEqual(total().map((t) => t.url), ["https://www.youtube.com/watch?v=aaaaaaaaaaa"]);
    assert.ok(total()[0]!.seconds >= 385);
  });

  it("credits each song of YouTube Music, whatever page is open", async () => {
    const { play, total, known } = page("https://music.youtube.com/library", new HTMLMediaElement("#movie_player"));
    for (const id of ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"]) {
      known({ id, title: id, audio: null });
      await play(91);
    }
    assert.deepEqual(total().map((t) => [t.url, t.seconds >= 75]), ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"].map((id) => [`https://music.youtube.com/watch?v=${id}`, true]));
  });

  it("does not take a preview or a short for the video in the player behind it", async () => {
    const { play, total, reports, known } = page("https://www.youtube.com/shorts/sssssssssss", new HTMLMediaElement("#shorts-player"));
    known({ id: "aaaaaaaaaaa", title: "A", audio: { language: "en", name: "English" } });
    await play(40);
    assert.deepEqual(total().map((t) => t.url), ["https://www.youtube.com/shorts/sssssssssss"]);
    assert.equal(reports[0]!.playing, null);
  });

  it("still tells Netflix episodes and dubs apart by address and language", async () => {
    const { location, play, total, known } = page("https://www.netflix.com/watch/1", new HTMLMediaElement());
    known({ title: "One", audio: { language: "ja", name: null } });
    await play(40);
    known({ title: "One", audio: { language: "en", name: null } });
    await play(40);
    location.href = "https://www.netflix.com/watch/2";
    await play(40);
    assert.deepEqual(total().map((t) => t.url), ["https://www.netflix.com/watch/1", "https://www.netflix.com/watch/1", "https://www.netflix.com/watch/2"]);
  });
});

describe("what the extension reads from YouTube's player", () => {
  it("says which video plays, and says nothing new during an advert", () => {
    let tick = () => {};
    const said: any[] = [], classes = new Set<string>();
    const player = { classList: { contains: (c: string) => classes.has(c) }, getVideoData: () => ({ video_id: "aaaaaaaaaaa", title: "A", author: "B" }) };
    file("page.js").runInContext(vm.createContext({
      window: {}, location: { hostname: "www.youtube.com" }, setInterval: (f: () => void) => { tick = f; },
      CustomEvent: class { detail: string; constructor(_: string, { detail }: { detail: string }) { this.detail = detail; } },
      document: { querySelector: () => player, dispatchEvent: (e: { detail: string }) => said.push(JSON.parse(e.detail)) },
    }));
    tick();
    classes.add("ad-showing");
    tick();
    assert.deepEqual(said.map((s) => s?.id), ["aaaaaaaaaaa"]);
  });
});

describe("the extension's lookups", () => {
  it("open for somebody who points at a word, and not for a page that makes the pointer up", () => {
    const heard: Record<string, (e: object) => void> = {};
    let looked = 0;
    file("lookup.js").runInContext(vm.createContext({
      document: { createRange: () => ({}), querySelector: () => null, querySelectorAll: () => [], addEventListener: (name: string, f: () => void) => { heard[name] = f; } },
      chrome: { runtime: { id: "x", onMessage: { addListener: () => {} } } }, requestAnimationFrame: () => { looked++; },
    }));
    const point = (isTrusted: boolean) => { heard.mousemove!({ isTrusted, clientX: 5, clientY: 5, shiftKey: true, buttons: 0 }); heard.keydown!({ isTrusted, key: "Shift", repeat: false }); };
    point(false);
    assert.equal(looked, 0);
    point(true);
    assert.equal(looked, 1);
  });
});
