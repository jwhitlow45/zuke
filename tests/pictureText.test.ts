import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { linkedPlace, sentenceAround, type BookLine, type Pictures } from "../lib/bookText";
import { bubblesOf, characterAt, cornersOf, linesOf, rowsUnder, withBreaks, type PictureRow } from "../lib/pictureText";

const WIDE = 1280, HIGH = 720;

/** A row whose characters are all equally wide. `turned` is in degrees, clockwise, around its first corner. All else is in pixels of a picture of 1280 x 720. */
function row(text: string, x: number, y: number, { block = 0, size = 40, turned = 0, upright = false } = {}): PictureRow {
  const characters = [...text], angle = (turned * Math.PI) / 180, long = characters.length * size;
  const turn = (dx: number, dy: number): [number, number] => [(dx * Math.cos(angle) - dy * Math.sin(angle)) / WIDE, (dx * Math.sin(angle) + dy * Math.cos(angle)) / HIGH];
  return {
    text, block, from: [x / WIDE, y / HIGH], along: upright ? turn(0, long) : turn(long, 0), across: upright ? turn(size, 0) : turn(0, size),
    ends: characters.flatMap((c, i) => Array.from(c.split(""), () => (i + 1) / characters.length)), ...(upright && { upright: true as const }),
  };
}
const textOf = (rows: PictureRow[]) => linesOf(rows).lines.map((l) => l.text);
const tapped = (rows: PictureRow[], x: number, y: number, size: [number, number] = [WIDE, HIGH], reach = 24) => {
  const at = characterAt(rows, [x, y], size, reach);
  return at && String.fromCodePoint(rows[at.row]!.text.codePointAt(at.at)!);
};

describe("lines from the rows in a picture", () => {
  it("puts the rows of a block together and says where each begins", () => {
    const { lines, spots } = linesOf([row("商店街の古い", 0, 0), row("写真を見つけた", 0, 50), row("駅前", 600, 0, { block: 1 })]);
    assert.deepEqual(lines, [{ text: "商店街の古い写真を見つけた", breaks: [6] }, { text: "駅前", breaks: [] }]);
    assert.deepEqual(spots, [{ line: 0, at: 0 }, { line: 0, at: 6 }, { line: 1, at: 0 }]);
  });

  it("keeps two signs with the same words apart", () => {
    assert.deepEqual(textOf([row("営業中", 0, 0), row("営業中", 600, 0, { block: 1 })]), ["営業中", "営業中"]);
  });

  it("leaves a space only between two Latin words", () => {
    const { lines, spots } = linesOf([row("OPEN", 0, 0), row("DAILY", 0, 50), row("から", 0, 100), row("9時", 0, 150)]);
    assert.deepEqual(lines, [{ text: "OPEN DAILYから9時", breaks: [5, 10, 12] }]);
    assert.deepEqual(spots.map((s) => s.at), [0, 5, 10, 12]);
  });

  it("cuts a long block after the last sentence that fits", () => {
    const rows = Array.from({ length: 50 }, (_, i) => row(i % 7 === 6 ? "それからみんなで歌を歌いました。」" : "となりの町まで自転車で出かけて昼を食べて", 0, i * 50));
    const { lines, spots } = linesOf(rows);
    assert.ok(lines.length > 2);
    for (const { text } of lines.slice(0, -1)) { assert.ok(text.length <= 400 && text.length > 200); assert.match(text, /。」$/); }
    assert.equal(lines.map((l) => l.text).join(""), rows.map((r) => r.text).join(""));
    rows.forEach((r, i) => assert.equal(lines[spots[i]!.line]!.text.slice(spots[i]!.at, spots[i]!.at + r.text.length), r.text));
    for (const { text, breaks } of lines) assert.ok(breaks.every((at) => at > 0 && at < text.length));
  });

  it("cuts one without a full stop between two words, and anywhere when it has to", () => {
    // Each row ends inside 自転車, except every sixth, which is never the last one that fits.
    const rows = Array.from({ length: 48 }, (_, i) => row(`${i % 6 ? "車で" : ""}となりの町まで出かけて昼を食べて${i % 6 === 5 ? "" : "自転"}`, 0, i * 50));
    const cut = textOf(rows);
    assert.ok(cut.length > 1);
    for (const text of cut.slice(0, -1)) { assert.ok(text.length <= 400); assert.match(text, /食べて$/); }
    const broken = textOf(Array.from({ length: 60 }, () => row("車となりの町まで自転", 0, 0)));
    assert.ok(broken.length === 2 && broken[0]!.length === 400);
    // Without the browser's split, the last row that fits.
    const { Segmenter } = Intl;
    try {
      Object.assign(Intl, { Segmenter: undefined });
      assert.equal(linesOf(rows).lines[0]!.text.length > 380, true);
    } finally {
      Object.assign(Intl, { Segmenter });
    }
  });

  it("keeps a row whole that is longer than a line", () => {
    assert.deepEqual(textOf([row("あ".repeat(401), 0, 0), row("い", 0, 50)]).map((t) => t.length), [401, 1]);
  });

  it("gives a card the sentence with the word, across rows", () => {
    const [line] = linesOf([row("昨日は雨だった。今日は商店", 0, 0), row("街で写真を見つけた。明日は", 0, 50), row("晴れる。", 0, 100)]).lines;
    const at = line!.text.indexOf("商店街");
    assert.equal(sentenceAround(line!.text, at, at + 3, "ja").text, "今日は商店街で写真を見つけた。");
  });

  it("shows the dictionary where rows end", () => {
    assert.equal(withBreaks("商店街の古い写真", [2, 6]), "商店\n街の古い\n写真");
    assert.equal(withBreaks("商店街の古い写真", [2, 6], 2), "街の古い\n写真");
    assert.equal(withBreaks("商店街の古い写真", [2, 6], 0, 6), "商店\n街の古い");
    assert.equal(withBreaks("商店街", []), "商店街");
  });
});

describe("a tap in a picture", () => {
  const flat = row("駅前の喫茶店", 100, 100), column = row("古い写真", 900, 100, { upright: true });
  it("finds the character in a row and in a column", () => {
    assert.equal(tapped([flat, column], 110, 120), "駅");
    assert.equal(tapped([flat, column], 215, 135), "の");
    assert.equal(tapped([flat, column], 339, 101), "店");
    assert.equal(tapped([flat, column], 920, 150), "い");
    assert.equal(tapped([flat, column], 920, 259), "真");
  });

  it("finds it in a slanted row", () => {
    const slanted = row("営業時間", 200, 200, { turned: 30 });
    // Down the middle of the row, 2.5 characters along.
    const [along, across, a] = [100, 20, Math.PI / 6];
    assert.equal(tapped([slanted], 200 + along * Math.cos(a) - across * Math.sin(a), 200 + along * Math.sin(a) + across * Math.cos(a)), "時");
    // There without the slant it would be the first character.
    assert.equal(tapped([slanted], 200 + 100, 200 + 20, [WIDE, HIGH], 5), null);
  });

  it("measures in the pixels it is drawn in", () => {
    assert.equal(tapped([flat, column], 230 * 0.25, 120 * 0.25, [WIDE / 4, HIGH / 4]), "喫");
    // 30 pixels of the picture are 7.5 of these.
    assert.equal(tapped([flat], 110 * 0.25, 170 * 0.25, [WIDE / 4, HIGH / 4], 8), "駅");
    assert.equal(tapped([flat], 110, 170, [WIDE, HIGH], 8), null);
  });

  it("takes the nearest row within reach, and none beyond", () => {
    const below = row("営業中", 100, 180);
    assert.equal(tapped([flat, below], 110, 155), "駅");
    assert.equal(tapped([flat, below], 110, 165), "営");
    assert.equal(tapped([flat], 80, 120), "駅");
    assert.equal(tapped([flat], 360, 120), "店");
    assert.equal(tapped([flat], 70, 120), null);
  });

  it("takes the one whose middle is nearer where two overlap", () => {
    const over = row("営業中", 100, 130);
    assert.equal(tapped([flat, over], 110, 132), "駅");
    assert.equal(tapped([flat, over], 110, 138), "営");
  });

  it("finds a character that takes two units", () => {
    const rare = row("𠮷野家", 100, 100);
    assert.deepEqual(characterAt([rare], [110, 110], [WIDE, HIGH], 24), { row: 0, at: 0 });
    assert.deepEqual(characterAt([rare], [150, 110], [WIDE, HIGH], 24), { row: 0, at: 2 });
    assert.deepEqual(characterAt([row("野𠮷", 100, 100)], [175, 110], [WIDE, HIGH], 24), { row: 0, at: 1 });
  });
});

describe("where a word is in a picture", () => {
  it("is in each row it is on", () => {
    const rows = [row("駅", 0, 0), row("昨日は商店", 100, 100, { block: 1 }), row("街で", 100, 150, { block: 1 })], { spots } = linesOf(rows);
    assert.deepEqual(rowsUnder(rows, spots, 1, [3, 6]), [{ row: 1, from: 3, to: 5 }, { row: 2, from: 0, to: 1 }]);
    assert.deepEqual(rowsUnder(rows, spots, 1, [5, 6]), [{ row: 2, from: 0, to: 1 }]);
    assert.deepEqual(rowsUnder(rows, spots, 0, [0, 1]), [{ row: 0, from: 0, to: 1 }]);
  });

  it("leaves out the space between two rows", () => {
    const rows = [row("OPEN", 0, 0), row("DAILY", 0, 50)], { spots } = linesOf(rows);
    assert.deepEqual(rowsUnder(rows, spots, 0, [4, 5]), []);
    assert.deepEqual(rowsUnder(rows, spots, 0, [0, 10]), [{ row: 0, from: 0, to: 4 }, { row: 1, from: 0, to: 5 }]);
  });

  it("has four corners", () => {
    const px = (corners: [number, number][]) => corners.map(([x, y]) => [Math.round(x * WIDE), Math.round(y * HIGH)]);
    assert.deepEqual(px(cornersOf(row("古い写真", 100, 100), 1, 3)), [[140, 100], [220, 100], [220, 140], [140, 140]]);
    assert.deepEqual(px(cornersOf(row("古い写真", 100, 100, { upright: true }), 1, 3)), [[100, 140], [100, 220], [140, 220], [140, 140]]);
    assert.deepEqual(px(cornersOf(row("古い写真", 100, 100, { turned: 90 }))), [[100, 100], [100, 260], [60, 260], [60, 100]]);
  });
});

describe("bubbles from what was read on a page", () => {
  const round = (box: number[] | undefined) => box!.map((n) => Math.round(n * 1000) / 1000);

  it("puts one around the rows that belong together", () => {
    const found = bubblesOf([row("今日は", 640, 72, { upright: true }), row("寒いね", 600, 72, { upright: true }), row("駅前", 128, 360, { block: 1 })], 4);
    assert.deepEqual(found.map(({ text, breaks, page }) => ({ text, breaks, page })), [{ text: "今日は寒いね", breaks: [3], page: 4 }, { text: "駅前", breaks: [], page: 4 }]);
    // Across a column is to its right in these rows.
    assert.deepEqual(round(found[0]!.box), [600, 72, 680, 192].map((n, i) => Math.round((n / (i % 2 ? HIGH : WIDE)) * 1000) / 1000));
    assert.deepEqual(round(found[1]!.box), [0.1, 0.5, round([208 / WIDE])[0], round([400 / HIGH])[0]]);
  });

  it("goes around a slanted row, and never over the edge of the page", () => {
    const [slanted, over] = bubblesOf([row("年末大売り出し", 300, 300, { turned: -20 }), row("はみ出した", 1200, 700, { block: 1 })], 0);
    const [left, top, right, bottom] = slanted!.box!;
    assert.ok(top < 0.3 && bottom > 300 / HIGH && left < right);
    for (const [x, y] of cornersOf(row("年末大売り出し", 300, 300, { turned: -20 }))) assert.ok(x >= left - 1e-9 && x <= right + 1e-9 && y >= top - 1e-9 && y <= bottom + 1e-9);
    assert.deepEqual(over!.box!.slice(2), [1, 1]);
  });

  it("makes several of a block that is too long for one, each around its own rows", () => {
    const rows = Array.from({ length: 16 }, (_, i) => row(`${"あ".repeat(39)}。`, 0, i * 40, { size: 20 })), found = bubblesOf(rows, 0);
    assert.ok(found.length > 1);
    for (const [i, { box }] of found.slice(1).entries()) assert.ok(box![1] >= found[i]!.box![3] - 40 / HIGH);
    assert.equal(found.map((b) => b.text).join(""), rows.map((r) => r.text).join(""));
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
