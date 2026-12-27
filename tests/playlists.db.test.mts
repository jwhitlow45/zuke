import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { User } from "../lib/auth";
import { available, finish, serve } from "./helpers.mts";

const { one, pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { encrypt } = await import("../lib/crypto");
const { viewing } = await import("../lib/media");
const { isKept, savedOf, save } = await import("../lib/saved");
const { addTo, createPlaylist, deletePlaylist, findToAdd, keptPlaylist, lookInside, openPlaylist, orderPlaylist, renamePlaylist, takeFrom, whereIs } = await import("../lib/playlists");

describe("playlists made in Zuke", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const path = process.env.PATH;
  let folder = "", me = "", other = "", plex = "", jellyfin = "";
  /** What Plex holds, which the tests change. */
  const holds = { down: false, show: [1, 2], list: [2, 9] };
  const episode = (n: number) => ({ ratingKey: String(n), type: "episode", title: `Part ${n}`, grandparentTitle: "A show", grandparentRatingKey: "50", parentIndex: 1, index: n, duration: 1_200_400 });
  const youtube = (says: string) => writeFile(join(folder, "yt-dlp"), `#!/bin/sh\n${says}\n`, { mode: 0o755 });
  const id = (n: number) => String(n).padStart(11, "v"), video = (n: number) => `youtube:${id(n)}`, episodeOf = (n: number) => `media:${plex}:${n}`;
  const holding = (title: string, numbers: number[]) => youtube(`echo '${JSON.stringify({ title, channel: "Someone", entries: numbers.map((n) => ({ id: id(n), title: `Video ${n}`, duration: 100 })) })}'`);
  const items = async (list: string) => (await openPlaylist(me, list)).parts.map((p) => p.item);

  before(async () => {
    await ready();
    me = await auth.createAccount({ username: "Keeper", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    other = (await one<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ('other', 'x') RETURNING id"))!.id;
    const plexUrl = await serve((req, res) => {
      if (holds.down) return void res.writeHead(500).end();
      const say = (Metadata: object[]) => res.setHeader("Content-Type", "application/json").end(JSON.stringify({ MediaContainer: { Metadata } }));
      if (req.url === "/playlists?playlistType=video") return say([{ ratingKey: "70", title: "Rainy days", leafCount: 2 }]);
      if (req.url === "/playlists/70/items") return say([...holds.list.map(episode), { ratingKey: "3", type: "track", title: "A song" }]);
      if (req.url === "/library/metadata/60/children") return say([1, 2, 3].map(episode));
      const asked = /^\/library\/metadata\/([123])$/.exec(req.url ?? "")?.[1];
      if (asked) return say([{ ...episode(Number(asked)), parentRatingKey: "60" }]);
      if (req.url === "/library/metadata/50/allLeaves") return say(holds.show.map(episode));
      if (req.url?.startsWith("/hubs/search")) return res.setHeader("Content-Type", "application/json").end(JSON.stringify({ MediaContainer: { Hub: [{ type: "show", Metadata: [{ ratingKey: "50", type: "show", title: "A show" }] }, { type: "episode", Metadata: [episode(1)] }] } }));
      res.writeHead(404).end();
    });
    const jellyfinUrl = await serve((req, res) => {
      const say = (value: unknown) => res.setHeader("Content-Type", "application/json").end(JSON.stringify(value));
      if (req.url === "/Users") return say([{ Id: "u1", Name: "Ken" }]);
      if (req.url?.startsWith("/Users/u1/Items?") && req.url.includes("IncludeItemTypes=Playlist")) return say({ Items: [{ Id: "p1", Name: "Films", Type: "Playlist", ChildCount: 1, MediaType: "Video" }, { Id: "p2", Name: "Songs", Type: "Playlist", ChildCount: 9, MediaType: "Audio" }] });
      if (req.url === "/Playlists/p1/Items?UserId=u1") return say({ Items: [{ Id: "m1", Name: "A film", Type: "Movie", RunTimeTicks: 6e10 }, { Id: "a1", Name: "A song", Type: "Audio" }] });
      const asked = /^\/Users\/u1\/Items\/(e[123])$/.exec(req.url ?? "")?.[1];
      const around = (id: string) => ({ Id: id, Name: `Part ${id[1]}`, Type: "Episode", SeriesId: "s1", SeriesName: "A show", ParentIndexNumber: 1, IndexNumber: Number(id[1]) });
      if (asked) return say(around(asked));
      const beside = /^\/Shows\/s1\/Episodes\?.*AdjacentTo=e([123])$/.exec(req.url ?? "")?.[1];
      if (beside) return say({ Items: ["e1", "e2", "e3"].filter((id) => Math.abs(Number(id[1]) - Number(beside)) < 2).map(around) });
      if (req.url?.startsWith("/Users/u1/Items?")) return say({ Items: [] });
      res.writeHead(404).end();
    });
    const connect = async (type: string, config: object) => (await one<{ id: string }>("INSERT INTO connections (user_id, type, name, config, secret, allow_private) VALUES ($1, $2, $3, $4, $5, true) RETURNING id", [me, type, type === "plex" ? "Plex" : "Jellyfin", JSON.stringify(config), encrypt("t")]))!.id;
    plex = await connect("plex", { url: plexUrl });
    jellyfin = await connect("jellyfin", { url: jellyfinUrl, account: "Ken" });
    folder = await mkdtemp(join(tmpdir(), "zuke-"));
    process.env.PATH = `${folder}:${path}`;
  });
  after(async () => {
    process.env.PATH = path;
    await rm(folder, { recursive: true, force: true });
    await finish(() => pool().end());
  });

  it("holds videos from anywhere, in the order somebody wants", async () => {
    const { id: list } = await createPlaylist(me, { name: "  Evening   videos ", item: video(1), title: "One", by: "Someone", seconds: 100 });
    await addTo(me, list, { item: episodeOf(1), title: "S01E01 Part 1", by: "A show", seconds: 1200 });
    await addTo(me, list, { item: video(1), title: "One again" });
    const found = await openPlaylist(me, list);
    assert.deepEqual([found.title, found.mine, found.kept, found.parts], ["Evening videos", true, true, [
      { item: video(1), title: "One", by: "Someone", seconds: 100 }, { item: episodeOf(1), title: "S01E01 Part 1", by: "A show", seconds: 1200 },
    ]]);
    await addTo(me, list, { item: video(2), title: "Two" });
    await orderPlaylist(me, list, [video(2), episodeOf(1)]);
    assert.deepEqual(await items(list), [video(2), episodeOf(1), video(1)], "one that the page did not know of stays at the end");
    await renamePlaylist(me, list, "Night");
    assert.deepEqual((await savedOf(me)).mine, [{ id: list, name: "Night", count: 3, first: video(2) }]);
    assert.equal(await takeFrom(me, list, episodeOf(1)), true);
    assert.deepEqual(await items(list), [video(2), video(1)]);
    assert.equal(await deletePlaylist(me, list), true);
    await assert.rejects(openPlaylist(me, list), /not there anymore/);
  });

  it("takes in playlists and shows from elsewhere as a whole, follows them, and lets go of them again", async () => {
    await holding("Kitchen", [3, 4]);
    const { id: list } = await createPlaylist(me, { name: "Mixed", item: `playlist:PL${"k".repeat(16)}` });
    await addTo(me, list, { item: `show:${plex}:50`, title: "A show" });
    await addTo(me, list, { item: `playlist:${plex}:70`, title: "Rainy days", by: "Plex" });
    await addTo(me, list, { item: `playlist:${jellyfin}:p1`, title: "Films" });
    const shape = async () => (await openPlaylist(me, list)).parts.map((p) => [p.title, p.by, p.videos!.map((v) => v.title), p.since]);
    const before = [["Kitchen", "Someone", ["Video 3", "Video 4"], null], ["A show", "Plex", ["S01E01 Part 1", "S01E02 Part 2"], null], ["Rainy days", "Plex", ["S01E02 Part 2", "S01E09 Part 9"], null], ["Films", "Jellyfin", ["A film"], null]];
    assert.deepEqual(await shape(), before);
    assert.equal((await savedOf(me)).mine.find((m) => m.id === list)!.count, 6, "one that is in there twice counts once");

    await query("UPDATE playlist_items SET looked_at = '2026-01-02', videos = videos - 0 WHERE playlist_id = $1", [list]);
    const old = await keptPlaylist(me, list);
    assert.deepEqual(old!.parts.map((p) => p.videos!.length), [1, 1, 1, 0], "shown at once as it was");
    assert.deepEqual(await shape(), before, "and then as it is");

    await query("UPDATE playlist_items SET looked_at = '2026-01-02' WHERE playlist_id = $1", [list]);
    await takeFrom(me, list, `playlist:PL${"k".repeat(16)}`);
    assert.deepEqual((await shape()).map(([title]) => title), ["A show", "Rainy days", "Films"]);
  });

  it("knows what was watched of it, whatever it was watched on", async () => {
    const { id: list } = await createPlaylist(me, { name: "Watched", item: video(1), title: "One" });
    await addTo(me, list, { item: `show:${plex}:50` });
    const watch = (seconds: number, ref: object, connection: string | null) => query("INSERT INTO entries (user_id, language, category, title, source, occurred_at, seconds, media_ref, connection_id) VALUES ($1, 'ja', 'watching', 'x', 'plex', now(), $2, $3, $4)", [me, seconds, ref, connection]);
    await watch(60, { youtube: id(1) }, null);
    await watch(1000, { plex: "2" }, plex);
    await watch(200, { plex: "2" }, plex);
    await watch(500, { jellyfin: "2" }, jellyfin);
    assert.deepEqual(Object.entries((await openPlaylist(me, list)).watched).map(([item, w]) => [item, w.seconds]).sort(), [[episodeOf(2), 1200], [video(1), 60]].sort());
  });

  it("says where something is kept", async () => {
    const lists = (await savedOf(me)).mine;
    const { saved, playlists } = await whereIs(me, video(1));
    assert.deepEqual([saved, playlists.filter((p) => p.has).map((p) => p.name)], [false, ["Watched"]]);
    assert.equal(playlists.length, lists.length);
    assert.equal(await isKept(me, video(1)), true);
    assert.equal(await isKept(other, video(1)), false);
    await save(me, { item: `show:${plex}:50`, title: "A show", by: "Series" });
    assert.deepEqual((await savedOf(me)).lists, [{ item: `show:${plex}:50`, title: "A show", by: "Series", count: null, first: `show:${plex}:50` }]);
  });

  it("finds what could go in it", async () => {
    const names = ({ groups }: Awaited<ReturnType<typeof findToAdd>>) => groups.map((g) => [g.title, g.found.map((f) => f.title)]);
    await query("INSERT INTO entries (user_id, language, category, title, source, occurred_at, seconds, media_ref) VALUES ($1, 'ja', 'watching', 'Cooking miso', 'player', now(), 60, $2)", [me, { youtube: id(8) }]);
    assert.deepEqual(names(await findToAdd({ id: me }, "")), [["Saved", ["A show"]], ["Playlists", ["Rainy days", "Films"]], ["Watched recently", ["Cooking miso", "x"]]]);
    assert.deepEqual(names(await findToAdd({ id: me }, "miso")), [["Plex", ["A show", "S01E01 Part 1"]], ["YouTube", ["Cooking miso"]]]);
    assert.deepEqual(names(await findToAdd({ id: me }, "rainy")).slice(1), [["Playlists", ["Rainy days"]]]);
    await holding("From a link", [5]);
    const { groups } = await findToAdd({ id: me }, `https://www.youtube.com/playlist?list=PL${"m".repeat(16)}`);
    assert.deepEqual(groups[0]!.found, [{ item: `playlist:PL${"m".repeat(16)}`, title: "From a link", by: "Someone", seconds: null, count: 1, first: video(5) }]);
    await assert.rejects(findToAdd({ id: me }, "https://example.com/"), /YouTube video or/);
    assert.deepEqual((await lookInside(me, `show:${plex}:50`)).videos.map((v) => v.item), [episodeOf(1), episodeOf(2)]);
  });

  it("knows the episodes around one", async () => {
    const user = (await one<User>("SELECT * FROM users WHERE id = $1", [me]))!;
    const around = async (connection: string, item: string) => { const { previous, next } = await viewing(user, connection, item); return [previous?.id ?? null, next?.id ?? null]; };
    for (const [server, name] of [[plex, (n: number) => String(n)], [jellyfin, (n: number) => `e${n}`]] as const) {
      assert.deepEqual(await around(server, name(1)), [null, name(2)]);
      assert.deepEqual(await around(server, name(2)), [name(1), name(3)]);
      assert.deepEqual(await around(server, name(3)), [name(2), null]);
    }
  });

  it("keeps out everybody else", async () => {
    const list = (await savedOf(me)).mine[0]!.id;
    await assert.rejects(openPlaylist(other, list), /not there anymore/);
    await assert.rejects(addTo(other, list, { item: video(1) }), /not there anymore/);
    await assert.rejects(renamePlaylist(other, list, "Mine"), /not there anymore/);
    await assert.rejects(orderPlaylist(other, list, []), /not there anymore/);
    assert.equal(await takeFrom(other, list, video(1)), false);
    assert.equal(await deletePlaylist(other, list), false);
    await assert.rejects(createPlaylist(other, { name: "Theirs", item: `show:${plex}:50` }), /not connected/);
    const { id: theirs } = await createPlaylist(other, { name: "Theirs" });
    await assert.rejects(addTo(other, theirs, { item: episodeOf(1) }), /not on one of your servers/);
    await assert.rejects(lookInside(other, `show:${plex}:50`), /not connected/);
    assert.deepEqual((await savedOf(other)).mine.map((m) => m.count), [0]);
  });

  it("refuses what is no video or playlist, and a playlist without a name", async () => {
    await assert.rejects(createPlaylist(me, { name: " " }), /a name/);
    for (const item of ["youtube:short", "show:x:1", "playlist:WL", `list:${plex}:1`]) await assert.rejects(createPlaylist(me, { name: "x", item }), /cannot be saved/);
    assert.equal((await savedOf(me)).mine.some((m) => m.name === "x"), false);
  });

  it("still opens while a server does not answer, and forgets what was on one that is taken away", async () => {
    const { id: list } = await createPlaylist(me, { name: "Down", item: `playlist:${plex}:70`, title: "Rainy days" });
    await addTo(me, list, { item: video(1), title: "One" });
    holds.down = true;
    // As after a restart, when nothing is remembered.
    await query("UPDATE playlist_items SET item = $2 WHERE playlist_id = $1 AND item = $3", [list, `playlist:${plex}:71`, `playlist:${plex}:70`]);
    const { parts } = await openPlaylist(me, list);
    assert.equal(parts[0]!.videos!.length, 2);
    assert.ok(Date.now() - parts[0]!.since! < 60_000);
    await query("DELETE FROM connections WHERE id = $1", [plex]);
    assert.deepEqual(await items(list), [video(1)]);
  });
});
