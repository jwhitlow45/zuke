import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { available, body, finish, serve } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { ankiBeside, ankiServer, changeAnkiServer } = await import("../lib/ankiServer");
const { createConnection, listConnections } = await import("../lib/connections");
const { findAnkiServer, tellAnkiServer } = await import("../lib/sources/ankiServer");
const { anki } = await import("../lib/sources/anki");

const signedOut = { zuke: 1, user: null, signedIn: false, syncing: false, syncedAt: null, problem: null, asking: null };
const signedIn = { ...signedOut, user: "mia@example.com", signedIn: true, syncedAt: 1 };
const PASSWORD = "only passing through";

describe("signing Anki in to AnkiWeb", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const admin = { id: "", is_admin: true }, member = { id: "", is_admin: false };
  const asked: Record<string, unknown>[] = [];
  /** What the add-on says next. */
  let says: object = signedOut;
  let url = "";
  const connection = (over = {}) => ({ id: "new", user_id: admin.id, type: "anki", name: "Anki", config: { url }, secret: "", state: {}, allow_private: true, ...over });

  before(async () => {
    await ready();
    const person = async (username: string, invite?: string) => auth.createAccount({ username, password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC", invite });
    admin.id = await person("Admin");
    member.id = await person("Member", await auth.createInvite(admin.id, null));
    url = await serve(
      async (req, res) => {
        const { action } = JSON.parse(await body(req));
        res.end(JSON.stringify({ result: action === "deckNamesAndIds" ? { Japanese: 2 } : [], error: null }));
      },
      async (req, res) => {
        asked.push(JSON.parse(await body(req)));
        res.end(JSON.stringify(says));
      },
    );
  });
  beforeEach(async () => {
    process.env.ANKI_URL = url;
    asked.length = 0;
    says = signedOut;
    await query("DELETE FROM connections");
  });
  after(() => finish(() => pool().end()));

  it("says in words why nothing syncs", async () => {
    const problem = async (over: object) => { says = { ...signedIn, ...over }; return (await findAnkiServer(connection()))!.problem; };
    const now = Math.floor(Date.now() / 1000), offline = { kind: "offline", text: "" };
    assert.equal(await problem({}), null);
    assert.match((await problem({ signedIn: false }))!, /signed Anki out/);
    assert.match((await problem({ signedIn: false, user: null }))!, /not signed in/);
    assert.match((await problem({ problem: { kind: "outdated", text: "" } }))!, /newer version/);
    assert.equal(await problem({ problem: { kind: "other", text: "\u2068Disk\u2069 is full. " } }), "Anki could not sync: Disk is full.");
    assert.match((await problem({ asking: { cards: 1200, ankiwebIsEmpty: false } }))!, /^The 1,200\u00a0cards in Anki here/);
    assert.match((await problem({ asking: { cards: 1200, ankiwebIsEmpty: true } }))!, /has no cards, and Anki here has 1,200\./);
    // A line that drops for a moment comes back by itself.
    assert.equal(await problem({ problem: offline, syncedAt: now - 60 }), null);
    assert.match((await problem({ problem: offline, syncedAt: now - 7200 }))!, /cannot reach AnkiWeb/);
    assert.match((await problem({ problem: offline, syncedAt: null }))!, /cannot reach AnkiWeb/);
  });

  it("takes an Anki without the add-on for what it is", async () => {
    const answers = (status: number, text: string) => serve((_, res) => void res.end("{}"), (_, res) => void res.writeHead(status).end(text));
    for (const other of [await answers(404, ""), await answers(401, "{}"), await answers(200, "<html>"), await answers(200, '{"status":"ok"}'), "http://127.0.0.1", "http://127.0.0.1:1"]) {
      assert.equal(await findAnkiServer(connection({ config: { url: other } })), null, other);
    }
    // Somebody who may not reach the server's own network cannot ask there either.
    assert.equal(await findAnkiServer(connection({ allow_private: false })), null);
    assert.equal(asked.length, 0);
  });

  it("offers the one beside Zuke to an admin, until somebody has it", async () => {
    assert.deepEqual([(await ankiBeside(admin)).url, (await ankiBeside(admin)).server?.signedIn], [url, false]);
    assert.deepEqual(await ankiBeside(member), { url: null, server: null, hint: "admin" });

    process.env.ANKI_URL = "http://127.0.0.1:1";
    assert.deepEqual(await ankiBeside(admin), { url: null, server: null, hint: "install" });
    assert.equal((await ankiBeside(member)).hint, null);

    process.env.ANKI_URL = url;
    await createConnection(admin, { type: "anki", config: { url: `${url}/` }, user_id: member.id });
    for (const actor of [admin, member]) assert.deepEqual(await ankiBeside(actor), { url: null, server: null, hint: null });

    await query("DELETE FROM connections");
    delete process.env.ANKI_URL;
    assert.deepEqual(await ankiBeside(admin), { url: null, server: null, hint: null });
  });

  it("lets only an admin sign in the one beside Zuke", async () => {
    await assert.rejects(changeAnkiServer(member, "sign-in", { email: "mia@example.com", password: PASSWORD }), /Only an admin/);
    await assert.rejects(ankiServer(member, null), /Only an admin/);
    await assert.rejects(changeAnkiServer(admin, "sign-in", { email: " ", password: PASSWORD }), /Enter the email/);
    assert.equal(asked.length, 0);
    says = signedIn;
    assert.equal((await changeAnkiServer(admin, "sign-in", { email: " mia@example.com ", password: PASSWORD }))!.signedIn, true);
    assert.deepEqual(asked, [{}, { action: "signIn", email: "mia@example.com", password: PASSWORD }]);
  });

  it("passes the password on, and keeps nothing of it", async () => {
    says = signedIn;
    const id = await createConnection(admin, { type: "anki", config: { url }, secret: "the key" });
    asked.length = 0;
    await changeAnkiServer(admin, "sign-in", { id, email: "mia@example.com", password: PASSWORD });
    assert.deepEqual(asked, [{}, { action: "signIn", email: "mia@example.com", password: PASSWORD, key: "the key" }]);
    const [{ all }] = await query<{ all: string }>("SELECT string_agg(c::text, '') AS all FROM connections c") as [{ all: string }];
    assert.ok(!all.includes(PASSWORD));
    assert.equal((await listConnections(admin.id))[0]!.ankiweb?.user, "mia@example.com");

    says = { ...signedOut, error: { kind: "auth", text: "wrong" } };
    await assert.rejects(changeAnkiServer(admin, "sign-in", { id, email: "mia@example.com", password: PASSWORD }), (err: Error) => /did not accept/.test(err.message) && !err.message.includes(PASSWORD));
    await assert.rejects(changeAnkiServer(member, "sign-out", { id }), /does not exist/);
  });

  it("gives neither the key nor the password to something else on that port", async () => {
    says = { status: "ok" };
    const other = connection({ secret: "the key" });
    assert.equal(await findAnkiServer(other), null);
    await assert.rejects(tellAnkiServer(other, "sign-in", { email: "mia@example.com", password: PASSWORD }), /cannot be signed in/);
    assert.deepEqual(asked, [{}, {}]);
  });

  it("notices on its own that AnkiWeb ended the sign-in", async () => {
    const id = await createConnection(admin, { type: "anki", config: { url, decks: { Japanese: "ja" } } });
    const look = async () => {
      const { state } = await anki.poll(connection({ id, config: { url, decks: { Japanese: "ja" } } }), { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 });
      await query("UPDATE connections SET state = state || $2 WHERE id = $1", [id, JSON.stringify(state)]);
      return (await listConnections(admin.id))[0]!.ankiweb;
    };
    says = signedIn;
    assert.deepEqual([(await look())?.signedIn, (await look())?.problem], [true, null]);
    says = { ...signedIn, signedIn: false };
    assert.match((await look())!.problem!, /signed Anki out/);
    // The add-on is gone, and so is what it said.
    says = {};
    assert.equal(await look(), null);
  });
});
