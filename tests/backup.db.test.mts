import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { chmod, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { available, backups, finish } from "./helpers.mts";

const { pool, query, ready, transaction } = await import("../lib/db");
const { addBackup, backUp, backupState, backUpWhenDue, KEPT, LEFT_OUT, listBackups, nextBackup, openBackup, outdated, restoreBackup, sameSecret, WORKER } = await import("../lib/backup");
type Backup = Awaited<ReturnType<typeof listBackups>>[number];
const auth = await import("../lib/auth");
const { encrypt } = await import("../lib/crypto");
// Next's server sets this up as it starts.
Object.assign(globalThis, { AsyncLocalStorage });
const { NextRequest } = await import("next/server");
const route = await import("../app/api/[[...route]]/route");
const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");

/** Asks the way a browser does, cookie included, without a server around it. */
async function ask(method: "GET" | "POST", address: string, token: string | null, body?: string) {
  const headers = { host: "zuke.test", origin: "http://zuke.test", ...(token && { cookie: `zuke_session=${token}` }) };
  const req = new NextRequest(`http://zuke.test/api/${address}`, { method, headers, body });
  const store = { type: "request", phase: "render", cookies: req.cookies, headers: req.headers };
  const params = Promise.resolve({ route: address.split("/").map(decodeURIComponent) });
  const res = await workAsyncStorage.run({ route: "/api" } as never, () => workUnitAsyncStorage.run(store as never, () => route[method](req, { params })));
  return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
}

const NASTY = "a\tb\\N\\.\n\\.\r\n\"'; DROP TABLE users; -- \u0001 漬け 🥒";
const day = 86_400_000;

/** Something in every table a backup holds, and everything that is hard to write down. */
async function fill() {
  const ada = await auth.createAccount({ username: "Ada", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "Asia/Tokyo" });
  const [other] = await query<{ id: string }>("INSERT INTO users (username, password_hash, totp_secret, totp_enabled_at) VALUES ('Ben', NULL, $1, now()) RETURNING id", [encrypt("JBSWY3DPEHPK3PXP")]);
  await query("INSERT INTO user_languages (user_id, language) VALUES ($1, 'ko')", [other!.id]);
  await query("INSERT INTO daily_goals VALUES ($1, 'ja', '2026-01-02', 45)", [ada]);
  await query("INSERT INTO goals (user_id, language, name, day, hours, sets_daily) VALUES ($1, 'ja', $2, '2027-07-04', 600, true)", [ada, NASTY]);
  await query("INSERT INTO recovery_codes VALUES ($1, 'hash')", [other!.id]);
  await query("INSERT INTO sso_identities (issuer, subject, user_id, label) VALUES ('https://id.example.com', 's', $1, $2)", [ada, NASTY]);
  await auth.createApiToken(ada, NASTY);
  const [plex] = await query<{ id: string }>("INSERT INTO connections (user_id, created_by, type, name, config, secret, state, allow_private) VALUES ($1, $1, 'plex', $2, $3, $4, $5, true) RETURNING id", [ada, NASTY, JSON.stringify({ url: "http://plex.test", odd: NASTY.replace("\u0001", "") }), encrypt("token"), '{"cursor": 12345678901234567890.123456789, "nothing": null}']);
  await query("INSERT INTO entries (user_id, category, title, source, occurred_at, seconds, notes, series, media_ref, connection_id, external_id) VALUES ($1, 'watching', $2, 'plex', '2026-01-02 03:04:05.678901+00', 1234, '', NULL, 'null', $3, 'x')", [ada, NASTY, plex!.id]);
  await query("INSERT INTO entries (user_id, category, title, source, occurred_at, seconds) SELECT $1, 'reading', 'Book ' || n, 'form', now() - n * interval '1 minute', n FROM generate_series(1, 3000) n", [ada]);
  await query("INSERT INTO uncounted VALUES ($1, 'Spotify', '')", [ada]);
  await query("INSERT INTO deleted_viewings (user_id, external_id, deleted_at) VALUES ($1, 'y', 'infinity')", [ada]);
  await query("INSERT INTO language_rules (user_id, connection_id, scope, value, action) VALUES ($1, $2, 'series', $3, 'skip')", [ada, plex!.id, NASTY]);
  await query("INSERT INTO subtitle_rules (user_id, scope, value, language) VALUES ($1, 'series', $2, 'none')", [ada, NASTY]);
  await query("INSERT INTO live_sessions VALUES ($1, 'k', now(), now(), true, 0.1::float8 + 0.2::float8, $2)", [plex!.id, JSON.stringify({ title: "Film" })]);
  await query("INSERT INTO import_items (user_id, url, occurred_at) SELECT $1, 'https://youtu.be/' || n, now() FROM generate_series(1, 5) n", [ada]);
  await query("INSERT INTO transcripts (media_key, language, automatic, lines, shift) VALUES ('youtube:a:ja', 'ja', false, $1, 0.1)", [JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ start: i / 3, text: NASTY.replace("\u0001", "") + i })))]);
  const [word] = await query<{ id: string }>("INSERT INTO saved_words (user_id, language, word, sentence, heard_at, deck_connection) VALUES ($1, 'ja', '漬物', $2, '{\"youtube\": \"a\", \"start\": 1.10, \"end\": 2}', $3) RETURNING id", [ada, NASTY, plex!.id]);
  await query("INSERT INTO word_audio (word_id, audio) VALUES ($1, $2)", [word!.id, Buffer.concat([Buffer.from(Array.from({ length: 256 }, (_, i) => i)), randomBytes(300_000)])]);
  await query("INSERT INTO word_deliveries (word_id, connection_id, card) VALUES ($1, $2, '1')", [word!.id, plex!.id]);
  await query("INSERT INTO card_removals (connection_id, word) VALUES ($1, '古い')", [plex!.id]);
  await query("INSERT INTO known_words (user_id, entry_id, known) VALUES ($1, 1578850, true)", [ada]);
  await query("INSERT INTO recorded_decks (connection_id, deck, wanted) VALUES ($1, '1', true)", [plex!.id]);
  await query("INSERT INTO audio_decks (connection_id, deck, wanted) VALUES ($1, '1', false)", [plex!.id]);
  await query("INSERT INTO card_recordings (connection_id, card, deck, state, says, seen) VALUES ($1, '7', '1', 'added', $2, 'x')", [plex!.id, [JSON.stringify(["ja", "漬物", "つけもの", "", 1]), NASTY]]);
  const [book] = await query<{ id: string }>("INSERT INTO books (user_id, kind, title, language, pictures, chapter, place, progress, read_at) VALUES ($1, 'text', $2, 'ja', '[[600, 800]]', 1, 7, 0.25, now()) RETURNING id", [ada, NASTY]);
  await query("INSERT INTO book_chapters (media_key, book_id, number, title, lines, letters, read) VALUES ('book:' || $1::uuid || ':0', $1::uuid, 0, $2, $3, 3, '{[0,4),[6,8)}')", [book!.id, NASTY, JSON.stringify([{ text: "漢字\t\\N", rubies: [[0, 2, "かんじ"]] }, { text: "", picture: 0 }])]);
  await query("INSERT INTO saved (user_id, item, title, videos, looked_at) VALUES ($1, 'playlist:PLtest0000001', $2, $3, now())", [ada, NASTY, JSON.stringify([{ id: "a", title: NASTY.replace("\u0001", "") }])]);
  const [list] = await query<{ id: string }>("INSERT INTO playlists (user_id, name) VALUES ($1, $2) RETURNING id", [ada, NASTY]);
  await query("INSERT INTO playlist_items (playlist_id, item, position, connection_id, title) VALUES ($1, 'media:x:1', 1, $2, $3)", [list!.id, plex!.id, NASTY]);
  return { ada, ben: other!.id };
}

const everything = async () => Object.fromEntries(await Promise.all(KEPT.map(async (table) => [table, (await query<{ row: string }>(`SELECT t::text AS row FROM ${table} t ORDER BY 1`)).map((r) => r.row)])));
const newest = async (kind: Backup["kind"]) => (await listBackups()).filter((b) => b.kind === kind).sort((a, b) => b.kept.getTime() - a.kept.getTime())[0]!;
const fileOf = (id: string) => path.join(backups, `zuke-${id}.backup`);
/** One made here, as text, to change and hand back in. */
const text = async (id: string) => gunzipSync(await readFile(fileOf(id))).toString("latin1");
const handIn = async (content: string | Buffer) => {
  await addBackup((async function* () { yield typeof content === "string" ? gzipSync(Buffer.from(content, "latin1")) : content; })());
  return newest("added");
};

describe("backups", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let people: Awaited<ReturnType<typeof fill>>;
  before(async () => { await ready(); people = await fill(); });
  after(() => finish(() => pool().end()));
  beforeEach(async () => { for (const file of await readdir(backups)) await rm(path.join(backups, file)); });

  it("knows what to do with every table", async () => {
    const tables = (await query<{ name: string }>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'")).map((t) => t.name);
    assert.deepEqual(tables.sort(), [...KEPT, ...LEFT_OUT].sort(), "a new table has to be named in lib/backup.ts, either to keep it or to leave it out");
    for (const [table, rows] of Object.entries<unknown[]>(await everything())) assert.ok(rows.length, `${table} is empty here, so this would not notice if it got lost`);
  });

  it("brings everything back, and the present after that", async () => {
    const then = await everything();
    await backUp("manual");
    const backup = await newest("manual");
    assert.equal((await stat(fileOf(backup.id))).mode & 0o777, 0o600);
    assert.deepEqual(await readdir(backups), [path.basename(fileOf(backup.id))]);

    const [mine, bens] = [await auth.startVerifiedSession(people.ada, "phone"), await auth.startVerifiedSession(people.ben, "laptop")];
    await query("INSERT INTO invites (token_hash, created_by, expires_at) VALUES ('t', $1, now() + interval '1 day')", [people.ada]);
    const later = await auth.createAccount({ username: "Later", password: "a long password", invite: await auth.createInvite(people.ada, null) });
    const lasts = await auth.startVerifiedSession(later, "tablet");
    await query("DELETE FROM saved_words");
    await query("DELETE FROM import_items WHERE id > 2");
    await query("UPDATE users SET username = 'Ada2' WHERE id = $1", [people.ada]);
    await query("INSERT INTO dictionary_versions (language, version, loaded_at) VALUES ('ko', '1', now()) ON CONFLICT DO NOTHING");
    const now = await everything();

    await restoreBackup(backup.id);
    assert.deepEqual(await everything(), then);
    assert.ok(await auth.userForSession(mine), "whoever restored has to sign in again");
    assert.ok(await auth.userForSession(bens));
    assert.equal(await auth.userForSession(lasts), null);
    assert.equal((await query("SELECT 1 FROM invites")).length, 0, "an old invitation works again");
    assert.equal((await query("SELECT 1 FROM dictionary_versions WHERE language = 'ko'")).length, 1, "the dictionary has to be loaded again");
    // The next one gets a number of its own.
    await query("INSERT INTO import_items (user_id, url, occurred_at) VALUES ($1, 'https://youtu.be/next', now())", [people.ada]);
    await query("DELETE FROM import_items WHERE url LIKE '%next'");
    // Each index is back, including those that stop the same thing from being there twice.
    await assert.rejects(query("INSERT INTO entries (user_id, category, title, source, occurred_at, seconds, external_id) VALUES ($1, 'watching', 'Twice', 'plex', now(), 1, 'x')", [people.ada]), /entries_external_idx/);

    await restoreBackup((await newest("restore")).id);
    assert.deepEqual(await everything(), now);
    await restoreBackup(backup.id);
  });

  it("takes in a file from another machine, and what only its APP_SECRET could read does no harm", async () => {
    await backUp("manual");
    const { id } = await newest("manual");
    const same = await handIn(await readFile(fileOf(id)));
    assert.equal(await sameSecret(same.id), true);
    const secret = process.env.APP_SECRET;
    process.env.APP_SECRET = "another secret, at least as long as the first";
    try {
      assert.equal(await sameSecret(same.id), false);
      await restoreBackup(same.id);
      const ben = (await query<{ totp_enabled_at: Date | null }>("SELECT totp_enabled_at FROM users WHERE username = 'Ben'"))[0]!;
      assert.equal(ben.totp_enabled_at, null, "Ben could never sign in again");
      assert.equal((await query("SELECT 1 FROM recovery_codes")).length, 0);
      const { deleteConnection, loadConnection, open } = await import("../lib/connections");
      const [plex] = await query<Parameters<typeof open>[0]>("SELECT * FROM connections");
      assert.throws(() => open(plex!), /APP_SECRET/);
      const actor = { id: people.ada, is_admin: true };
      assert.equal((await loadConnection(actor, plex!.id)).secret, "");
      await deleteConnection(actor, plex!.id);
    } finally {
      if (secret === undefined) delete process.env.APP_SECRET;
      else process.env.APP_SECRET = secret;
    }
    await restoreBackup(id);
    assert.equal((await query("SELECT 1 FROM recovery_codes")).length, 1);
  });

  it("restores one from before there were as many tables, columns, and rules", async () => {
    await backUp("manual");
    const lines = (await text((await newest("manual")).id)).split("\n");
    const header = JSON.parse(lines[0]!) as { tables: [string, string[]][] };
    const rows = new Map<string, string[][]>();
    let at = 1;
    for (const [table] of header.tables) {
      const end = lines.indexOf("\\.", at);
      rows.set(table, lines.slice(at, end).map((l) => l.split("\t")));
      at = end + 1;
    }
    const without = (table: string, ...gone: string[]) => {
      const columns = header.tables.find((t) => t[0] === table)!;
      const kept = columns[1].flatMap((c, i) => (gone.includes(c) ? [] : [i]));
      rows.set(table, rows.get(table)!.map((r) => kept.map((i) => r[i]!)));
      columns[1] = kept.map((i) => columns[1][i]!);
    };
    without("users", "theme", "appearance", "ask_subtitles", "today_range");
    without("entries", "asks_subtitles", "site", "dub");
    without("saved_words", "highlighted", "heard_at", "with_audio");
    without("word_deliveries", "with_audio");
    header.tables = header.tables.filter(([table]) => table !== "subtitle_rules" && table !== "word_audio" && table !== "audio_decks");
    // The same word twice, from before a rule against that.
    const words = rows.get("saved_words")!;
    words.push([randomBytes(16).toString("hex"), ...words[0]!.slice(1)]);
    const content = [JSON.stringify(header), ...header.tables.flatMap(([t]) => [...rows.get(t)!.map((r) => r.join("\t")), "\\."]), JSON.stringify({ rows: header.tables.map(([t]) => rows.get(t)!.length) }), ""].join("\n");

    await restoreBackup((await handIn(content)).id);
    assert.deepEqual(await query("SELECT theme, appearance, ask_subtitles, today_range FROM users WHERE username = 'Ada'"), [{ theme: "eggplant", appearance: "auto", ask_subtitles: true, today_range: 7 }]);
    assert.deepEqual(await query("SELECT count(*)::int AS n, bool_or(asks_subtitles) AS asks FROM entries"), [{ n: 3001, asks: false }]);
    assert.equal((await query("SELECT 1 FROM saved_words")).length, 1);
    assert.equal((await query("SELECT 1 FROM subtitle_rules")).length, 0);
    await restoreBackup((await newest("restore")).id);
  });

  it("refuses what is broken, foreign, newer, or hostile, and changes nothing", async () => {
    await backUp("manual");
    const { id } = await newest("manual");
    const whole = await readFile(fileOf(id)), content = await text(id);
    const [header, ...rest] = content.split("\n") as [string, ...string[]];
    const changed = (change: (h: { zuke: number; made: unknown; tables: [string, string[]][] }) => void) => { const h = JSON.parse(header); change(h); return [JSON.stringify(h), ...rest].join("\n"); };
    const flipped = Buffer.from(whole);
    flipped[whole.length >> 1]! ^= 1;
    const damaged = /damaged or incomplete/, foreign = /not a backup from Zuke/, newer = /newer version/;
    const then = await everything();

    const refused: [Buffer | string, RegExp][] = [
      [whole.subarray(0, whole.length >> 1), damaged], [whole.subarray(0, -1), damaged], [flipped, damaged], [Buffer.concat([whole, gzipSync("more")]), damaged],
      [content.replace("Book 7\t", "Book 7\n"), damaged], [content.slice(0, content.lastIndexOf("{")), damaged], [`${content}more`, damaged],
      [Buffer.from("PK\x03\x04 no gzip"), foreign], [Buffer.alloc(0), foreign], ["", foreign], ["null\n", foreign], ["CREATE TABLE users();\n", foreign], ['{"zuke": 1}\n', foreign], ["x".repeat(3_000_000), foreign],
      [changed((h) => { h.made = "+275760-09-13T00:00:00.000Z"; }), foreign], [changed((h) => { h.made = "../../etc/passwd"; }), foreign],
      [changed((h) => { h.zuke = 2; }), newer], [changed((h) => { h.tables[0]![1].push("shoe_size"); }), newer], [changed((h) => { h.tables[0]![0] = "pg_authid"; }), newer],
      [changed((h) => { h.tables[0]![0] = "sessions"; }), newer], [changed((h) => { h.tables[0]![0] = 'users" (id) FROM PROGRAM \'touch /tmp/zuke\' --'; }), newer],
      [changed((h) => { h.tables[0]![1][0] = 'id") FROM STDIN; DROP TABLE users; --'; }), newer],
    ];
    for (const [file, why] of refused) {
      assert.notEqual(file, content, "the row this changes is gone");
      await assert.rejects(handIn(file), why);
    }
    assert.deepEqual(await readdir(backups), [path.basename(fileOf(id))], "something was left behind");

    // These are well formed, so only Postgres can tell. It is told only while everything can still be undone.
    const quiet = console.error;
    console.error = () => {};
    try {
      for (const [file, why] of [
        [content.replace("\t1234\t", "\t-5\t"), /could not be restored, so nothing was changed/],
        [content.replace("\t1234\t", "\t\\.\t"), /nothing was changed/],
        [changed((h) => { h.tables[0]![1][0] = h.tables[0]![1][1]!; }), /nothing was changed/],
        [content.replaceAll("\tAda\t", "\tBen\t"), /nothing was changed/],
        [JSON.stringify({ ...JSON.parse(header), tables: [] }) + '\n{"rows":[]}\n', /no admin in this backup/],
      ] as [string, RegExp][]) {
        assert.notEqual(file, content, "the row this changes is gone");
        await assert.rejects(async () => restoreBackup((await handIn(file)).id), why);
        assert.deepEqual(await everything(), then);
      }
    } finally {
      console.error = quiet;
    }
    assert.equal((await listBackups()).filter((b) => b.kind === "restore").length, 0, "one of the present was kept although nothing changed");
    assert.equal(pool().idleCount, pool().totalCount);
  });

  it("is only for admins, and never opens anything but a backup", async () => {
    await backUp("manual");
    const { id } = await newest("manual");
    const [ada, ben] = [await auth.startVerifiedSession(people.ada, ""), await auth.startVerifiedSession(people.ben, "")];
    const ways: ["GET" | "POST", string][] = [["GET", `backups/${id}`], ["POST", "backups"], ["POST", "backups/file"], ["POST", `backups/${id}/restore`]];
    for (const [method, address] of ways) {
      assert.equal((await ask(method, address, null, method === "POST" ? "{}" : undefined)).status, 401, address);
      const { status, bytes } = await ask(method, address, ben, method === "POST" ? "{}" : undefined);
      assert.deepEqual([status, JSON.parse(bytes.toString())], [400, { error: "Only an admin can do that." }], address);
    }
    assert.equal((await listBackups()).length, 1);

    const got = await ask("GET", `backups/${id}`, ada);
    assert.ok(got.bytes.equals(await readFile(fileOf(id))));
    assert.match(got.headers.get("content-disposition")!, /^attachment; filename="zuke-\d{8}T\d{9}Z-manual\.backup"$/);
    await writeFile(path.join(backups, "zuke-secret.backup"), "no");
    for (const odd of ["secret", "..%2F..%2Fetc%2Fpasswd", `${id}%2F..%2F${id}`, `${id}%00`, `${id}%0A`, "20261399T000000000Z-manual", ""]) assert.equal((await ask("GET", `backups/${odd}`, ada)).status, 404, odd);
    assert.equal(await openBackup("../zuke-secret"), null);

    const restored = await ask("POST", `backups/${id}/restore`, ada, "{}");
    assert.deepEqual(JSON.parse(restored.bytes.toString()), { signedIn: true });
    assert.deepEqual(JSON.parse((await ask("POST", "backups/file", ada, "nonsense")).bytes.toString()), { error: "This is not a backup from Zuke." });
  });

  it("keeps seven days, four weeks before them, and five others", async () => {
    const start = Date.UTC(2026, 0, 1, 4);
    let kept: Backup[] = [];
    const one = (kind: Backup["kind"], made: number): Backup => ({ id: `${kind} ${made}`, kind, made: new Date(made), kept: new Date(made), size: 1 });
    for (let n = 0; n < 100; n++) {
      kept.push(one("daily", start + n * day));
      const gone = new Set(outdated(kept));
      kept = kept.filter((b) => !gone.has(b));
      const ages = kept.map((b) => n - (b.made.getTime() - start) / day).sort((a, b) => a - b);
      assert.deepEqual(ages.slice(0, 7), [0, 1, 2, 3, 4, 5, 6].slice(0, n + 1));
      if (n < 40) continue;
      assert.equal(ages.length, 11);
      // The last of each week, so a week apart, but for the one that is still going.
      ages.slice(8).forEach((age, i) => assert.equal(age - ages[8]!, i * 7));
    }
    // One from elsewhere can be years old, and still counts as the newest here.
    const others = [...Array.from({ length: 6 }, (_, i) => one("manual", start + i * day)), { ...one("added", start - 900 * day), kept: new Date(start + 90 * day) }];
    assert.deepEqual(outdated([...kept, ...others]), others.slice(0, 2));

    for (let i = 0; i < 7; i++) await backUp("manual", new Date(start + i * 1000));
    assert.equal((await listBackups()).length, 5);
  });

  it("comes once a night, right away when one was missed, and after an hour when it failed", async () => {
    await query("UPDATE users SET timezone = 'Asia/Tokyo' WHERE username = 'Ada'");
    const at = (time: string) => new Date(`2026-03-${time}:00+09:00`);
    const made = (time: string): Backup => ({ id: "", kind: "daily", made: at(time), kept: at(time), size: 1 });
    assert.equal(nextBackup([], "Asia/Tokyo", at("10T12:00")), null);
    assert.deepEqual(nextBackup([made("10T12:01")], "Asia/Tokyo", at("10T12:02")), at("11T04:00"));
    assert.deepEqual(nextBackup([made("10T12:01")], "Asia/Tokyo", at("11T03:59")), at("11T04:00"));
    assert.equal(nextBackup([made("10T12:01")], "Asia/Tokyo", at("11T04:00")), null);
    assert.deepEqual(nextBackup([made("11T04:00")], "Asia/Tokyo", at("11T04:01")), at("12T04:00"));
    assert.equal(nextBackup([{ ...made("11T04:00"), kind: "manual" }], "Asia/Tokyo", at("11T04:01")), null);
    assert.equal(nextBackup([made("20T04:00")], "Asia/Tokyo", at("11T04:01")), null, "it waits for a clock that was set back");

    for (const time of ["10T12:00", "10T12:01", "11T03:59", "11T04:00", "11T04:01"]) await backUpWhenDue(at(time));
    assert.deepEqual((await listBackups()).map((b) => b.made), [at("11T04:00"), at("10T12:00")]);

    const quiet = console.error;
    console.error = () => {};
    await chmod(backups, 0o500);
    try {
      await assert.rejects(backUpWhenDue(at("12T04:00")), /cannot write to the backup folder/);
      await backUpWhenDue(at("12T04:59"));
      assert.match((await backupState(at("12T04:59"))).trouble!, /cannot write to the backup folder\. It has to belong to user \d+\./);
      await assert.rejects(restoreBackup((await newest("daily")).id), /cannot write/);
    } finally {
      await chmod(backups, 0o700);
      console.error = quiet;
    }
    await backUpWhenDue(at("12T05:00"));
    const { all, next, trouble } = await backupState(at("12T05:01"));
    assert.deepEqual([all.length, next, trouble], [3, at("13T04:00"), null]);
  });

  it("clears up what a crash left behind, and leaves alone what is still being written", async () => {
    const [old, current] = [path.join(backups, "a.part"), path.join(backups, "b.part")];
    await writeFile(old, "");
    await writeFile(current, "");
    await utimes(old, new Date(), new Date(Date.now() - 2 * 3600_000));
    await backUp("manual");
    assert.deepEqual((await readdir(backups)).filter((f) => f.endsWith(".part")), ["b.part"]);
  });

  it("stops the worker and lets nothing it was doing be written afterwards", async () => {
    await backUp("manual");
    const { id } = await newest("manual");
    const { Client } = await import("pg").then((m) => m.default);
    const worker = new Client({ connectionString: process.env.DATABASE_URL, application_name: WORKER });
    const ended = new Promise((r) => worker.on("error", r));
    await worker.connect();
    const person = await pool().connect();
    try {
      await person.query("BEGIN");
      // In the last of the tables, so the restore waits for it with all others already taken.
      await person.query("UPDATE card_removals SET word = '新しい'");
      const restoring = restoreBackup(id);
      while (!(await query("SELECT 1 FROM pg_locks WHERE relation = 'card_removals'::regclass AND NOT granted")).length) await new Promise((r) => setTimeout(r, 20));
      const stale = worker.query("UPDATE connections SET state = '{\"cursor\": 1}'").catch((err: Error) => err);
      await person.query("COMMIT");
      await restoring;
      assert.match(String(await stale), /terminat/);
      await ended;
    } finally {
      person.release();
    }
    assert.equal((await query("SELECT 1 FROM connections WHERE state->>'cursor' = '1'")).length, 0);
    // What somebody finished before it began is in the backup of the present.
    const removals = async () => (await query<{ word: string }>("SELECT word FROM card_removals")).map((r) => r.word);
    assert.deepEqual(await removals(), ["古い"]);
    await restoreBackup((await newest("restore")).id);
    assert.deepEqual(await removals(), ["新しい"]);
  });

  it("does one thing at a time", async () => {
    await transaction(async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(7285003)");
      await assert.rejects(backUp("manual"), /Another backup/);
    });
    await backUp("manual");
  });
});
