import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deflateRawSync } from "node:zlib";
import { asRanges, inPieces, linkedPlace, sentenceAround, spreadsOf, writeRanges, rangesIn, type BookLine, type Pictures } from "../lib/bookText";
import { Effort } from "../lib/effort";
import { inside, readEpub, type Files } from "../lib/epub";
import { readMarkup } from "../lib/markup";
import { bubbleLines, readMokuro } from "../lib/mokuro";
import { pictureFacts } from "../lib/pictures";
import { readPlain, readRuby } from "../lib/plainBook";
import { readZip } from "../lib/zip";
import { BUBBLES, EPUB, mokuro, png, zip } from "./fixtures/books";

/** The files of a book that is only in memory, with the pictures it asked for. */
function files(all: Record<string, string | Buffer>): Files & { kept: string[] } {
  const kept: string[] = [];
  return {
    names: Object.keys(all), kept, bytes: (name) => Buffer.from(all[name]!),
    picture: async (name) => {
      if (!all[name] || !pictureFacts(Buffer.from(all[name]))) return null;
      if (!kept.includes(name)) kept.push(name);
      return kept.indexOf(name);
    },
  };
}
const shown = (lines: BookLine[]) => lines.map((l) => [l.text, ...(l.rubies ?? []).map(([at, length, kana]) => `${l.text.slice(at, at + length)}=${kana}`), ...(l.heading ? ["heading"] : []), ...(l.gap ? ["gap"] : []), ...(l.picture !== undefined ? [`picture ${l.picture}`] : [])]);

describe("an EPUB", () => {
  it("becomes chapters of lines, with its readings and none of its markup", async () => {
    const book = await readEpub(files(EPUB), "file");
    assert.deepEqual([book.title, book.author, book.language, book.cover], ["銀河鉄道の夜", "宮沢賢治", "ja", 0]);
    assert.deepEqual(book.chapters.map((c) => [c.title, shown(c.lines)]), [
      ["一、午后の授業", [
        ["一、午后の授業", "午后=ごご", "heading"], ["先生は、黒板に吊した。", "黒=こく", "板=ばん"], ["カムパネルラが手をあげました。<b>", "gap"], ["", "picture 0"], ["ジョバンニは勢よく立ちあがりました。"],
      ]],
      ["三、家", [["三、家", "heading"], ["「お母さん。いま帰ったよ。」"]]],
    ]);
  });
  it("is split by its pages when it has no table of contents", async () => {
    const { "OEBPS/nav.xhtml": _, ...rest } = EPUB;
    const book = await readEpub(files(rest), "file");
    assert.deepEqual(book.chapters.map((c) => c.title), ["一、午后の授業", "三、家"]);
  });
  it("is refused when it is locked, and not for shuffled fonts", async () => {
    const encrypted = (way: string) => ({ ...EPUB, "META-INF/encryption.xml": `<encryption><enc:EncryptedData><enc:EncryptionMethod Algorithm="${way}"/></enc:EncryptedData></encryption>` });
    await assert.rejects(readEpub(files(encrypted("http://www.w3.org/2001/04/xmlenc#aes128-cbc")), "file"), /locked with DRM/);
    await assert.rejects(readEpub(files({ ...EPUB, "META-INF/license.lcpl": "{}" }), "file"), /locked with DRM/);
    assert.equal((await readEpub(files(encrypted("http://www.idpf.org/2008/embedding")), "file")).chapters.length, 2);
  });
  it("of nothing but pictures is a manga", async () => {
    const pages = Array.from({ length: 9 }, (_, i) => i);
    const comic = {
      "a.opf": `<package><metadata><title>Comic</title></metadata><manifest>${pages.map((n) => `<item id="p${n}" href="${n}.xhtml"/>`).join("")}</manifest><spine>${pages.map((n) => `<itemref idref="p${n}"/>`).join("")}</spine></package>`,
      ...Object.fromEntries(pages.flatMap((n) => [[`${n}.xhtml`, `<body><svg><image xlink:href="${n}.png"/></svg></body>`], [`${n}.png`, png(700, 1000)]])),
    };
    assert.deepEqual((await readEpub(files(comic), "file")).pages, pages);
  });
  it("has no address that leads out of it", () => {
    assert.equal(inside("OEBPS/text", "../../../../etc/passwd"), "etc/passwd");
    assert.equal(inside("a", "./b/%2e%2e/c%20d.png#x"), "a/c d.png");
  });
});

it("reads markup that nobody closed", async () => {
  assert.deepEqual((await readMarkup('<p title="a > b">One<p>Two &amp; &eacute;<b>three</p><!-- <p>no</p> --><p>5 < 6 & more<br/>end', new Effort())).lines.map((l) => l.text), ["One", "Two & éthree", "5 < 6 & more", "end"]);
  // Long nonsense takes no longer than it is long.
  const began = performance.now();
  for (const piece of ["<", "<p", '<a "', "<ruby>", "&", "<!--", "</"]) await readMarkup(piece.repeat(200_000), new Effort());
  assert.ok(performance.now() - began < 5000);
});

describe("a book made to use up the server", () => {
  const page = (markup: string) => ({ "a.opf": '<package><manifest><item id="p" href="p.html"/></manifest><spine><itemref idref="p"/></spine></package>', "p.html": markup });
  for (const [what, read] of [
    ["millions of tags", () => readEpub(files(page("<a>".repeat(4_000_000))), "x")],
    ["millions of lines", () => readEpub(files(page("<p>a".repeat(1_500_000))), "x")],
    ["millions of attributes", () => readEpub(files(page(`<a ${"b=c ".repeat(4900)}>`.repeat(800))), "x")],
    ["endless text", () => readEpub(files(page("あ".repeat(9_000_000) + "<b>" + "あ".repeat(9_000_000))), "x")],
    ["millions of rows", () => readPlain(Buffer.from("a\n".repeat(2_000_000)), "x")],
  ] as const) it(`with ${what} is refused`, () => assert.rejects(read(), /too large/));

  it("leaves everybody else their turn", async () => {
    let turns = 0;
    const others = setInterval(() => turns++, 1);
    await readEpub(files(page("<p>あい</p>".repeat(300_000))), "x");
    clearInterval(others);
    assert.ok(turns >= 5, `${turns} turns`);
  });
});

describe("plain text", () => {
  it("has its readings over the right letters", () => {
    const read = (raw: string) => { const { text, rubies } = readRuby(raw); return [text, ...rubies.map(([at, length, kana]) => `${text.slice(at, at + length)}=${kana}`)]; };
    assert.deepEqual(read("　あの｜銀河《ぎんが》の星《ほし》"), ["あの銀河の星", "銀河=ぎんが", "星=ほし"]);
    assert.deepEqual(read("あの人は大分《だいぶ》放蕩《ほうとう》をした"), ["あの人は大分放蕩をした", "大分=だいぶ", "放蕩=ほうとう"]);
    assert.deepEqual(read("［＃３字下げ］｜Ｋ夫人《ケイふじん》と※［＃「てへん＋主」、U+39C4、12-3］［＃「夫人」に傍点］"), ["Ｋ夫人と㧄", "Ｋ夫人=ケイふじん"]);
    assert.deepEqual(read("《大事》"), ["《大事》"]);
  });
  const AOZORA = ["銀河鉄道の夜", "宮沢賢治", "", "-".repeat(55), "【テキスト中に現れる記号について】", "《》：ルビ", "-".repeat(55), "", "［＃３字下げ］一、午后《ごご》の授業［＃「一、午后の授業」は中見出し］", "", "「ではみなさんは」", "", "　先生は言いました。", "［＃改ページ］", "［＃３字下げ］二、活版所［＃「二、活版所」は中見出し］", "", "　ジョバンニ", "", "", "底本：「新編　銀河鉄道の夜」新潮文庫", "入力：だれか"].join("\r\n");
  it("from Aozora Bunko has a title, an author, and chapters, and nothing about the edition", async () => {
    const book = await readPlain(Buffer.from(AOZORA), "gingatetsudono_yoru");
    assert.deepEqual([book.title, book.author, book.language], ["銀河鉄道の夜", "宮沢賢治", "ja"]);
    assert.deepEqual(book.chapters.map((c) => [c.title, c.lines.map((l) => l.text)]), [["一、午后の授業", ["一、午后の授業", "「ではみなさんは」", "先生は言いました。"]], ["二、活版所", ["二、活版所", "ジョバンニ"]]]);
  });
  it("can be in Shift_JIS", async () => {
    // 「銀河」を見た。
    const bytes = Buffer.from("8175 8BE2 89CD 8176 82F0 8CA9 82BD 8142".replaceAll(" ", ""), "hex");
    assert.equal((await readPlain(bytes, "x")).chapters[0]!.lines[0]!.text, "「銀河」を見た。");
  });
  it("without chapters comes in parts, and wrapped lines come together", async () => {
    const long = Array.from({ length: 900 }, (_, i) => `これは${i}番目の文で、すこし長めに書いてあります。`).join("\n");
    const { chapters } = await readPlain(Buffer.from(long), "x");
    assert.deepEqual(chapters.map((c) => c.title), ["Part\u00a01", "Part\u00a02"]);
    assert.deepEqual((await readPlain(Buffer.from("It was a\ndark night.\n\nThe end\nof it."), "x")).chapters[0]!.lines.map((l) => l.text), ["It was a dark night.", "The end of it."]);
    await assert.rejects(readPlain(Buffer.from(" \n ... \n"), "x"), /no text/);
  });
});

describe("lines", () => {
  it("are cut where a sentence ends, and their readings move along", () => {
    const text = "猫がいた。".repeat(200), rubies = [...text.matchAll(/猫/g)].map((m): [number, number, string] => [m.index, 1, "ねこ"]);
    const pieces = inPieces({ text, rubies, gap: true });
    assert.equal(pieces.map((p) => p.text).join(""), text);
    assert.ok(pieces.every((p, i) => p.text.length <= 420 && p.text.endsWith("。") && Boolean(p.on) === i > 0 && Boolean(p.gap) === (i === 0) && p.rubies!.every(([at, length]) => p.text.slice(at, at + length) === "猫")));
    assert.equal(pieces.flatMap((p) => p.rubies!).length, 200);
    // One word with one reading, as long as the whole of it.
    assert.equal(inPieces({ text: "あ".repeat(1000), rubies: [[0, 1000, "a"]] }).map((p) => p.text).join("").length, 1000);
  });
  it("give the sentence around a word", () => {
    const text = "雨が降った。猫は家にいた。犬もいた。";
    assert.deepEqual(sentenceAround(text, 6, 7, "ja"), { start: 6, text: "猫は家にいた。" });
  });
  it("are written as ranges and read again", () => {
    assert.deepEqual(asRanges([5, 1, 2, 3, 3]), [[1, 4], [5, 6]]);
    assert.deepEqual(rangesIn(writeRanges([[1, 4], [5, 6]])), [[1, 4], [5, 6]]);
    assert.deepEqual(rangesIn("{}"), []);
  });
});

describe("a manga", () => {
  it("has its bubbles on the right pages", () => {
    assert.deepEqual(bubbleLines(readMokuro(BUBBLES), ["vol/p1.png", "vol/p2.png"]), [
      { text: "今日は涼しいね。", box: [0.5, 0.1, 0.7, 0.3], upright: true, page: 1 },
      // A box that goes past the edge ends there.
      { text: "うん．．．".replace("．．．", "…"), box: [0.1, 0.6, 1, 0.8], upright: true, page: 1 },
    ]);
    const twice = readMokuro(mokuro([{ picture: "ch2/001.jpg", bubbles: [[[0, 0, 9, 9], "二"]] }, { picture: "ch1/001.jpg", bubbles: [[[0, 0, 9, 9], "一"]] }]));
    assert.deepEqual(bubbleLines(twice, ["v/ch1/001.jpg", "v/ch2/001.jpg"]).map((l) => [l.text, l.page]), [["一", 0], ["二", 1]]);
    assert.deepEqual(bubbleLines(readMokuro(BUBBLES), ["other.jpg"]), []);
  });
  it("refuses a file that is not from Mokuro, and skips bubbles without a place", () => {
    for (const bad of ["", "{", "null", "[]", '{"pages": 3}']) assert.throws(() => readMokuro(bad), /damaged/);
    assert.deepEqual(readMokuro('{"pages": [null, {"img_width": 10, "img_height": 10, "blocks": [null, {"box": ["a"], "lines": ["x"]}, {"box": [5, 5, 1, 1], "lines": ["x"]}, {"box": [1, 1, 5, 5], "lines": [3]}]}]}').pages.map((p) => p.bubbles), [[], []]);
  });
  it("shows two pages at once, except for the cover and wide pictures", () => {
    const [tall, wide] = [[700, 1000], [1400, 1000]] as [[number, number], [number, number]];
    assert.deepEqual(spreadsOf([tall, tall, tall, wide, tall, tall, tall], true), [[0], [1, 2], [3], [4, 5], [6]]);
    assert.deepEqual(spreadsOf([tall, tall], false), [[0], [1]]);
  });
});

describe("pictures", () => {
  it("are known by their first bytes, and by nothing else", () => {
    assert.deepEqual(pictureFacts(png(600, 800)), { type: "image/png", width: 600, height: 800 });
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 17, 8, 0x05, 0xdc, 0x03, 0xe8]), Buffer.alloc(30)]);
    assert.deepEqual(pictureFacts(jpeg), { type: "image/jpeg", width: 1000, height: 1500 });
    const webp = Buffer.alloc(40); webp.write("RIFF"); webp.write("WEBPVP8X", 8); webp.writeUIntLE(999, 24, 3); webp.writeUIntLE(1499, 27, 3);
    assert.deepEqual(pictureFacts(webp), { type: "image/webp", width: 1000, height: 1500 });
    for (const other of [EPUB["OEBPS/img/map.svg"], "<html><script>alert(1)</script></html>     ", "", "\u0089PNG"]) assert.equal(pictureFacts(Buffer.from(other)), null);
  });
  it("too large for a phone, or cut short, are none", () => {
    for (const [width, height] of [[30_000, 10], [15_000, 15_000], [0, 5]]) assert.equal(pictureFacts(png(width!, height!)), null);
    assert.equal(pictureFacts(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff]), Buffer.alloc(40)])), null);
  });
});

describe("zip files", () => {
  const all = (bytes: Buffer, limit?: number) => [...readZip(bytes)].map((f) => [f.name, f.data(limit).toString()]);
  it("stop at the limit, whatever they say about their size", () => {
    const packed = deflateRawSync(Buffer.alloc(5_000_000));
    const bomb = zip({ "a.txt": packed });
    // Packed, and with a size that is not true.
    for (const [mark, at] of [[0x04034b50, 0], [0x02014b50, bomb.indexOf(Buffer.from([0x50, 0x4b, 1, 2]))]] as const) {
      const method = mark === 0x04034b50 ? 8 : 10;
      bomb.writeUInt16LE(8, at + method);
      bomb.writeUInt32LE(10, at + method + 14);
    }
    const [file] = [...readZip(bomb)];
    assert.equal(file!.size, 10);
    assert.throws(() => file!.data(1_000_000), { code: "ERR_BUFFER_TOO_LARGE" });
    assert.equal(file!.data(6_000_000).length, 5_000_000);
    assert.throws(() => all(zip({ a: "0123456789" }), 5), /Too large/);
  });
  it("that are cut short, locked, or say something impossible are refused", () => {
    const good = zip({ "a.txt": "hello", "b.txt": "there" });
    assert.deepEqual(all(good), [["a.txt", "hello"], ["b.txt", "there"]]);
    assert.throws(() => all(good.subarray(0, good.length - 30)), /not a zip file|damaged/);
    assert.throws(() => all(Buffer.from("PK\u0003\u0004")), /not a zip file/);
    const index = good.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    const change = (at: number, value: number) => { const copy = Buffer.from(good); copy.writeUInt32LE(value, at); return copy; };
    assert.throws(() => all(change(index + 42, 0x7fffffff)), /damaged/);
    assert.throws(() => all(change(good.length - 6, 0x7fffffff)), /damaged/);
    assert.throws(() => all(change(good.length - 10, 0x7fffffff)), /damaged/);
    const locked = Buffer.from(good); locked.writeUInt16LE(1, index + 8);
    assert.throws(() => all(locked), /password/);
  });
});

describe("where a link from a saved word leads", () => {
  const pictures: Pictures = [[700, 1000], [700, 1000], [700, 1000]], lines: BookLine[] = [{ text: "一", page: 1, box: [0, 0, 1, 1] }, { text: "二", page: 2, box: [0, 0, 1, 1] }];

  it("is a line in a book", () => {
    const book = { kind: "text", pictures: [] };
    assert.deepEqual(linkedPlace(book, lines, { p: "1" }), { place: 1 });
    for (const [p, place] of [["9", 1], ["-3", 0], ["x", 0], [undefined, 0]] as const) assert.deepEqual(linkedPlace(book, lines, { p }), { place });
    assert.deepEqual(linkedPlace(book, [], { p: "4" }), { place: 0 });
  });

  it("is a bubble of a manga, or a page whose text was read", () => {
    const manga = { kind: "manga", pictures };
    assert.deepEqual(linkedPlace(manga, lines, { p: "1" }), { place: 2, bubble: 1 });
    for (const [page, place] of [["1", 1], ["0", 0], ["99", 2], ["-1", 0], ["x", 0]] as const) assert.deepEqual(linkedPlace(manga, lines, { page }), { place });
    // Without any text there is no bubble to open.
    assert.deepEqual(linkedPlace(manga, [], { page: "2" }), { place: 2 });
    assert.deepEqual(linkedPlace(manga, [], { p: "3" }), { place: 0 });
  });
});
