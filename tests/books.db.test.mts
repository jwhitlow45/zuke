import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { access, mkdir, readdir, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { available, books, finish } from "./helpers.mts";
import { BUBBLES, EPUB, mokuro, png, zip } from "./fixtures/books";

const { pool, query, one, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { backUp, listBackups, restoreBackup } = await import("../lib/backup");
const { clearUploads } = await import("../lib/bookFiles");
const { listBooks, openBook, openChapter } = await import("../lib/books");
// Next's server sets this up as it starts.
Object.assign(globalThis, { AsyncLocalStorage });
const { NextRequest } = await import("next/server");
const route = await import("../app/api/[[...route]]/route");
const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");

/** Asks the way a browser does, cookie included, without a server around it. */
async function ask(method: "GET" | "POST" | "PATCH" | "DELETE", address: string, token: string | null, body?: string | Buffer) {
  const headers = { host: "zuke.test", origin: "http://zuke.test", ...(token && { cookie: `zuke_session=${token}` }) };
  const req = new NextRequest(`http://zuke.test/api/${address}`, { method, headers, body: typeof body === "object" ? new Uint8Array(body) : body });
  const store = { type: "request", phase: "render", cookies: req.cookies, headers: req.headers };
  const params = Promise.resolve({ route: address.split("?")[0]!.split("/").map(decodeURIComponent) });
  const res = await workAsyncStorage.run({ route: "/api" } as never, () => workUnitAsyncStorage.run(store as never, () => route[method](req, { params })));
  const bytes = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, bytes, json: res.headers.get("content-type")?.includes("json") ? JSON.parse(bytes.toString()) : null };
}

const gone = (file: string) => access(file).then(() => false, () => true);

describe("books", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let ada: string, ben: string, adaId: string, benId: string;
  const add = async (name: string, file: Buffer | string, token = ada) => ask("POST", `books?name=${encodeURIComponent(name)}`, token, file);
  const added = async (name: string, file: Buffer | string) => { const { status, json } = await add(name, file); assert.equal(status, 200, JSON.stringify(json)); return json.id as string; };
  const refused = async (name: string, file: Buffer | string) => {
    const [folders, { json }] = [await readdir(books), await add(name, file)];
    assert.ok(json.error, JSON.stringify(json));
    assert.deepEqual(await readdir(books), folders, "leaves nothing behind");
    return json.error as string;
  };
  const report = (id: string, given: Record<string, unknown>) => ask("POST", `books/${id}/reading`, ada, JSON.stringify({ chapter: 0, started: Date.now() - 600_000, ...given }));
  const entries = (title: string | null = null) => query<{ title: string; category: string; seconds: number; units: number | null; unit_name: string | null; media_ref: object; language: string }>("SELECT title, category, seconds, units, unit_name, media_ref, language FROM entries WHERE user_id = $1 AND source = 'reader' AND COALESCE(title = $2, true) ORDER BY seconds DESC", [adaId, title]);

  before(async () => {
    await ready();
    adaId = await auth.createAccount({ username: "Ada", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    benId = (await one<{ id: string }>("INSERT INTO users (username) VALUES ('Ben') RETURNING id"))!.id;
    await query("INSERT INTO user_languages (user_id, language) VALUES ($1, 'ja')", [benId]);
    [ada, ben] = [await auth.startVerifiedSession(adaId, ""), await auth.startVerifiedSession(benId, "")];
  });
  after(() => finish(() => pool().end()));

  it("takes an EPUB apart into chapters, and keeps its pictures under names of its own", async () => {
    const id = await added("x.epub", zip(EPUB));
    const book = (await openBook(adaId, id))!;
    assert.deepEqual([book.kind, book.title, book.author, book.language, book.cover], ["text", "銀河鉄道の夜", "宮沢賢治", "ja", 0]);
    assert.deepEqual(book.pictures, [[600, 800]]);
    assert.equal(book.letters, book.chapters.reduce((sum, c) => sum + c.letters, 0));
    assert.deepEqual(await readdir(path.join(books, id)), ["0"]);
    const { lines } = (await openChapter(adaId, id, 0))!;
    assert.ok(!JSON.stringify(lines).includes("alert"));
    const shown = await ask("GET", `books/${id}/pictures/0`, ada);
    assert.deepEqual([shown.status, shown.headers.get("content-type"), shown.headers.get("x-content-type-options"), shown.bytes.equals(png(600, 800))], [200, "image/png", "nosniff", true]);
    for (const odd of ["1", "-1", "..", "0x0", "..%2F0", "upload", ""]) assert.equal((await ask("GET", `books/${id}/pictures/${odd}`, ada)).status, 404, odd);
    await rm(path.join(books, id, "0"));
    assert.equal((await ask("GET", `books/${id}/pictures/0`, ada)).status, 404, "missing after a restore");
    assert.equal((await ask("GET", `books/${id}/chapters/0`, ada)).status, 200);
  });

  it("puts the pages of a manga in order, with their text from inside or from a file of its own", async () => {
    const pages = { "__MACOSX/p1.jpg": "junk", "p10.jpg": png(30, 40), "p2.jpg": png(20, 40), "p1.jpg": png(10, 40), "notes.svg": "<svg/>" };
    const whole = (await openBook(adaId, await added("Ginga.cbz", zip({ ...pages, "ginga.mokuro": BUBBLES }))))!;
    assert.deepEqual([whole.kind, whole.title, whole.series, whole.pictures.map((p) => p[0]), whole.cover], ["manga", "Ginga 01", "Ginga", [10, 20, 30], 0]);
    assert.ok(whole.letters > 0);

    const id = await added("Ginga 02.cbz", zip(pages));
    const plain = (await openBook(adaId, id))!;
    assert.deepEqual([plain.title, plain.series, plain.letters], ["Ginga 02", "Ginga", 0]);
    assert.equal((await ask("POST", `books/${id}/text`, ada, "{}")).status, 400);
    assert.equal((await ask("POST", `books/${id}/text`, ada, mokuro([{ picture: "other.jpg", bubbles: [[[0, 0, 1, 1], "うん"]] }]))).json.error, "The text in that Mokuro file belongs to other pictures.");
    assert.equal((await ask("POST", `books/${id}/text`, ada, BUBBLES)).status, 200);
    assert.deepEqual([(await openBook(adaId, id))!.letters, (await openChapter(adaId, id, 0))!.lines.map((l) => l.page)], [whole.letters, [1, 1]]);
  });

  it("refuses what is not a book, and whatever is wrong with it leaves nothing on the disk", async () => {
    assert.match(await refused("x.mokuro", BUBBLES), /only the text of a manga/);
    assert.match(await refused("x.pdf", "%PDF-1.7 and so on"), /cannot open a PDF/);
    assert.match(await refused("x.cbz", Buffer.from("Rar!\x1a\x07 and so on")), /RAR/);
    assert.match(await refused("x.zip", zip({ "a.svg": "<svg/>", "b.html": "<p>" })), /Zuke opens EPUB books/);
    assert.match(await refused("x.cbz", zip({ "a.jpg": "<svg onload=alert(1)>" })), /no pictures/);
    assert.match(await refused("x.epub", zip({ ...EPUB, "META-INF/encryption.xml": '<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><CipherData><CipherReference URI="OEBPS/text/one.xhtml"/></CipherData></EncryptedData></encryption>' })), /DRM|protect/i);
    assert.match(await refused("x.epub", zip(EPUB).subarray(0, 900)), /zip/i);
    assert.equal(await refused("x.txt", ""), "That file is empty.");
    assert.equal(await gone(path.join(books, "..", "passwd")), true);
  });

  it("opens a book only for whoever added it", async () => {
    const id = await added("x.epub", zip(EPUB));
    const asks: [Parameters<typeof ask>[0], string, string?][] = [
      ["GET", `books/${id}/chapters/0`], ["GET", `books/${id}/pictures/0`], ["GET", `books/${id}/place`],
      ["POST", `books/${id}/reading`, JSON.stringify({ chapter: 0, place: 1, started: Date.now(), session: "abcdefgh" })],
      ["POST", `books/${id}/text`, BUBBLES], ["PATCH", `books/${id}`, '{"language":"ko"}'], ["DELETE", `books/${id}`],
    ];
    for (const [method, address, body] of asks) {
      assert.equal((await ask(method, address, null, body)).status, 401, `${method} ${address}`);
      assert.ok([400, 404].includes((await ask(method, address, ben, body)).status), `${method} ${address}`);
    }
    assert.equal((await ask("POST", "books?name=a.txt", null, "うん")).status, 401);
    assert.deepEqual([await openBook(benId, id), await listBooks(benId)], [null, []]);
    const book = (await openBook(adaId, id))!;
    assert.deepEqual([book.language, book.place, book.at], ["ja", 0, 0], "nothing of that did anything");
    for (const odd of ["x", "..", `${id}'`, randomUUID()]) assert.equal((await ask("GET", `books/${encodeURIComponent(odd)}/chapters/0`, ada)).status, 404, odd);
    for (const odd of ["9", "-1", "0.5", "x"]) assert.equal((await ask("GET", `books/${id}/chapters/${odd}`, ada)).status, 404, odd);
  });

  it("has the browser let go of its pictures when somebody signs out", async () => {
    const id = await added("x.epub", zip(EPUB)), session = await auth.startVerifiedSession(adaId, "");
    assert.match((await ask("GET", `books/${id}/pictures/0`, session)).headers.get("cache-control")!, /^private, max-age=/);
    const out = await ask("POST", "logout", session, "{}");
    assert.deepEqual([out.status, out.headers.get("clear-site-data")], [200, '"cache"']);
    assert.equal((await ask("GET", `books/${id}/pictures/0`, session)).status, 401);
  });

  it("reads a name by the furigana printed earlier in the same book", async () => {
    const id = await added("night.txt", "炭治郎《たんじろう》は来た。\n\n炭治郎は寝た。");
    const read = async (body: object, token = ada) => (await ask("POST", "furigana", token, JSON.stringify({ lines: ["炭治郎"], ...body }))).json.rubies[0];
    assert.deepEqual(await read({ book: id, chapter: 0 }), [[0, 3, "たんじろう"]]);
    for (const other of [{}, { book: id, chapter: -1 }, { book: id, chapter: "x" }, { book: "x", chapter: 0 }]) assert.deepEqual(await read(other), [], JSON.stringify(other));
    assert.deepEqual(await read({ book: id, chapter: 0 }, ben), [], "of somebody else");
  });

  it("logs time once it is worth it, and counts no line twice", async () => {
    const id = await added("night.txt", "ではみなさんは\n\nそういうふうに\n\n川だと言われたり");
    const read = (await openChapter(adaId, id, 0))!.lines.map((l) => l.text.length);
    assert.equal(read.length, 3);
    const session = randomUUID();
    const short = await report(id, { session, seconds: 20, place: 0, to: 1, read: [[0, 1]] });
    assert.deepEqual([short.json.tracked, (await entries()).length], [true, 0]);

    await report(id, { session, seconds: 40, place: 0, to: 2, read: [[0, 2]] });
    // As when the answer to the last one got lost.
    await report(id, { session, seconds: 40, place: 0, to: 2, read: [[0, 2]] });
    let [entry] = await entries("night");
    assert.deepEqual([entry!.title, entry!.category, entry!.language, entry!.seconds, entry!.units, entry!.unit_name, entry!.media_ref], ["night", "reading", "ja", 40, read[0]! + read[1]!, "characters", { book: id }]);
    await report(id, { session, seconds: 60, place: 1, to: 3, read: [[1, 3]] });
    [entry] = await entries("night");
    assert.deepEqual([entry!.seconds, entry!.units], [60, read[0]! + read[1]! + read[2]!]);

    // Read once more: the time counts, the characters do not.
    await report(id, { session: randomUUID(), seconds: 50, place: 0, to: 3, read: [[0, 3]] });
    assert.deepEqual((await entries("night")).map((e) => [e.seconds, e.units]), [[60, read[0]! + read[1]! + read[2]!], [50, null]]);
    assert.deepEqual((await openChapter(adaId, id, 0))!.read, [[0, 3]]);
  });

  it("counts the pages of a manga that has no text", async () => {
    const id = await added("Plain 1.cbz", zip({ "1.png": png(10, 20), "2.png": png(10, 20), "3.png": png(10, 20) }));
    await report(id, { session: randomUUID(), seconds: 45, place: 1, to: 2, read: [[0, 2]] });
    const entry = (await entries("Plain 1"))[0]!;
    assert.deepEqual([entry.title, entry.units, entry.unit_name], ["Plain 1", 2, "pages"]);
    assert.ok(Math.abs((await listBooks(adaId))[0]!.progress - 2 / 3) < 0.001);
  });

  it("keeps the place, also of a book in a language nobody studies here, and not while something is only looked up", async () => {
    const id = await added("x.epub", zip(EPUB)), had = (await entries()).length;
    const kept = await report(id, { session: randomUUID(), seconds: 5, chapter: 1, place: 1, to: 2 });
    assert.deepEqual((await ask("GET", `books/${id}/place`, ada)).json, { chapter: 1, place: 1, at: kept.json.at });
    await report(id, { session: randomUUID(), seconds: 5, chapter: 0 });
    assert.equal((await ask("GET", `books/${id}/place`, ada)).json.chapter, 1);

    assert.equal((await ask("PATCH", `books/${id}`, ada, '{"language":"ko"}')).status, 200);
    const uncounted = await report(id, { session: randomUUID(), seconds: 90, chapter: 1, place: 2, to: 3, read: [[0, 3]] });
    assert.deepEqual([uncounted.json.tracked, uncounted.json.reason], [false, "This book is in Korean, so it is not counted."]);
    assert.deepEqual([(await ask("GET", `books/${id}/place`, ada)).json.place, (await entries()).length], [2, had]);
    for (const odd of [{ session: "x" }, { chapter: 9 }, { started: 0 }]) assert.equal((await report(id, { session: randomUUID(), seconds: 40, ...odd })).status, 400, JSON.stringify(odd));
    await report(id, { session: randomUUID(), seconds: 5, chapter: 1, place: -5, to: "x", read: [[5, 1], "x", [0, 1e12]] });
    assert.equal((await ask("GET", `books/${id}/place`, ada)).json.place, 2);
  });

  it("deletes a book with its pictures, and what was read stays in History", async () => {
    const id = await added("x.epub", zip(EPUB));
    await report(id, { session: randomUUID(), seconds: 45, place: 0, to: 2, read: [[0, 2]] });
    const had = (await entries()).length;
    assert.equal((await ask("DELETE", `books/${id}`, ada)).status, 200);
    assert.deepEqual([await gone(path.join(books, id)), await openBook(adaId, id), (await query("SELECT 1 FROM book_chapters WHERE book_id = $1", [id])).length], [true, null, 0]);
    const kept = await entries();
    assert.deepEqual([kept.length, kept.some((e) => JSON.stringify(e.media_ref).includes(id))], [had, false]);
    assert.equal((await ask("DELETE", `books/${id}`, ada)).status, 404);
  });

  it("takes the pictures of somebody along who is deleted", async () => {
    const { json: { id } } = await add("x.epub", zip(EPUB), ben);
    assert.equal(await gone(path.join(books, id, "0")), false);
    assert.equal((await ask("DELETE", `users/${benId}`, ada)).status, 200);
    assert.equal(await gone(path.join(books, id)), true);
  });

  it("clears out uploads that never finished, and nothing else", async () => {
    const [old, fresh, unknown] = [`${randomUUID()}.part`, `${randomUUID()}.part`, randomUUID()];
    for (const name of [old, fresh, unknown]) { await mkdir(path.join(books, name)); await writeFile(path.join(books, name, "upload"), "x"); }
    const before = new Date(Date.now() - 2 * 86_400_000);
    for (const name of [old, unknown]) await utimes(path.join(books, name), before, before);
    await clearUploads();
    assert.deepEqual(await Promise.all([old, fresh, unknown].map((name) => gone(path.join(books, name)))), [true, false, false]);
  });

  it("comes back from a backup with its text and its place, and finds its pictures again", async () => {
    const id = await added("x.epub", zip(EPUB));
    await report(id, { session: randomUUID(), seconds: 45, chapter: 1, place: 1, to: 2, read: [[0, 2]] });
    const [book, chapter] = [await openBook(adaId, id), await openChapter(adaId, id, 1)];
    await backUp("manual");
    await query("DELETE FROM books WHERE id = $1", [id]);
    await restoreBackup((await listBackups())[0]!.id);
    assert.deepEqual([await openBook(adaId, id), await openChapter(adaId, id, 1)], [book, chapter]);
    assert.equal((await ask("GET", `books/${id}/pictures/0`, ada)).status, 200);
  });
});
