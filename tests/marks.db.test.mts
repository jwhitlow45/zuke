import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { ask } from "./ask.mts";
import { available, finish, person, serve } from "./helpers.mts";

const { one, query, ready, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { encrypt } = await import("../lib/crypto");
const { aboutHeld, earlierThan, logNow, setWatched, takeOff, undoWatched } = await import("../lib/marks");
const { keptPlaylist } = await import("../lib/playlists");
const { updateConnection } = await import("../lib/connections");
const { openLibrary } = await import("../lib/media");
const { recordWatching } = await import("../lib/player");
const { pollDue } = await import("../worker/polling");

const LENGTH = 1440, USER = "u1";
type Seen = { watched: boolean; position: number; played: number | null; hidden: boolean };
type Film = { id: string; season: number | null; number: number | null; name: string; language: string | null };
const SHOW: Film[] = [["s1", 0, 1], ["e1", 1, 1], ["e2", 1, 2], ["e3", 1, 3], ["e4", 2, 1]].map(([id, season, number]) => ({ id, season, number, name: `Part ${id}`, language: "jpn" }) as Film);
const FILMS: Film[] = [{ id: "f1", season: null, number: null, name: "An English film", language: "eng" }, { id: "f2", season: null, number: null, name: "A home video", language: null }];
const number = (id: string) => String([...SHOW, ...FILMS].findIndex((f) => f.id === id) + 10);

/** What a server knows of each video, and what it was told. `refuses` is a part of an address it answers with an error. */
class Server {
  seen = new Map<string, Seen>(); told: string[] = []; refuses: string | null = null; owner: string | null = "aki"; history: { id: string; at: number }[] = []; down = false; slow = 0; hangsUp = false; hung = 0; streams = new Map<string, number>(); /** Whose request it is. */ stream = ""; counted = 0; /** Changes it was asked for wait for this. */ gate: Promise<void> | null = null; held = 0; people = ["aki"]; user = USER; /** Like `refuses`, but it does what it was asked. */ loses: string | null = null;
  constructor(readonly kind: "plex" | "jellyfin" | "emby") { this.forget(); }
  forget() { for (const f of [...SHOW, ...FILMS]) this.seen.set(f.id, { watched: false, position: 0, played: null, hidden: false }); this.told = []; this.refuses = null; this.owner = "aki"; this.history = []; this.down = false; this.slow = 0; this.hangsUp = false; this.hung = 0; this.streams.clear(); this.counted = 0; this.people = ["aki"]; this.user = USER; }
  set(id: string, to: Partial<Seen>) { Object.assign(this.seen.get(id)!, to); }
  watched = () => [...this.seen].filter(([, s]) => s.watched).map(([id]) => id).join(" ");
  id = (f: Film) => (this.kind === "plex" ? number(f.id) : f.id);
  find = (id: string) => [...SHOW, ...FILMS].find((f) => this.id(f) === id)!;

  plexItem = (f: Film) => { const s = this.seen.get(f.id)!; return {
    ratingKey: this.id(f), type: f.season === null ? "movie" : "episode", title: f.name, duration: LENGTH * 1000, ...(s.watched && { viewCount: 1 }), ...(s.position && { viewOffset: s.position * 1000 }),
    ...(f.season !== null && { index: f.number, parentIndex: f.season, parentTitle: `Season ${f.season}`, grandparentTitle: "番組", grandparentRatingKey: "9" }),
    Media: [{ Part: [{ id: 1, key: "/p", Stream: f.language ? [{ id: 1, streamType: 2, languageCode: f.language, selected: true }] : [{ id: 1, streamType: 2, selected: true }] }] }],
  }; };
  item = (f: Film) => { const s = this.seen.get(f.id)!; return {
    Id: f.id, Type: f.season === null ? "Movie" : "Episode", Name: f.name, RunTimeTicks: LENGTH * 1e7, UserData: { Played: s.watched, PlaybackPositionTicks: s.position * 1e7, ...(s.played && { LastPlayedDate: new Date(s.played).toISOString() }) },
    ...(f.season !== null && { IndexNumber: f.number, ParentIndexNumber: f.season, SeasonName: `Season ${f.season}`, SeriesName: "番組", SeriesId: "9" }),
    MediaStreams: [{ Type: "Audio", Index: 1, ...(f.language && { Language: f.language }), IsDefault: true }], MediaSources: [{ Id: f.id, DefaultAudioStreamIndex: 1 }],
  }; };

  answer(method: string, url: URL, body: Record<string, unknown>): { status?: number; json?: unknown } {
    const path = url.pathname, q = url.searchParams;
    if (this.down) return { status: 503 };
    if (method !== "GET" || path.startsWith("/:/")) {
      this.told.push(`${method} ${path}${path.startsWith("/:/") || path.startsWith("/actions") ? ` ${this.find(q.get("key")?.split("/").pop() ?? q.get("ratingKey")!)?.id}` : ""}${q.has("Hide") ? ` ${q.get("Hide")}` : ""}`);
      if (this.refuses && this.told.at(-1)!.includes(this.refuses)) return { status: 500 };
    }
    const answer = this.kind === "plex" ? this.plex(path, q) : this.other(method, path, body, q);
    return this.loses && method === this.loses ? { status: 502 } : answer;
  }
  plex(path: string, q: URLSearchParams) {
    const send = (data: object) => ({ json: { MediaContainer: data } }), of = (id: string) => this.find(id);
    if (path === "/accounts") return send({ Account: [{ id: 1, name: this.owner ?? "" }, { id: 2, name: "other" }] });
    if (path === "/:/scrobble") { this.set(of(q.get("key")!).id, { watched: true, position: 0 }); this.counted++; return {}; }
    if (path === "/:/unscrobble") { this.set(of(q.get("key")!).id, { watched: false, position: 0 }); return {}; }
    if (path === "/:/timeline") {
      const { id } = of(q.get("ratingKey")!), to = Number(q.get("time")) / 1000, before = this.streams.get(this.stream);
      this.streams.set(this.stream, to);
      // As seen on a real one: it counts when a stream passes that point, and is deaf to one that began after it.
      if (to < LENGTH * 0.9) this.set(id, { position: to });
      else if (before !== undefined && before < LENGTH * 0.9) { this.set(id, { watched: true, position: 0 }); this.counted++; }
      return send({});
    }
    if (path === "/actions/removeFromContinueWatching") { this.set(of(q.get("ratingKey")!).id, { hidden: true }); return {}; }
    if (path === "/library/metadata/9/allLeaves" || path === "/library/metadata/9/children") return send({ Metadata: SHOW.map(this.plexItem) });
    if (path === "/status/sessions/history/all") return send({ Metadata: this.history.map((h) => ({ ...this.plexItem(SHOW.find((f) => f.id === h.id)!), viewedAt: Math.floor(h.at / 1000) })) });
    if (path === "/status/sessions") return send({ Metadata: [] });
    const ids = /^\/library\/metadata\/([\d,]+)/.exec(path)?.[1]?.split(",");
    return ids ? send({ Metadata: ids.flatMap((id) => (id === "9" ? [{ ratingKey: "9", type: "show", title: "番組" }] : this.find(id) ? [this.plexItem(this.find(id))] : [])) }) : send({ machineIdentifier: "m" });
  }
  other(method: string, path: string, body: Record<string, unknown>, q: URLSearchParams) {
    const own = path.startsWith(`/Users/${this.user}/`) ? path.slice(`/Users/${this.user}/`.length) : "", [, id, what] = /^(?:Items|PlayedItems)\/(\w+)(?:\/(\w+))?$/.exec(own) ?? [], s = id ? this.seen.get(id) : undefined;
    if (path === "/Users") return { json: this.people.map((Name, i) => ({ Id: i ? "other" : this.user, Name })) };
    if (own.startsWith("PlayedItems/")) { Object.assign(s!, method === "POST" ? { watched: true, position: 0, played: s!.played ?? Date.now() } : { watched: false, position: 0, played: null }); return { json: {} }; }
    if (what === "UserData") { Object.assign(s!, { position: Number(body.PlaybackPositionTicks) / 1e7, watched: body.Played === true, played: Date.parse(String(body.LastPlayedDate)) }); return { json: {} }; }
    if (what === "HideFromResume") { s!.hidden = q.get("Hide") === "true"; return { json: {} }; }
    if (path === "/Shows/9/Episodes") return { json: { Items: SHOW.map(this.item) } };
    if (own === "Items") return { json: { Items: q.get("Filters") === "IsPlayed" ? [...SHOW, ...FILMS].filter((f) => this.seen.get(f.id)!.watched).sort((a, b) => this.seen.get(b.id)!.played! - this.seen.get(a.id)!.played!).map(this.item) : [] } };
    if (/Ancestors$/.test(path)) return { json: [{ Type: "CollectionFolder", Name: "Shows" }] };
    if (path === "/Sessions") return { json: [] };
    if (own === "Items/9") return { json: { Id: "9", Type: "Series", Name: "番組" } };
    return s ? { json: this.item(this.find(id!)) } : { json: {} };
  }
}

describe("marking a video in the library", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const servers = { plex: new Server("plex"), jellyfin: new Server("jellyfin"), emby: new Server("emby") };
  const at: Record<string, string> = {};
  let me = "", other = "", session = "";
  const YT = "youtube:aaaaaaaaaaa", mine = (kind: keyof typeof servers, id: string) => `media:${at[kind]}:${servers[kind].id([...SHOW, ...FILMS].find((f) => f.id === id)!)}`, show = (kind: keyof typeof servers) => `show:${at[kind]}:9`;
  const marks = async () => Object.fromEntries((await query<{ item: string; watched: boolean }>("SELECT item, watched FROM watched_marks WHERE user_id = $1 ORDER BY item", [me])).map((m) => [m.item.split(":").pop(), m.watched]));
  const forget = async () => { await query("DELETE FROM watched_marks"); await query("DELETE FROM told_watched"); };
  const log = (media_ref: object, seconds: number, ago: number, connection: string | null = null, status = "logged") => one<{ id: string }>(
    "INSERT INTO entries (user_id, title, series, seconds, occurred_at, status, category, language, source, media_ref, connection_id) VALUES ($1, 'A video', 'A channel', $2, now() - $3 * interval '1 minute', $4, 'watching', 'ja', 'player', $5, $6) RETURNING id", [me, seconds, ago, status, JSON.stringify(media_ref), connection]);
  const connect = async (kind: keyof typeof servers, config: object = { account: "aki" }) => {
    const url = await serve(async (req, res) => {
      let text = ""; for await (const c of req) text += c;
      if (servers[kind].slow) await new Promise((r) => setTimeout(r, servers[kind].slow));
      if (servers[kind].gate && req.method !== "GET") { servers[kind].held++; await servers[kind].gate; }
      if (servers[kind].hangsUp && req.method !== "GET") { servers[kind].hung++; return void req.socket.destroy(); }
      servers[kind].stream = String(req.headers["x-plex-session-identifier"]);
      const a = servers[kind].answer(req.method!, new URL(req.url!, "http://x"), text ? JSON.parse(text) : {});
      res.writeHead(a.status ?? 200, { "Content-Type": "application/json" }).end(a.json === undefined ? "" : JSON.stringify(a.json));
    });
    at[kind] = (await one<{ id: string }>("INSERT INTO connections (user_id, type, name, config, secret, allow_private, last_ok_at, last_polled_at) VALUES ($1, $2, $2, $3, $4, true, now(), now()) RETURNING id", [me, kind, JSON.stringify({ url, ...config }), encrypt("k")]))!.id;
  };

  const follow = (account: string) => query("UPDATE connections SET config = config || jsonb_build_object('account', $2::text) WHERE id = $1", [at.plex, account]);
  /** Does something while `count` changes are on their way to a server, which answers only after that. */
  const meanwhile = async (kind: keyof typeof servers, count: number, work: () => Promise<unknown>) => {
    const server = servers[kind];
    let go = () => {};
    server.held = 0;
    server.gate = new Promise((r) => { go = r; });
    try {
      for (let i = 0; i < 1000 && server.held < count; i++) await new Promise((r) => setTimeout(r, 5));
      assert.equal(server.held, count);
      await work();
    } finally { server.gate = null; go(); }
  };
  /** For as long as `work` takes, the series has more episodes than are asked for at a time. */
  const LONG = 20, long = async (kind: keyof typeof servers, work: () => Promise<unknown>) => {
    const more = Array.from({ length: LONG }, (_, i): Film => ({ id: `m${i}`, season: 3, number: i, name: "More", language: "jpn" }));
    SHOW.push(...more);
    for (const { id } of more) servers[kind].seen.set(id, { watched: false, position: 0, played: null, hidden: false });
    try { await work(); } finally { for (const { id } of more) servers[kind].seen.delete(id); SHOW.splice(-LONG); }
  };

  before(async () => {
    await ready();
    me = await person("aki");
    other = await person("else", { invite: await auth.createInvite(me, null) });
    session = (await auth.signIn("aki", "a long password", { ip: null, userAgent: "test" }) as { token: string }).token;
    for (const kind of ["plex", "jellyfin", "emby"] as const) await connect(kind);
  });
  after(finish);
  beforeEach(async () => { for (const s of Object.values(servers)) s.forget(); await forget(); await query("DELETE FROM entries"); });

  for (const kind of ["plex", "jellyfin", "emby"] as const) {
    it(`goes to ${kind} and back, with the place`, async () => {
      const server = servers[kind];
      server.set("e2", { position: 600, played: Date.now() - 60_000 });
      assert.deepEqual(await aboutHeld(me, mine(kind, "e2"), { show: "9", length: null }).then(({ watched, position, before, show, seconds, removable }) => ({ watched, position, before, show, seconds, removable })),
        { watched: false, position: 600, before: 1, show: "9", seconds: LENGTH, removable: kind !== "jellyfin" });
      const done = await setWatched(me, { item: mine(kind, "e2"), watched: true });
      assert.deepEqual([server.watched(), server.seen.get("e2")!.position, done.items, done.failed, done.server?.toLowerCase()], ["e2", 0, [mine(kind, "e2")], 0, kind]);
      assert.deepEqual(Object.values(await marks()), [true]);
      const back = await undoWatched(me, done.undo);
      assert.deepEqual([server.watched(), server.seen.get("e2")!.position, back, await marks()], ["", 600, { items: [mine(kind, "e2")], lost: 0, since: 0, failed: 0, why: null }, {}]);
      assert.match((await undoWatched(me, done.undo)).why!, /anymore/, "twice");
    });
  }

  it("puts a place back for one that was watched and begun again", async () => {
    servers.plex.set("e1", { watched: true, position: 300 });
    const done = await setWatched(me, { item: mine("plex", "e1"), watched: false });
    assert.deepEqual([servers.plex.watched(), servers.plex.seen.get("e1")!.position], ["", 0]);
    await undoWatched(me, done.undo);
    assert.deepEqual([servers.plex.watched(), servers.plex.seen.get("e1")!.position], ["e1", 300]);
    assert.deepEqual(await marks(), {}, "nothing in Zuke says watched that did not before");
  });

  it("marks the earlier episodes of every season, specials only among themselves, and a series whole", async () => {
    assert.deepEqual(earlierThan(SHOW.map((f) => ({ id: f.id, special: f.season === 0 })), "e4").map((e) => e.id), ["e1", "e2", "e3"]);
    assert.deepEqual([earlierThan([{ id: "s1", special: true }, { id: "e1" }], "e1"), earlierThan([{ id: "s1", special: true }, { id: "s2", special: true }], "s2").length, earlierThan([{ id: "a" }], "b")], [[], 1, []]);
    servers.jellyfin.set("e1", { watched: true, played: 1 });
    const done = await setWatched(me, { item: mine("jellyfin", "e4"), watched: true, earlier: true });
    assert.equal(servers.jellyfin.watched(), "e1 e2 e3 e4");
    assert.deepEqual(servers.jellyfin.told.length, 3, "one that is watched already is not told again");
    await undoWatched(me, done.undo);
    assert.equal(servers.jellyfin.watched(), "e1");
    assert.equal((await aboutHeld(me, show("plex"), { show: null, length: null })).watched, false);
    servers.plex.set("e1", { watched: true });
    await setWatched(me, { item: show("plex"), watched: true });
    assert.deepEqual([servers.plex.watched(), (await aboutHeld(me, show("plex"), { show: null, length: null })).watched], ["s1 e1 e2 e3 e4", true]);
  });

  it("goes on when one fails, and says how many", async () => {
    servers.plex.refuses = "scrobble e2";
    const done = await setWatched(me, { item: show("plex"), watched: true });
    assert.deepEqual([servers.plex.watched(), done.failed, done.items.length, /500/.test(done.why!)], ["s1 e1 e3 e4", 1, 4, true]);
    servers.plex.refuses = "unscrobble e3";
    const back = await undoWatched(me, done.undo);
    assert.deepEqual([servers.plex.watched(), back.failed, back.items.length], ["e3", 1, 3]);
    servers.plex.refuses = null;
    assert.deepEqual([(await undoWatched(me, done.undo)).items, servers.plex.watched()], [[mine("plex", "e3")], ""], "what was left over");
    servers.plex.refuses = "scrobble";
    await assert.rejects(setWatched(me, { item: mine("plex", "e1"), watched: true }), /500/);
    servers.plex.forget();
    servers.plex.set("e1", { position: 90 });
    const one = await setWatched(me, { item: mine("plex", "e1"), watched: true });
    servers.plex.refuses = "timeline";
    assert.deepEqual([(await undoWatched(me, one.undo)).lost, servers.plex.watched()], [1, ""], "only the place is lost");
    servers.plex.forget();
    const away = await setWatched(me, { item: mine("plex", "e1"), watched: true });
    servers.plex.down = true;
    assert.deepEqual((await undoWatched(me, away.undo)).failed, 1, "a server that is away");
    servers.plex.down = false;
    assert.deepEqual([(await undoWatched(me, away.undo)).items.length, servers.plex.watched()], [1, ""], "and back");
  });

  it("undoes nothing that was marked again, for nobody else, and not on another server", async () => {
    const first = await setWatched(me, { item: mine("plex", "e1"), watched: true });
    assert.match((await undoWatched(other, first.undo)).why!, /anymore/);
    await new Promise((r) => setTimeout(r, 5));
    await setWatched(me, { item: mine("plex", "e1"), watched: false });
    await setWatched(me, { item: mine("plex", "e1"), watched: true });
    assert.deepEqual([(await undoWatched(me, first.undo)).items, servers.plex.watched()], [[], "e1"]);
  });

  it("lets no change meet another halfway", async () => {
    const all = await setWatched(me, { item: show("plex"), watched: true });
    servers.plex.slow = 15;
    const [back, newer] = await Promise.all([undoWatched(me, all.undo), setWatched(me, { item: mine("plex", "e4"), watched: true })]);
    assert.deepEqual([back.failed, newer.failed, servers.plex.watched()], [0, 0, "e4"]);
    servers.plex.forget(); await forget();
    await long("plex", async () => {
      const series = setWatched(me, { item: show("plex"), watched: true });
      await meanwhile("plex", 6, async () => { await follow("other"); await forget(); });
      assert.deepEqual([(await series).items.length, await marks()], [6, {}], "nobody's marks are kept for another person, and the rest is not for them");
    });
    await follow("aki");
    servers.plex.forget();
    const first = setWatched(me, { item: show("plex"), watched: true });
    let refused = Promise.resolve();
    await meanwhile("plex", SHOW.length, async () => {
      refused = assert.rejects(setWatched(me, { item: mine("plex", "e4"), watched: false }), /meantime/);
      // It looks up whom it is for at once, and then waits for its turn.
      await new Promise((r) => setTimeout(r, 100));
      // The owner goes by another name now, so the server takes what comes for the other person.
      servers.plex.owner = "other";
      await follow("other");
    });
    await Promise.all([first, refused]);
    await follow("aki");
  });

  it("writes nothing for a person who is being changed at that moment", async () => {
    let marking = Promise.resolve(), waited = false;
    await transaction(async (db) => {
      await db.query("UPDATE connections SET config = config || '{\"account\": \"other\"}' WHERE id = $1", [at.plex]);
      marking = assert.rejects(setWatched(me, { item: mine("plex", "e1"), watched: true }), /meantime/);
      marking.catch(() => {});
      const { pid } = (await db.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!, waits = () => one("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))", [pid]);
      for (let i = 0; i < 100 && !waited; i++) { waited = (await waits()) !== null; await new Promise((r) => setTimeout(r, 20)); }
    });
    // Set back any earlier, the mark could find the first person again, and be right to.
    await marking.finally(() => follow("aki"));
    assert.deepEqual([waited, await marks(), servers.plex.watched()], [true, {}, ""]);
  });

  it("keeps what is up next after something was taken back", async () => {
    const { upNext } = await import("../lib/upNext"), items = ["s1", "e1", "e2", "e3", "e4"].map((id) => mine("plex", id)), { id } = (await one<{ id: string }>("INSERT INTO playlists (user_id, name) VALUES ($1, 'Next') RETURNING id", [me]))!;
    for (const [i, item] of items.entries()) await query("INSERT INTO playlist_items (playlist_id, item, connection_id, title, seconds, position) VALUES ($1, $2, $3, $2, $4, $5)", [id, item, at.plex, LENGTH, i]);
    const next = async () => { const list = (await keptPlaylist(me, id))!; return items.indexOf(upNext(list.parts, list.watched)?.item ?? ""); };
    await setWatched(me, { item: items[2], watched: true, earlier: true });
    assert.equal(await next(), 3, "after the last of several at once");
    await undoWatched(me, (await setWatched(me, { item: show("plex"), watched: false })).undo);
    await forget(); servers.plex.forget();
    await setWatched(me, { item: items[3], watched: true });
    await setWatched(me, { item: items[0], watched: true });
    assert.equal(await next(), 1);
    await undoWatched(me, (await setWatched(me, { item: items[3], watched: false })).undo);
    assert.equal(await next(), 1, "and not after the one that was taken back");
  });

  it("leaves alone what played since, or belongs to somebody else by now", async () => {
    servers.plex.set("e2", { position: 80 });
    const done = await setWatched(me, { item: show("plex"), watched: true });
    servers.plex.set("e2", { position: 200 });
    servers.plex.set("e3", { watched: false });
    const back = await undoWatched(me, done.undo);
    assert.deepEqual([servers.plex.watched(), servers.plex.seen.get("e2")!.position, back.items.length, back.since], ["e2", 200, 3, 2]);
    servers.jellyfin.set("e1", { position: 50 });
    const theirs = await setWatched(me, { item: mine("jellyfin", "e1"), watched: true });
    servers.jellyfin.user = "u2";
    assert.match((await undoWatched(me, theirs.undo)).why!, /anymore/, "the name went to another person there");
    assert.equal(servers.jellyfin.watched(), "e1");
  });

  it("puts back what a server had put back without saying so, unless it played after that", async () => {
    for (const [kind, method] of [["plex", "PUT"], ["jellyfin", "DELETE"]] as const) for (const played of [0, 200]) {
      const server = servers[kind];
      server.set("e1", { position: 80 });
      const { undo } = await setWatched(me, { item: mine(kind, "e1"), watched: true });
      server.loses = method;
      const lost = await undoWatched(me, undo);
      server.loses = null; server.told = [];
      assert.deepEqual([lost.failed, server.watched(), server.seen.get("e1")!.position], [1, "", 0]);
      if (played) server.set("e1", { position: played });
      const back = await undoWatched(me, undo);
      assert.deepEqual([back.items.length, back.since, server.seen.get("e1")!.position, Object.keys(await marks()).length], played ? [0, 1, 200, 1] : [1, 0, 80, 0]);
      assert.deepEqual(server.told.filter((t) => /scrobble|PlayedItems/.test(t)), [], "nothing is asked for twice");
      server.forget(); await forget();
    }
  });

  it("knows which of a long series it never came to", async () => {
    const server = servers.emby, last = `m${LONG - 1}`;
    await long("emby", async () => {
      for (const { id } of SHOW) server.set(id, { watched: true, position: 80 });
      const { undo } = await setWatched(me, { item: show("emby"), watched: false });
      server.hangsUp = true;
      assert.equal((await undoWatched(me, undo)).failed, SHOW.length);
      server.hangsUp = false;
      server.set(last, { watched: true, position: 0 });
      const back = await undoWatched(me, undo);
      assert.deepEqual([back.items.length, back.since, server.seen.get("e1")!.position, server.seen.get(last)!.position], [SHOW.length - 1, 1, 80, 0], "it was watched to its end since");
    });
  });

  it("stays with one person when their name goes to somebody else halfway", async () => {
    const server = servers.jellyfin, { library, connection } = await openLibrary(me, at.jellyfin!), first = (await library.changes(connection))!;
    server.user = "u2";
    const later = (await library.changes(connection))!;
    assert.deepEqual([first.person, later.person], [USER, "u2"]);
    await library.mark(first.connection, "e1", false);
    await library.mark(later.connection, "e1", false);
    assert.deepEqual(server.told, [first, later].map(({ person }) => `DELETE /Users/${person}/PlayedItems/e1`));
  });

  it("rolls back what Zuke kept when it cannot note that it tells a server", async () => {
    await query("ALTER TABLE told_watched RENAME TO told_elsewhere");
    try { await assert.rejects(setWatched(me, { item: mine("emby", "e1"), watched: true })); } finally { await query("ALTER TABLE told_elsewhere RENAME TO told_watched"); }
    assert.deepEqual([await marks(), servers.emby.watched()], [{}, ""]);
  });

  it("is for the person a connection follows", async () => {
    await assert.rejects(setWatched(other, { item: mine("plex", "e1"), watched: true }), /not connected/);
    for (const owner of ["somebody", null]) {
      servers.plex.owner = owner;
      const { watched, before, removable } = await aboutHeld(me, mine("plex", "e3"), { show: "9", length: null });
      assert.deepEqual([watched, before, removable], [null, 0, false]);
      await assert.rejects(setWatched(me, { item: show("plex"), watched: true }), /owner/);
      await assert.rejects(takeOff(me, mine("plex", "e1")), /owner/);
    }
    servers.plex.owner = null;
    await query("UPDATE connections SET config = config - 'account' WHERE id = $1", [at.plex]);
    await setWatched(me, { item: mine("plex", "e1"), watched: true });
    assert.equal(servers.plex.watched(), "e1", "a server nobody signed in to has one person");
    await query("UPDATE connections SET config = config || '{\"account\": \"aki\"}' WHERE id = $1", [at.plex]);
    servers.plex.owner = "aki";
    await updateConnection({ id: me, is_admin: true } as Parameters<typeof updateConnection>[0], at.plex!, { config: { ...(await one<{ config: Record<string, string> }>("SELECT config FROM connections WHERE id = $1", [at.plex]))!.config, account: "other" } });
    assert.deepEqual(await marks(), {}, "another person watched other videos");
    await query("UPDATE connections SET config = config || '{\"account\": \"aki\"}' WHERE id = $1", [at.plex]);
  });

  it("takes a video off Continue watching where the server can, until it plays in Zuke", async () => {
    for (const kind of ["plex", "emby"] as const) { await takeOff(me, mine(kind, "e2")); assert.equal(servers[kind].seen.get("e2")!.hidden, true); }
    await assert.rejects(takeOff(me, mine("jellyfin", "e2")), /no way/);
    const { openLibrary } = await import("../lib/media"), { connection, library } = await openLibrary(me, at.emby!);
    const play = (position: number) => library.report(connection, "e2", { session: "one", state: "playing", position, seconds: LENGTH });
    await play(0);
    assert.equal(servers.emby.seen.get("e2")!.hidden, true, "a stream that is only prepared brings nothing back");
    await play(5); await play(15);
    assert.deepEqual([servers.emby.seen.get("e2")!.hidden, servers.emby.told.filter((t) => t.endsWith("Hide false") || t.endsWith("HideFromResume false")).length], [false, 1]);
    await takeOff(me, mine("emby", "e2")); await play(25);
    assert.equal(servers.emby.seen.get("e2")!.hidden, false, "also when it was taken off while it was open");
  });

  // ---------------------------------------------------------------- never time

  const outage = async (kind: keyof typeof servers, work: () => Promise<unknown>) => {
    await query("UPDATE connections SET last_ok_at = now() - interval '3 hours', last_polled_at = CASE WHEN id = $1 THEN NULL ELSE now() END, state = state - 'missed'", [at[kind]]);
    await work();
    await pollDue();
    for (let i = 0; i < 100 && (await one("SELECT 1 FROM connections WHERE id = $1 AND (last_ok_at < now() - interval '1 minute' OR state ? 'missed')", [at[kind]])); i++) { await new Promise((r) => setTimeout(r, 20)); await query("UPDATE connections SET last_polled_at = NULL WHERE id = $1", [at[kind]]); await pollDue(); }
    return (await query<{ ref: string }>("SELECT media_ref->>$2 AS ref FROM entries WHERE user_id = $1 ORDER BY 1", [me, kind])).map((e) => e.ref).join(" ");
  };
  for (const kind of ["jellyfin", "emby"] as const) {
    it(`adds no time through the history of ${kind} after an outage`, async () => {
      const server = servers[kind], hour = 3600_000;
      assert.equal(await outage(kind, async () => { await setWatched(me, { item: mine(kind, "e2"), watched: true }); await setWatched(me, { item: show(kind), watched: true }); }), "", "marked, and then its series");
      server.forget(); await forget();
      server.set("e1", { watched: true, played: Date.now() - 24 * hour });
      assert.equal(await outage(kind, async () => undoWatched(me, (await setWatched(me, { item: mine(kind, "e1"), watched: false })).undo)), "", "watched long ago, taken back, and undone");
      assert.equal(await outage(kind, async () => setWatched(me, { item: show(kind), watched: true })), "", "and its series after that");
      const as = async (account: string) => updateConnection({ id: me, is_admin: true } as Parameters<typeof updateConnection>[0], at[kind]!, { config: { ...(await one<{ config: Record<string, string> }>("SELECT config FROM connections WHERE id = $1", [at[kind]]))!.config, account } });
      server.people = ["aki", "other"];
      await as("other"); await as("aki");
      assert.equal(await outage(kind, async () => {}), "", "and after the connection followed somebody else for a while");
      server.people = ["akiko"];
      await as("akiko");
      assert.equal(await outage(kind, async () => {}), "", "and after that person got another name");
      server.people = ["aki"]; server.user = "u9";
      await as("aki");
      assert.equal(await outage(kind, async () => {}), "e1 e2 e3 e4 s1", "which says nothing about whoever has the old one now");
      await query("DELETE FROM entries");
      server.forget(); await forget();
      server.set("e3", { position: 200, played: Date.now() - hour });
      assert.equal(await outage(kind, () => setWatched(me, { item: mine(kind, "e3"), watched: true })), "", "begun before, which is the day the server keeps");
      server.forget(); await forget();
      await setWatched(me, { item: mine(kind, "e1"), watched: true });
      await setWatched(me, { item: mine(kind, "e1"), watched: false });
      await query("UPDATE told_watched SET told_at = now() - interval '1 hour'");
      assert.equal(await outage(kind, async () => { server.loses = "POST"; await assert.rejects(setWatched(me, { item: mine(kind, "e1"), watched: true })); server.loses = null; }), "", "did it, but its answer got lost");
      assert.equal(server.watched(), "e1");
      server.forget(); await forget();
      server.set("e2", { watched: true, played: Date.now() - hour });
      server.refuses = "DELETE";
      assert.equal(await outage(kind, () => assert.rejects(setWatched(me, { item: mine(kind, "e2"), watched: false }))), "e2", "really watched, and the mark against it never got there");
      await query("DELETE FROM entries");
      server.forget(); await forget();
      await setWatched(me, { item: mine(kind, "e3"), watched: true });
      await query("UPDATE told_watched SET told_at = now() - interval '1 hour'");
      assert.equal(await outage(kind, async () => { server.set("e3", { watched: true, played: Date.now() - 10 * 60_000 }); }), "e3", "one that plays later is time again");
    });
  }
  it("adds no time for somebody else here who follows the same person", async () => {
    const { config } = (await one<{ config: object }>("SELECT config FROM connections WHERE id = $1", [at.jellyfin]))!, mineThere = at.jellyfin!;
    at.jellyfin = (await one<{ id: string }>("INSERT INTO connections (user_id, type, name, config, secret, allow_private) VALUES ($1, 'jellyfin', 'Theirs', $2, $3, true) RETURNING id", [other, JSON.stringify(config), encrypt("k")]))!.id;
    await outage("jellyfin", () => setWatched(me, { item: `media:${mineThere}:e1`, watched: true }));
    const logged = async () => (await query("SELECT 1 FROM entries WHERE user_id = $1", [other])).length;
    assert.equal(await logged(), 0);
    await outage("jellyfin", forget);
    assert.equal(await logged(), 1, "which it would be otherwise");
    await query("DELETE FROM connections WHERE id = $1", [at.jellyfin]);
    at.jellyfin = mineThere;
  });
  it("keeps every viewing Plex has in its history", async () => {
    servers.plex.history = [{ id: "e1", at: Date.now() - 3600_000 }];
    servers.plex.set("e1", { watched: true });
    assert.equal(await outage("plex", async () => undoWatched(me, (await setWatched(me, { item: mine("plex", "e1"), watched: false })).undo)), number("e1"));
  });

  // ------------------------------------------------------------------ in Zuke

  const list = async (items: string[]) => {
    const { id } = (await one<{ id: string }>("INSERT INTO playlists (user_id, name) VALUES ($1, 'List') RETURNING id", [me]))!;
    for (const [i, item] of items.entries()) await query("INSERT INTO playlist_items (playlist_id, item, connection_id, title, seconds, position) VALUES ($1, $2, $3, $2, $4, $5)", [id, item, item.startsWith("media:") ? item.split(":")[1] : null, LENGTH, i]);
    return async () => { const { watched } = (await keptPlaylist(me, id))!; return Object.fromEntries(items.flatMap((i) => (watched[i] ? [[i.split(":").pop(), watched[i].marked ? "marked" : watched[i].seconds]] : []))); };
  };
  it("counts in a playlist, and only what is added after a mark that says not watched", async () => {
    const item = "aaaaaaaaaaa", look = await list([YT, mine("plex", "e1")]);
    const held = async () => (await aboutHeld(me, YT, { show: null, length: LENGTH })).watched;
    const old = await log({ youtube: item }, 1400, 600);
    assert.deepEqual([await look(), await held()], [{ [item]: 1400 }, true]);
    const off = await setWatched(me, { item: YT, watched: false });
    assert.deepEqual([await look(), await held(), off.server], [{}, false, null]);
    await query("UPDATE entries SET seconds = 1500 WHERE id = $1", [old!.id]);
    assert.deepEqual(await look(), { [item]: 100 }, "a viewing that goes on");
    await query("DELETE FROM entries WHERE id = $1", [old!.id]);
    await log({ youtube: item }, 1300, -1);
    assert.deepEqual([await look(), await held()], [{ [item]: 1300 }, true], "whatever became of the old one");
    await query("UPDATE watched_marks SET marked_at = now() - interval '1 hour'");
    await query("UPDATE entries SET occurred_at = now() - interval '30 minutes'");
    const again = await setWatched(me, { item: YT, watched: false });
    assert.deepEqual([await look(), again.undo !== null], [{}, true]);
    await undoWatched(me, again.undo);
    assert.deepEqual(await look(), { [item]: 1300 });
    await setWatched(me, { item: YT, watched: true });
    await setWatched(me, { item: mine("plex", "e1"), watched: true });
    assert.deepEqual(await look(), { [item]: "marked", [number("e1")]: "marked" });
    await assert.rejects(setWatched(me, { item: "playlist:PLtest0000001", watched: true }), /Only a video/);
    await assert.rejects(setWatched(me, { item: `playlist:${at.plex}:5`, watched: true }), /not in the/);
  });

  // ------------------------------------------------------------------- log it

  it("logs a whole video by hand, judged by its language, and tells no server", async () => {
    const done = await logNow({ id: me }, mine("plex", "e1"));
    const entry = (await one<Record<string, unknown>>("SELECT status, source, site, language, seconds, connection_id, media_ref, now() - occurred_at < interval '1 minute' AS now FROM entries WHERE id = $1", [done.id]))!;
    assert.deepEqual({ ...entry, connection_id: entry.connection_id === at.plex }, { status: "logged", source: "manual", site: "Plex", language: "ja", seconds: LENGTH, connection_id: true, media_ref: { plex: number("e1") }, now: true });
    assert.deepEqual([servers.plex.watched(), servers.plex.told], ["", []]);
    const english = await logNow({ id: me }, mine("plex", "f1"));
    assert.ok(english.id === null && english.reason, "in a language nobody learns");
    const unknown = await logNow({ id: me }, mine("plex", "f2"));
    assert.ok(unknown.id && unknown.waits, "in one nobody knows");
    assert.deepEqual((await ask("DELETE", `entries/${done.id}`, session)).status, 200);
  });

  it("logs a video from YouTube the same way", async () => {
    const known = (id: string, language: string | null) => query("INSERT INTO youtube_answers (key, answer, until) VALUES ($1, $2, now() + interval '1 day')", [`video:${id}`, JSON.stringify({ id, title: "A video", channel: "A channel", seconds: 300, language, likelyLanguage: null })]);
    await Promise.all([known("bbbbbbbbbbb", "ja"), known("ccccccccccc", "en"), known("ddddddddddd", null)]);
    const [ja, en, none] = await Promise.all(["bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"].map((id) => logNow({ id: me }, `youtube:${id}`)));
    assert.deepEqual([ja!.seconds, ja!.waits, en!.id, Boolean(en!.reason), none!.waits], [300, false, null, true, true]);
    assert.deepEqual(await one("SELECT source, site, language, seconds::int AS seconds, media_ref FROM entries WHERE id = $1", [ja!.id]), { source: "manual", site: "YouTube", language: "ja", seconds: 300, media_ref: { youtube: "bbbbbbbbbbb" } });
    assert.equal((await aboutHeld(me, "youtube:bbbbbbbbbbb", { show: null, length: null })).watched, true, "its length is in the log");
  });

  it("stops when a server does not answer anymore", async () => {
    servers.emby.hangsUp = true;
    const started = Date.now();
    await long("emby", () => assert.rejects(setWatched(me, { item: show("emby"), watched: true })));
    assert.ok(Date.now() - started < 10_000);
    assert.deepEqual([await marks(), servers.emby.hung], [{}, 6], "only those that were on their way");
  });

  it("counts as watched on Plex however often its stream was opened again", async () => {
    const server = servers.plex, [user] = await query<Parameters<typeof recordWatching>[0]>("SELECT * FROM users WHERE id = $1", [me]);
    type Word = [stream: string, share: number, state?: string];
    const say = ([stream, share, state = "playing"]: Word) => recordWatching(user!, { connection: at.plex, item: server.id(SHOW[1]!), session: "abcdef012345", stream: `fedcba54321${stream}`, started: Date.now(), seconds: 0, position: LENGTH * share, length: LENGTH, state });
    const result = () => {
      const now = [server.watched(), Math.round(server.seen.get("e1")!.position / LENGTH * 100), server.counted];
      server.forget();
      return now;
    };
    const play = async (...words: Word[]) => { for (const word of words) await say(word); return result(); };
    assert.deepEqual(await play(["a", 0.5], ["a", 0.89]), ["", 89, 0]);
    assert.deepEqual(await play(["a", 0.89], ["a", 0.91], ["a", 0.99, "paused"], ["a", 1, "stopped"]), ["e1", 0, 1], "by itself, and once");
    assert.deepEqual(await play(["a", 0.89], ["b", 0.91], ["b", 0.95], ["c", 1, "stopped"]), ["e1", 0, 1], "the stream broke off near the end");
    assert.deepEqual(await play(["a", 0.89, "stopped"], ["b", 0.92, "stopped"]), ["e1", 0, 1], "gone on with on the next day");
    assert.deepEqual(await play(["a", 0.3], ["b", 0.95]), ["", 30, 0], "only a line near the end was opened");
    await play(["a", 0.89]);
    server.set("e1", { watched: true });
    assert.deepEqual(await play(["a", 0.89], ["b", 0.91], ["b", 0.95]), ["e1", 0, 1], "a second time");
    await say(["a", 0.89]); await say(["a", 0.91]);
    server.set("e1", { watched: false });
    assert.deepEqual(await play(["a", 0.93], ["a", 0.95]), ["", 0, 1], "marked as not watched while it still plays");
    await say(["a", 0.89]);
    server.slow = 15;
    await Promise.all([say(["b", 0.91]), say(["b", 0.92, "stopped"])]);
    assert.deepEqual(result(), ["e1", 0, 1], "two reports at once");
    await say(["a", 0.89]);
    server.refuses = "timeline"; server.streams.set("fedcba54321b", 0);
    await say(["b", 0.91]);
    assert.deepEqual(result(), ["", 89, 0], "a place that Plex refused says nothing");
    for (const owner of ["somebody", null]) {
      server.set("e1", { position: LENGTH * 0.89 });
      server.owner = owner;
      assert.deepEqual(await play(["b", 0.95]), ["", 89, 0], "only for the person who watched");
    }
  });

  it("answers over the API, and only to who is signed in", async () => {
    assert.equal((await ask("GET", `library/held?item=${encodeURIComponent(mine("plex", "e1"))}`, null)).status, 401);
    const held = (await ask("GET", `library/held?item=${encodeURIComponent(mine("plex", "e1"))}&show=9`, session)).json;
    assert.deepEqual([held.watched, held.saved, held.show], [false, false, "9"]);
    const marked = (await ask("POST", "library/watched", session, { item: mine("plex", "e1"), watched: true })).json;
    assert.deepEqual([servers.plex.watched(), marked.items.length], ["e1", 1]);
    assert.deepEqual([(await ask("POST", "library/watched", session, { undo: marked.undo })).json.items.length, servers.plex.watched()], [1, ""]);
    assert.ok((await ask("POST", "library/watched", session, { item: "nonsense", watched: true })).json.error);
    assert.equal((await ask("POST", "library/nothing", session, {})).status, 404);
  });
});
