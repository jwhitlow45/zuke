import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

/**
 * Runs against a real Postgres, in a database of its own that is dropped at the
 * end. Skipped when none is running, so `pnpm test` works without Docker.
 */
const admin = process.env.TEST_DATABASE_URL ?? "postgres://zuke:zuke@localhost:5433/zuke";
const name = `zuke_test_${randomUUID().slice(0, 8)}`;
const { Client } = await import("pg").then((m) => m.default);
const root = new Client({ connectionString: admin, connectionTimeoutMillis: 2000 });
const available = await root.connect().then(() => true, () => false);
if (available) await root.query(`CREATE DATABASE ${name}`);
process.env.DATABASE_URL = admin.replace(/\/[^/]*$/, `/${name}`);

const { pool, query, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { observe } = await import("../lib/live");
const { insertEntry } = await import("../lib/entries");
const { resolve } = await import("../lib/review");
const { dashboard } = await import("../lib/stats");
const { totpAt, currentStep } = await import("../lib/totp");
const { anki } = await import("../lib/sources/anki");
const { audiobookshelf } = await import("../lib/sources/audiobookshelf");
const { TvListener } = await import("../lib/sources/youtubeTv");
type Observed = import("../lib/entries").Observed;

const servers: http.Server[] = [];
const serve = async (handler: http.RequestListener) => {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const body = async (req: http.IncomingMessage) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text;
};

describe("with a database", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let userId = "";
  let connection = { id: "", user_id: "", type: "plex" };
  const show = (over: Partial<Observed> = {}): Observed => ({
    category: "watching", title: "S01E01 Pilot", series: "Polar Bear Cafe", library: "Anime", url: null, originalLanguage: "ja", subtitleLanguage: "en", mediaRef: { plex: "1" },
    tracks: [{ language: "eng", title: null, selected: true }], ...over,
  });

  before(async () => {
    userId = await auth.createAccount({ username: "Test", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    const [c] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name) VALUES ($1, 'plex', 'Plex') RETURNING id", [userId]);
    connection = { id: c!.id, user_id: userId, type: "plex" };
  });
  after(async () => {
    servers.forEach((s) => { s.closeAllConnections(); s.close(); });
    await pool().end();
    await root.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await root.end();
  });

  /** Plays a script of [seconds from start, state] looks, then lets it finish. */
  const play = async (key: string, item: Observed, looks: [number, "play" | "pause" | "gone"][]) => {
    const start = Date.parse("2026-05-01T12:00:00Z");
    for (const [at, state] of looks) await observe(connection, state === "gone" ? [] : [{ key, playing: state === "play", item }], new Date(start + at * 1000));
    await observe(connection, [], new Date(start + looks.at(-1)![0] * 1000 + 120_000));
    return query<{ status: string; seconds: number; language: string; tagged_language: string; subtitle_language: string }>("SELECT * FROM entries WHERE external_id LIKE $1", [`plex:${connection.id}:${key}:%`]);
  };
  const every15 = (from: number, to: number, state: "play" | "pause") => Array.from({ length: (to - from) / 15 }, (_, i) => [from + i * 15, state] as [number, "play" | "pause"]);

  it("counts playing time and not pauses", async () => {
    const [e] = await play("pause", show({ tracks: [{ language: "jpn", title: null, selected: true }] }), [...every15(0, 300, "play"), ...every15(300, 900, "pause"), ...every15(900, 1200, "play")]);
    // 300 before the pause and 285 after it, since the last look has nothing following it.
    assert.deepEqual([e!.status, e!.seconds, e!.subtitle_language], ["logged", 585, "en"]);
  });
  it("does not credit time the worker was down for", async () => {
    const [e] = await play("gap", show({ tracks: [{ language: "jpn", title: null, selected: true }] }), [...every15(0, 120, "play"), [3600, "play"], [3615, "play"]]);
    assert.equal(e!.seconds, 105 + 45 + 15);
  });
  it("ignores something opened for a moment", async () => assert.equal((await play("brief", show(), every15(0, 45, "play"))).length, 0));
  it("sends a mistagged show to review, then remembers the answer for the next episode", async () => {
    const [first] = await play("bear1", show(), every15(0, 600, "play"));
    assert.deepEqual([first!.status, first!.language, first!.tagged_language], ["review", "ja", "en"]);
    const updated = await resolve(userId, { status: "review", source: "plex", name: "Polar Bear Cafe", library: "Anime", connection_id: connection.id, action: "count", language: "ja", remember: "library" });
    assert.equal(updated, 1);
    const [next] = await play("bear2", show({ series: "Mushi-Shi" }), every15(0, 600, "play"));
    assert.deepEqual([next!.status, next!.language], ["logged", "ja"]);
    const [dub] = await play("dub", show({ series: "Frieren", tracks: [{ language: "jpn", title: null, selected: false }, { language: "eng", title: null, selected: true }] }), every15(0, 600, "play"));
    assert.equal(dub!.status, "skipped");
  });
  it("leaves skipped and unreviewed time out of the dashboard", async () => {
    await transaction((db) => insertEntry(db, userId, { category: "watching", title: "Now", source: "manual", occurred_at: new Date(), seconds: 600, language: "ja" }));
    await transaction((db) => insertEntry(db, userId, { status: "skipped", category: "watching", title: "Dub", source: "manual", occurred_at: new Date(), seconds: 9999, language: "en" }));
    const user = { id: userId, username: "Test", is_admin: true, timezone: "UTC", day_start_hour: 0, mfa: false, vessel: "jar", onboarded: true, languages: [{ language: "ja", goal_minutes: 60 }] };
    const data = await dashboard(user, null, 7);
    assert.deepEqual([data.today.watching, data.rangeSeconds, data.goalSeconds, data.streak], [600, 600, 3600, 1]);
  });

  it("runs the whole two-factor flow, with each code usable once", async () => {
    const client = { ip: null, userAgent: "test" };
    const { token } = await auth.signIn("TEST", "a long password", client);
    const user = (await auth.userForSession(token))!;
    const { secret } = await auth.beginMfa(user);
    const now = currentStep();
    const recovery = await auth.finishMfa(user, totpAt(secret, now - 1), token);
    assert.equal(recovery.length, 10);

    const login = await auth.signIn("test", "a long password", client);
    assert.equal(login.needsCode, true);
    assert.equal(await auth.userForSession(login.token), null, "a password alone must not sign in");
    await assert.rejects(auth.submitCode(login.token, totpAt(secret, now - 1), ""), /did not work/);
    const verified = await auth.submitCode(login.token, totpAt(secret, now), "");
    assert.equal((await auth.userForSession(verified))!.mfa, true);

    const second = await auth.signIn("test", "a long password", client);
    await auth.submitCode(second.token, recovery[0]!, "");
    const third = await auth.signIn("test", "a long password", client);
    await assert.rejects(auth.submitCode(third.token, recovery[0]!, ""), /did not work/);
  });
  it("stops guessing", async () => {
    const guess = () => auth.signIn("nobody", "wrong password", { ip: null, userAgent: "" });
    for (let i = 0; i < 8; i++) await assert.rejects(guess(), /Wrong username/);
    await assert.rejects(guess(), /Too many/);
  });
  it("makes a new account answer the setup questions first", async () => {
    const id = await auth.createAccount({ username: "newcomer", password: "a long password", invite: await auth.createInvite(userId, null) });
    const user = (await auth.userForSession(await auth.startVerifiedSession(id, "")))!;
    assert.deepEqual([user.onboarded, user.languages, user.vessel], [false, [], "jar"]);
  });
  it("allows only one first account, and invitations only once", async () => {
    const account = (username: string, invite?: string) => auth.createAccount({ username, password: "a long password", languages: [{ language: "ko" }], invite });
    await assert.rejects(account("intruder"), /invitation/);
    const invite = await auth.createInvite(userId, null);
    await account("friend", invite);
    await assert.rejects(account("other", invite), /invitation/);
  });

  it("imports Anki reviews by deck and day, including subdecks, without double counting", async () => {
    const day = Date.parse("2026-06-10T10:00:00Z");
    const url = await serve(async (req, res) => {
      const { action, params, key } = JSON.parse(await body(req));
      const reviews: Record<string, unknown[]> = {
        Japanese: [[day, 1, 0, 3, 1, 1, 2500, 6000, 0]], "Japanese::Core": [[day + 1000, 2, 0, 3, 1, 1, 2500, 4000, 0], [day + 86_400_000, 3, 0, 3, 1, 1, 2500, 5000, 0]], Geography: [[day, 9, 0, 3, 1, 1, 2500, 99_000, 0]],
      };
      const result = key !== "k" ? null : action === "deckNames" ? Object.keys(reviews) : reviews[params.deck]!.filter((r) => (r as number[])[0]! > params.startID);
      res.end(JSON.stringify(key === "k" ? { result, error: null } : { result: null, error: "valid api key must be provided" }));
    });
    const c = { id: connection.id, user_id: userId, type: "anki", name: "Anki", config: { url, decks: { Japanese: "ja" } }, secret: "k", state: {}, allow_private: true };
    const context = { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 };
    for (let i = 0; i < 2; i++) {
      const { entries } = await anki.poll(c, context);
      await transaction(async (db) => { for (const e of entries!) await insertEntry(db, userId, e.entry, e.onDuplicate); });
    }
    const rows = await query<{ seconds: number; units: number }>("SELECT seconds, units FROM entries WHERE source = 'anki' ORDER BY occurred_at", []);
    assert.deepEqual(rows, [{ seconds: 10, units: 2 }, { seconds: 5, units: 1 }]);
    await assert.rejects(anki.poll({ ...c, secret: "bad" }, context), /api key/);
  });

  it("copies Audiobookshelf sessions, updating one that is still growing", async () => {
    const at = Date.parse("2026-06-11T10:00:00Z");
    let listened = 600;
    const url = await serve((req, res) => {
      const session = (id: string, title: string, language: string | null, seconds: number) => ({ id, mediaType: "book", displayTitle: title, mediaMetadata: { title, language }, timeListening: seconds, startedAt: at, updatedAt: at });
      res.end(JSON.stringify({ sessions: [session("a", "コンビニ人間", "Japanese", listened), session("b", "Dune", "en", 900), session("c", "銀河鉄道の夜", null, 900), session("d", "短い", "ja", 5)] }));
    });
    const c = { id: connection.id, user_id: userId, type: "audiobookshelf", name: "ABS", config: { url }, secret: "k", state: {}, allow_private: true };
    for (listened of [600, 1500]) {
      const { entries } = await audiobookshelf.poll(c, { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 });
      await transaction(async (db) => { for (const e of entries!) await insertEntry(db, userId, e.entry, e.onDuplicate); });
    }
    const rows = await query("SELECT title, status, seconds FROM entries WHERE source = 'audiobookshelf' ORDER BY title COLLATE \"C\"", []);
    assert.deepEqual(rows, [{ title: "Dune", status: "skipped", seconds: 900 }, { title: "コンビニ人間", status: "logged", seconds: 1500 }, { title: "銀河鉄道の夜", status: "logged", seconds: 900 }]);
  });

  it("follows a TV through play, ads, pause, and disconnect", async () => {
    let stream: http.ServerResponse | undefined;
    const chunk = (events: unknown[]) => { const s = JSON.stringify(events); return `${s.length}\n${s}`; };
    process.env.YOUTUBE_LOUNGE_URL = await serve(async (req, res) => {
      const path = req.url!.split("?")[0];
      const form = new URLSearchParams(await body(req));
      if (path === "/pairing/get_lounge_token_batch") return void res.end(JSON.stringify({ screens: [{ screenId: form.get("screen_ids"), loungeToken: "t" }] }));
      if (path === "/pairing/get_screen_availability") return void res.end(JSON.stringify({ screens: [{ status: "online" }] }));
      if (req.method === "POST") return void res.end(chunk([[0, ["c", "sid"]], [1, ["S", "gs"]]]));
      stream = res;
      res.write(chunk([[2, ["nowPlaying", { videoId: "jNQXAC9IVRw", state: "1", currentTime: "0", duration: "19" }]]]));
    });
    const tv = new TvListener("screen", 50);
    const seen = async (test: () => boolean) => { for (let i = 0; i < 200 && !test(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(test()); };
    const inside = tv as unknown as { videoId: string; state: number; sid: string };
    await seen(() => inside.state === 1);
    assert.equal(inside.videoId, "jNQXAC9IVRw");
    stream!.write(chunk([[3, ["onAdStateChange", { adState: "1" }]]]));
    await seen(() => inside.state === 1081);
    stream!.write(chunk([[4, ["onStateChange", { state: "2" }]]]));
    await seen(() => inside.state === 2);
    const before = stream;
    stream!.write(chunk([[5, ["loungeScreenDisconnected", {}]]]));
    await seen(() => stream !== before && inside.state === 1);
    tv.stop();
  });
});
