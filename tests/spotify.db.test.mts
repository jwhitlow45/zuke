import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { after, afterEach, before, describe, it, mock } from "node:test";
import { available, finish, standInFor } from "./helpers.mts";

const { pool, query, ready, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { insertEntry } = await import("../lib/entries");
const { alreadyHeard, observe } = await import("../lib/live");
const { spotify } = await import("../lib/sources/spotify");
type Connection = import("../lib/sources/types").Connection;
type Answer = { status?: number; json?: unknown };

describe("listening on Spotify", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const context = { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 };
  const start = Date.parse("2026-12-20T10:00:00Z");
  const MINUTE = 60_000;
  let userId = "";
  let restore = () => {};
  /** What Spotify answers, by path. */
  let spotifySays: (path: string, form: URLSearchParams, req: IncomingMessage) => Answer = () => ({ status: 204 });

  before(async () => {
    await ready();
    userId = await auth.createAccount({ username: "Listener", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    restore = await standInFor((host, path, req, text) => spotifySays(host + path, new URLSearchParams(text), req));
  });
  afterEach(() => mock.timers.reset());
  after(async () => { restore(); await finish(() => pool().end()); });

  const connect = async (config: object = {}): Promise<Connection> => {
    const [row] = await query<{ id: string }>("INSERT INTO connections (user_id, type, name) VALUES ($1, 'spotify', 'Spotify') RETURNING id", [userId]);
    return { id: row!.id, user_id: userId, type: "spotify", name: "Spotify", config: { clientId: "id", ...config }, secret: JSON.stringify({ clientSecret: "shh", refreshToken: "r1" }), state: {}, allow_private: false, created_at: new Date(start - MINUTE) };
  };
  const track = (id: string, minutes = 4) => ({ type: "track", id, name: `歌の${id}`, duration_ms: minutes * MINUTE, artists: [{ id: "a", name: "Artist" }], album: { name: "Album" }, external_urls: { spotify: `https://open.spotify.com/track/${id}` } });
  const granted = { json: { access_token: "a", expires_in: 3600 } };

  /** Looks every 40 seconds, storing each answer the way the worker does. */
  const listen = async (c: Connection, minutes: number, now: (minute: number) => unknown, list: (minute: number) => { track: unknown; played_at: string }[]) => {
    mock.timers.enable({ apis: ["Date"], now: start });
    let minute = 0;
    spotifySays = (path) => {
      if (path.includes("/api/token")) return granted;
      if (path.includes("recently-played")) return { json: { items: list(minute) } };
      const playing = now(minute);
      return playing ? { json: playing } : { status: 204 };
    };
    for (; minute < minutes; minute += 2 / 3) {
      mock.timers.setTime(start + Math.round(minute * MINUTE));
      const { playing = [], played = [], state } = await spotify.poll(c, context);
      await observe(c, playing, new Date());
      await transaction(async (db) => { for (const play of played) if (!(await alreadyHeard(db, c, play))) await insertEntry(db, userId, play.entry); });
      // The database has a clock of its own, which is not the one of this story.
      await query("UPDATE entries SET created_at = $2 WHERE connection_id = $1 AND created_at > $2::timestamptz + interval '1 day'", [c.id, new Date()]);
      c.state = { ...c.state, ...state };
    }
    return query<{ title: string; seconds: number }>("SELECT title, seconds FROM entries WHERE connection_id = $1 ORDER BY occurred_at", [c.id]);
  };
  const ended = (id: string, minute: number) => ({ track: track(id), played_at: new Date(start + minute * MINUTE).toISOString() });

  it("counts a song on repeat once, although the list names every play of it while it is still on", async () => {
    const heard = await listen(await connect({ songs: "count" }), 28,
      (minute) => (minute < 16 ? { is_playing: true, item: track("x") } : null),
      (minute) => [4, 8, 12, 16].filter((m) => m <= minute).map((m) => ended("x", m)));
    assert.equal(heard.length, 1);
    assert.ok(Math.abs(heard[0]!.seconds - 16 * 60) <= 40, `${heard[0]!.seconds}`);
  });

  it("counts the last song once, although Spotify goes on showing it as paused", async () => {
    const heard = await listen(await connect({ songs: "count" }), 26,
      (minute) => (minute < 4 ? { is_playing: true, item: track("y") } : minute < 14 ? { is_playing: false, item: track("y") } : null),
      (minute) => (minute >= 4 ? [ended("y", 4)] : []));
    assert.equal(heard.length, 1);
  });

  it("counts a song once that was finished long after it was paused", async () => {
    const heard = await listen(await connect({ songs: "count" }), 56,
      (minute) => (minute < 2 || (minute >= 40 && minute < 42) ? { is_playing: true, item: track("p") } : minute < 40 ? { is_playing: false, item: track("p") } : null),
      (minute) => (minute >= 42 ? [ended("p", 42)] : []));
    assert.equal(heard.length, 1);
    assert.ok(Math.abs(heard[0]!.seconds - 4 * 60) <= 40, `${heard[0]!.seconds}`);
  });

  it("does not lose the time around every change of song", async () => {
    const songs = Array.from({ length: 10 }, (_, i) => `s${i}`);
    const heard = await listen(await connect({ songs: "count" }), 45,
      (minute) => (minute < 35 ? { is_playing: true, item: track(songs[Math.floor(minute / 3.5)]!) } : null),
      () => []);
    assert.equal(heard.length, 10);
    const total = heard.reduce((sum, e) => sum + e.seconds, 0);
    assert.ok(total <= 35 * 60 && total >= 35 * 60 - 40, `${total}`);
  });

  it("does not count time twice when somebody skips ahead and back again", async () => {
    const order = ["m", "m", "m", "m", "n", "m", "n", "n", "n", "n", "n"];
    const heard = await listen(await connect({ songs: "count" }), 12,
      (minute) => { const id = order[Math.round(minute * 1.5)]; return id ? { is_playing: true, item: track(id) } : null; },
      () => []);
    const total = heard.reduce((sum, e) => sum + e.seconds, 0);
    assert.ok(total <= order.length * 40, `${total} of ${order.length * 40}`);
  });

  it("still finds songs that only the list knows about", async () => {
    const heard = await listen(await connect({ songs: "count" }), 32,
      (minute) => (minute >= 16 && minute < 20 ? { is_playing: true, item: track("d") } : null),
      (minute) => (minute >= 16 ? ["a", "b", "c", "d"].map((id, i) => ended(id, 4 * (i + 2))).filter((p) => Date.parse(p.played_at) <= start + minute * MINUTE) : []));
    assert.deepEqual(heard.map((e) => e.title), ["歌のa", "歌のb", "歌のc", "歌のd"]);
  });

  it("keeps a new refresh token for later when the look that got it fails", async () => {
    const used: string[] = [];
    let broken = true;
    spotifySays = (path, form) => {
      if (!path.includes("/api/token")) return { status: broken ? 502 : 204 };
      used.push(form.get("refresh_token")!);
      return { json: { access_token: "a", expires_in: 60, refresh_token: `r${used.length + 1}` } };
    };
    const c = await connect();
    await assert.rejects(spotify.poll(c, context), /502/);
    broken = false;
    // The database still has the first one, which is good for nothing by now.
    const { secret } = await spotify.poll(c, context);
    assert.deepEqual([used, JSON.parse(secret!).refreshToken], [["r1", "r2"], "r3"]);
  });

  it("goes on looking at what plays while the list cannot be read", async () => {
    spotifySays = (path, _form, req) => {
      if (path.includes("/api/token")) return granted;
      if (path.includes("recently-played")) req.socket.destroy();
      return { json: { is_playing: true, item: track("z") } };
    };
    const { playing, state } = await spotify.poll(await connect({ songs: "count" }), context);
    assert.equal(playing!.length, 1);
    assert.ok(Date.now() - Number(state!.heardAt) < 10_000, "asked again only after a while");
  });
});
