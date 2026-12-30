import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { available, finish, serve } from "./helpers.mts";

const auth = await import("../lib/auth");
const { createConnection, testConnection, updateConnection } = await import("../lib/connections");
const { one, pool, query, ready } = await import("../lib/db");

/** A media server under two addresses. The second one can be made to answer nothing. */
async function server(type: "plex" | "jellyfin", id: string) {
  let on = true;
  const answer = (req: { url?: string }) => {
    const path = req.url!.split("?")[0]!;
    if (type === "jellyfin") return { "/Users": [{ Id: "1", Name: "Sam" }, { Id: "2", Name: "Kim" }], "/Library/VirtualFolders": [{ Name: "Anime" }], "/System/Info/Public": { Id: id } }[path];
    const found = { "/accounts": { Account: [{ id: 0, name: "" }, { id: 1, name: "Sam" }, { id: 2, name: "Kim" }] }, "/library/sections": { Directory: [{ title: "Anime", type: "show" }] }, "/identity": { machineIdentifier: id } }[path];
    return found && { MediaContainer: found };
  };
  const [home, away] = await Promise.all([0, 1].map((at) => serve((req, res) => {
    const found = at && !on ? undefined : answer(req);
    res.statusCode = found ? 200 : 503;
    res.end(JSON.stringify(found ?? {}));
  })));
  return { home: home!, away: away!, off: () => { on = false; } };
}

describe("connections to media servers", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let me: Parameters<typeof createConnection>[0], other = "";
  before(async () => {
    await ready();
    const id = await auth.createAccount({ username: "Me", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    me = (await auth.userForApiToken(await auth.createApiToken(id, "Test")))!;
    other = (await one<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ('Other', 'x') RETURNING id"))!.id;
  });
  after(() => finish(() => pool().end()));

  for (const type of ["plex", "jellyfin"] as const) it(`takes the same person on the same ${type} once`, async () => {
    const mine = await server(type, "one"), second = await server(type, "two");
    const add = (url: string, account: string, more: object = {}) => createConnection(me, { type, secret: "k", config: { url, account }, ...more });
    const taken = async (url: string, id?: string) => (await testConnection(me, { type, id, secret: "k", config: { url } })).accounts!.filter((a) => a.taken).map((a) => a.name);
    // One without an address is in nobody's way.
    await query("INSERT INTO connections (user_id, type, name) VALUES ($1, $2, 'Empty')", [me.id, type]);
    const sam = await add(mine.home, "Sam");
    await assert.rejects(add(`${mine.home}/`, "Sam"), { message: "This server is already connected for Sam." });
    await assert.rejects(add(mine.away, "Sam"), { message: "This server is already connected for Sam." });
    await assert.rejects(add(mine.home, ""), { message: "This server is already connected." });
    assert.deepEqual([await taken(mine.home), await taken(mine.away), await taken(second.home), await taken(mine.home, sam)], [["Sam"], ["Sam"], [], []]);

    // Another person, another server, and another log are all something else.
    const kim = await add(mine.away, "Kim");
    await add(second.home, "Sam");
    await add(mine.home, "Sam", { user_id: other });
    assert.deepEqual([await taken(mine.home), await taken(mine.home, sam)], [["Sam", "Kim"], ["Kim"]]);

    await assert.rejects(updateConnection(me, kim, { config: { account: "Sam" } }), { message: "This server is already connected for Sam." });
    await updateConnection(me, sam, { config: { url: mine.away }, secret: "k" });
    // Connected before this was refused.
    await query("UPDATE connections SET config = config || '{\"account\":\"Sam\"}' WHERE id = $1", [kim]);
    await updateConnection(me, kim, { name: "Upstairs", config: { account: "Sam" } });
    assert.equal((await one<{ name: string }>("SELECT name FROM connections WHERE id = $1", [kim]))!.name, "Upstairs");
  });

  it("connects a server that moved while its old address answers nothing", async () => {
    const moved = await server("plex", "moved");
    await createConnection(me, { type: "plex", secret: "k", config: { url: moved.away, account: "Sam" } });
    moved.off();
    await createConnection(me, { type: "plex", secret: "k", config: { url: moved.home, account: "Sam" } });
  });
});
