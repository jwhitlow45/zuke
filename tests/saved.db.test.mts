import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { available, finish } from "./helpers.mts";

const { one, pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { isSaved, save, savedOf, unsave } = await import("../lib/saved");
const { keptPlaylist, openPlaylist } = await import("../lib/playlists");

describe("what somebody saves", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const path = process.env.PATH;
  let folder = "", me = "", other = "", plex = "";
  const account = (username: string) => auth.createAccount({ username, password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });

  before(async () => {
    await ready();
    me = await account("Keeper");
    // Everybody after the first one needs an invitation.
    other = (await one<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ('other', 'x') RETURNING id"))!.id;
    plex = (await one<{ id: string }>("INSERT INTO connections (user_id, type, name, secret) VALUES ($1, 'plex', 'Plex', '') RETURNING id", [me]))!.id;
    folder = await mkdtemp(join(tmpdir(), "zuke-"));
    process.env.PATH = `${folder}:${path}`;
  });
  after(async () => {
    process.env.PATH = path;
    await rm(folder, { recursive: true, force: true });
    await finish(() => pool().end());
  });

  /** Stands in for yt-dlp, and writes down each time it was asked. */
  const youtube = (says: string) => writeFile(join(folder, "yt-dlp"), `#!/bin/sh\necho asked >> ${folder}/log\n${says}\n`, { mode: 0o755 });
  const holding = (title: string, entries: object[]) => youtube(`echo '${JSON.stringify({ title, channel: "Someone", entries })}'`);
  const refusing = () => youtube(`echo "ERROR: [youtube] Sign in to confirm you are not a bot" >&2; exit 1`);
  const times = async () => (await readFile(`${folder}/log`, "utf8").catch(() => "")).split("\n").length - 1;
  const id = (n: number) => String(n).padStart(11, "v"), list = (letter: string) => `PL${letter.repeat(16)}`;

  it("keeps videos from YouTube and from a server, the newest first", async () => {
    await save(me, { item: `youtube:${id(1)}`, title: "動画", by: "Someone", seconds: 61.4 });
    await save(me, { item: `media:${plex}:42`, title: "S1E1 First", by: "A show", seconds: 1400 });
    assert.deepEqual((await savedOf(me)).videos, [
      { item: `media:${plex}:42`, title: "S1E1 First", by: "A show", seconds: 1400 },
      { item: `youtube:${id(1)}`, title: "動画", by: "Someone", seconds: 61 },
    ]);
    assert.deepEqual(await savedOf(other), { mine: [], lists: [], videos: [] });
    assert.equal(await isSaved(me, `youtube:${id(1)}`), true);
    assert.equal(await isSaved(other, `youtube:${id(1)}`), false);
  });

  it("saves a video once, and lets go of it", async () => {
    await save(me, { item: `youtube:${id(1)}`, title: "A new title" });
    const { videos } = await savedOf(me);
    assert.deepEqual(videos.filter((v) => v.item === `youtube:${id(1)}`), [{ item: `youtube:${id(1)}`, title: "A new title", by: null, seconds: null }]);
    assert.equal(await unsave(other, `youtube:${id(1)}`), false);
    assert.equal(await unsave(me, `youtube:${id(1)}`), true);
    assert.equal(await isSaved(me, `youtube:${id(1)}`), false);
  });

  it("refuses what is no video, and what is on somebody else's server", async () => {
    for (const item of ["", "youtube:short", "https://example.com", `media:${plex}`, "playlist:'; DROP"]) await assert.rejects(save(me, { item, title: "x" }), /cannot be saved/);
    await assert.rejects(save(other, { item: `media:${plex}:42`, title: "x" }), /not on one of your servers/);
  });

  it("forgets what was on a server that is taken away", async () => {
    await save(me, { item: `media:${plex}:42`, title: "S1E1 First" });
    await query("DELETE FROM connections WHERE id = $1", [plex]);
    assert.equal(await isSaved(me, `media:${plex}:42`), false);
  });

  it("opens a playlist without what nobody can watch, and each video once", async () => {
    await holding("List", [{ id: id(1), title: "One", duration: 100, channel: "Someone else" }, { id: id(2), title: "[Private video]" }, { id: id(3), title: "Three" }, { id: id(1), title: "One", duration: 100 }]);
    await query("INSERT INTO entries (user_id, language, category, title, source, occurred_at, seconds, media_ref) SELECT $1, 'ja', 'watching', 'One', 'player', now(), 40, $2 FROM generate_series(1, 2)", [me, { youtube: id(1) }]);
    const before = await times();
    const { watched, kept, since, ...found } = await openPlaylist(me, list("a"));
    assert.deepEqual(found, { id: list("a"), title: "List", by: "Someone", mine: false, parts: [{ item: `youtube:${id(1)}`, title: "One", by: "Someone else", seconds: 100 }, { item: `youtube:${id(3)}`, title: "Three", by: null, seconds: null }] });
    assert.deepEqual([Object.keys(watched), watched[`youtube:${id(1)}`]!.seconds, kept, since], [[`youtube:${id(1)}`], 80, false, null]);
    assert.deepEqual((await openPlaylist(other, list("a"))).watched, {});
    assert.equal(await times() - before, 1, "asked YouTube once for both");
    assert.equal(await keptPlaylist(me, list("a")), null);
  });

  it("still opens a saved playlist when YouTube does not answer", async () => {
    await holding("Kept", [{ id: id(5), title: "Five", duration: 50 }]);
    await save(me, { item: `playlist:${list("b")}` });
    assert.deepEqual((await savedOf(me)).lists, [{ item: `playlist:${list("b")}`, title: "Kept", by: "Someone", count: 1, first: `youtube:${id(5)}` }]);
    assert.equal((await openPlaylist(me, list("b"))).kept, true);
    // As after the server was started again, when it remembers no playlist.
    await query("INSERT INTO saved (user_id, item, title, videos, looked_at) SELECT user_id, $2, title, videos, '2026-01-02' FROM saved WHERE user_id = $1 AND item = $3", [me, `playlist:${list("c")}`, `playlist:${list("b")}`]);
    await refusing();
    const old = await openPlaylist(me, list("c"));
    assert.deepEqual([old.title, old.parts.length, old.kept, new Date(old.since!).getUTCFullYear()], ["Kept", 1, true, 2026]);
    await assert.rejects(openPlaylist(me, list("d")), /takes this server for a bot/);
    await holding("Grown", [{ id: id(5), title: "Five" }, { id: id(6), title: "Six" }]);
    assert.equal((await openPlaylist(me, list("c"))).since, null);
    assert.equal((await savedOf(me)).lists.find((p) => p.item === `playlist:${list("c")}`)!.count, 2);
  });
});
