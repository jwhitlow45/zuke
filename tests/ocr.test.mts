import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decode, inOrder, pieces, readText, withoutFurigana, type Model, type Pixels, type Reading } from "../lib/ocr";

/** Letters in these tests are squares of a color of their own, on a gray sign. */
const INK: Record<string, [red: number, green: number, blue: number]> = { あ: [220, 0, 0], い: [0, 220, 0], う: [0, 0, 220], え: [220, 220, 0], お: [0, 220, 220] };
const WHITE = 255, SIGN = 110, LETTERS = Object.keys(INK).join("\n");

/** A picture with signs, each at a place, turned, with one letter after another along it. */
function drawn(width: number, height: number, signs: { text: string; x: number; y: number; size: number; upright?: true; turn?: number }[]): Pixels {
  const data = new Uint8Array(width * height * 3).fill(WHITE);
  for (const { text, x, y, size, upright, turn = 0 } of signs) {
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)], long = text.length * size;
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        const [dx, dy] = [px + 0.5 - x, py + 0.5 - y], [a, b] = [dx * cos + dy * sin, dy * cos - dx * sin], [along, across] = upright ? [b, a] : [a, b];
        if (along < 0 || along >= long || across < 0 || across >= size) continue;
        const inLetter = along % size > size * 0.2 && along % size < size * 0.8;
        data.set(inLetter ? INK[text[Math.floor(along / size)]!]! : [SIGN, SIGN, SIGN], (py * width + px) * 3);
      }
    }
  }
  return { width, height, data };
}

/** The colors a model is given, as they were before they were prepared for it. */
const colorAt = (numbers: Float32Array, size: number, at: number, mean: number[], spread: number[]) => [2, 1, 0].map((plane) => (numbers[plane * size + at]! * spread[plane]! + mean[plane]!) * 255);
const near = (color: number[], to: number[]) => color.every((c, i) => Math.abs(c - to[i]!) < 70);

/** Stand-ins that see only what they are given: everything that is not white is text, and a letter is known by its color. */
const find: Model = async (numbers, [, , h, w]) => ({ data: Float32Array.from({ length: w! * h! }, (_, i) => (near(colorAt(numbers, w! * h!, i, [0.406, 0.456, 0.485], [0.225, 0.224, 0.229]), [WHITE, WHITE, WHITE]) ? 0 : 0.9)), dims: [1, 1, h!, w!] });
const read: Model = async (numbers, [, , h, w]) => {
  const inks = Object.values(INK), known = inks.length + 2, steps = Math.ceil(w! / 8), data = new Float32Array(steps * known);
  for (let t = 0; t < steps; t++) {
    const color = colorAt(numbers, w! * h!, 24 * w! + Math.min(w! - 1, t * 8 + 4), [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
    data[t * known + 1 + inks.findIndex((ink) => near(color, ink))] = 0.99;
  }
  return { data, dims: [1, steps, known] };
};
const textOf = async (picture: Pixels) => (await readText(picture, { find, read, letters: LETTERS })).map((block) => block.map((r) => r.text));
const close = (is: readonly number[], should: number[], by = 6) => is.forEach((v, i) => assert.ok(Math.abs(v - should[i]!) < by, `${is.join()} is not ${should.join()}`));

describe("reading a picture", () => {
  it("reads a row from its left, and knows where each letter ends", async () => {
    const [[row]] = await readText(drawn(640, 360, [{ text: "あいう", x: 100, y: 80, size: 40 }]), { find, read, letters: LETTERS }) as [[Reading]];
    assert.equal(row.text, "あいう");
    assert.equal(row.upright, false);
    // The strip is grown a little around what was found.
    assert.ok(row.from[0] < 100 && row.from[1] < 80 && row.from[0] + row.along[0] > 220 && row.from[1] + row.across[1] > 120);
    close(row.ends.map((end) => row.from[0] + end * row.along[0]).slice(0, 2), [140, 180]);
    assert.equal(row.ends[2], 1);
  });

  it("reads a column from its top, and the columns of a block from the right", async () => {
    const picture = drawn(640, 360, [{ text: "うえ", x: 300, y: 60, size: 40, upright: true }, { text: "あいう", x: 350, y: 60, size: 40, upright: true }]);
    const [[first, second]] = await readText(picture, { find, read, letters: LETTERS }) as [[Reading, Reading]];
    assert.deepEqual([first.text, second.text, first.upright], ["あいう", "うえ", true]);
    // What comes after a column is to its left.
    assert.ok(first.from[0] > 390 && first.across[0] < -40 && Math.abs(first.along[0]) < 1);
  });

  it("follows a slanted sign", async () => {
    const turn = 0.3, [[row]] = await readText(drawn(640, 360, [{ text: "あいうえお", x: 150, y: 80, size: 40, turn }]), { find, read, letters: LETTERS }) as [[Reading]];
    assert.equal(row.text, "あいうえお");
    assert.ok(Math.abs(Math.atan2(row.along[1], row.along[0]) - turn) < 0.03);
    const [[column]] = await readText(drawn(640, 360, [{ text: "あいうえお", x: 250, y: 60, size: 40, turn, upright: true }]), { find, read, letters: LETTERS }) as [[Reading]];
    assert.equal(column.text, "あいうえお");
    assert.ok(Math.abs(Math.atan2(-column.along[0], column.along[1]) - turn) < 0.03);
  });

  it("keeps two signs apart that hang side by side", async () => {
    assert.deepEqual(await textOf(drawn(900, 360, [{ text: "うえお", x: 600, y: 90, size: 40 }, { text: "あいう", x: 100, y: 80, size: 40 }])), [["あいう"], ["うえお"]]);
  });

  it("makes a picture that is far taller than wide no smaller than it has to", async () => {
    const shapes: number[][] = [], look: Model = (numbers, shape) => { shapes.push(shape.slice(2)); return find(numbers, shape); };
    const tall = drawn(300, 1800, [{ text: "あい", x: 60, y: 1500, size: 60 }, { text: "うえ", x: 60, y: 200, size: 60 }]);
    assert.deepEqual((await readText(tall, { find: look, read, letters: LETTERS })).map(([r]) => r!.text), ["うえ", "あい"]);
    await readText(drawn(1600, 900, []), { find: look, read, letters: LETTERS });
    assert.deepEqual(shapes, [[1792, 288], [544, 960]]);
  });

  it("finds nothing on a blank page", async () => {
    assert.deepEqual(await textOf(drawn(320, 180, [])), []);
  });

  it("reads no more than 200 pieces, the largest ones", async () => {
    let asked = 0;
    const signs = Array.from({ length: 210 }, (_, i) => ({ text: "あい", x: 10 + (i % 15) * 62, y: 10 + Math.floor(i / 15) * 40, size: i < 10 ? 14 : 20 }));
    const blocks = await readText(drawn(960, 640, signs), { find, read: (...given) => { asked++; return read(...given); }, letters: LETTERS });
    assert.equal(asked, 200);
    assert.ok(blocks.flat().every((r) => r.from[1] > 30 || r.from[0] > 600));
  });

  it("stops at 15,000 letters, with the smallest rows left out", async () => {
    // A letter for each of its answers, more than 200 in every one of these rows, and each of them takes two units.
    const full: Model = async (_, [, , , w]) => { const steps = Math.ceil(w! / 8), data = new Float32Array(steps * 4); for (let t = 0; t < steps; t++) data[t * 4 + 1 + (t % 2)] = 1; return { data, dims: [1, steps, 4] }; };
    const signs = Array.from({ length: 45 }, (_, i) => ({ text: "あい".repeat(i === 0 ? 40 : 45), x: 20, y: 10 + i * 20, size: 10 }));
    const all = (await readText(drawn(960, 940, signs), { find, read: full, letters: "𠮟\n𡈽" })).flat();
    const letters = all.reduce((sum, r) => sum + r.text.length, 0);
    assert.ok(letters > 14_500 && letters <= 15_000, `${letters}`);
    assert.ok(all.every((r) => r.from[1] > 15));
  });
});

describe("pieces of text", () => {
  const map = (rows: string[]) => ({ likely: Float32Array.from(rows.join("").split(""), (c) => Number(c) / 10), w: rows[0]!.length, h: rows.length });

  it("leaves out specks and what is hardly text", () => {
    const { likely, w, h } = map(["9900000000", "0000000000", "0002222222", "0002222222"]);
    assert.deepEqual(pieces(likely, w, h), []);
  });

  it("grows the core of a row by its area over its rim", () => {
    const { likely, w, h } = map(["000000000000", "099999999990", "099999999990", "099999999990", "000000000000"]);
    const [box] = pieces(likely, w, h), more = (30 * 1.4) / 13;
    close([box!.x, box!.y, box!.w, box!.h, box!.turn], [6, 2.5, 10 + more, 3 + more, 0], 0.001);
  });
});

describe("the answer of the second model", () => {
  /** What is said at each step, by the number of the symbol, 0 for nothing. */
  const said = (steps: number[], symbols: string[], sure = 0.9) => {
    const answers = new Float32Array(steps.length * symbols.length);
    steps.forEach((s, t) => { answers[t * symbols.length + s] = sure; });
    return decode(answers, symbols.length, symbols, steps.length * 8);
  };

  it("takes a symbol said several times in a row for one letter, and one after a pause for another", () => {
    assert.equal(said([1, 1, 1, 0, 1, 2, 2], ["", "は", "な"])?.text, "ははな");
  });

  it("ends a letter halfway to the middle of the next", () => {
    assert.deepEqual(said([1, 1, 0, 2, 0, 0, 0, 0], ["", "は", "な"])?.ends, [(1 / 8 + 3.5 / 8) / 2, 1]);
  });

  it("gives both halves of a character that takes two units the same end", () => {
    const reading = said([1, 1, 2, 2], ["", "𠮟", "る"])!;
    assert.equal(reading.text, "𠮟る");
    assert.deepEqual(reading.ends, [0.5, 0.5, 1]);
  });

  it("drops spaces at the ends, and what is no text", () => {
    assert.equal(said([3, 1, 3, 2, 3], ["", "は", "な", " "])?.text, "は な");
    assert.equal(said([1, 0, 1], ["", "・"]), null);
    assert.equal(said([1, 0, 2], ["", "は", "な"], 0.4), null);
    assert.equal(said([0, 0], ["", "は"]), null);
  });
});

describe("rows and columns", () => {
  const row = (text: string, x: number, y: number, size: number): Reading => ({ text, from: [x, y], along: [size * text.length, 0], across: [0, size], upright: false, ends: [] });
  /** By its right edge, where the first column of a page is. */
  const column = (text: string, right: number, y: number, size: number): Reading => ({ text, from: [right, y], along: [0, size * text.length], across: [-size, 0], upright: true, ends: [] });
  const texts = (blocks: Reading[][]) => blocks.map((b) => b.map((r) => r.text));
  const kept = (all: Reading[]) => withoutFurigana(all).map((r) => r.text);

  it("sets kana aside that say how the kanji under or beside them are read", () => {
    assert.deepEqual(kept([row("しょうてんがい", 100, 88, 14), row("商店街です", 100, 104, 32)]), ["商店街です"]);
    assert.deepEqual(kept([column("しょうてん", 246, 100, 12), column("商店街です", 232, 100, 32)]), ["商店街です"]);
  });

  it("keeps small kana that are not over anything, or under it", () => {
    assert.equal(kept([row("ひらがな", 100, 20, 14), row("商店街です", 100, 104, 32)]).length, 2);
    assert.equal(kept([row("商店街です", 100, 104, 32), row("すみれ", 100, 140, 14)]).length, 2);
    // Mostly beside its end.
    assert.equal(kept([row("ひらがな", 236, 88, 14), row("商店街", 180, 104, 32)]).length, 1);
    assert.equal(kept([row("ひらがな", 256, 88, 14), row("商店街", 180, 104, 32)]).length, 2);
    assert.equal(kept([row("喫茶店", 100, 88, 14), row("商店街です", 100, 104, 32)]).length, 2);
  });

  it("puts rows under each other together, and not those of another size", () => {
    assert.deepEqual(texts(inOrder([row("二行目です", 100, 140, 30), row("一行目です", 100, 100, 30), row("大きい", 100, 180, 70)])), [["一行目です", "二行目です"], ["大きい"]]);
  });

  it("reads the bubbles of a page from the right, one row of them after another", () => {
    const page = [column("左上", 200, 50, 30), column("右上一", 600, 40, 30), column("右上二", 560, 40, 30), column("下です", 400, 500, 30)];
    assert.deepEqual(texts(inOrder(page)), [["右上一", "右上二"], ["左上"], ["下です"]]);
  });

  it("reads messages next to each other from the left where most text is in rows", () => {
    assert.deepEqual(texts(inOrder([row("右です", 500, 100, 30), row("左です", 50, 105, 30), row("下です", 50, 300, 30)])), [["左です"], ["右です"], ["下です"]]);
  });

  it("puts two pieces of one row in the order they stand", () => {
    assert.deepEqual(texts(inOrder([row("すみれ", 220, 98, 30), row("喫茶", 100, 100, 30), row("珈琲とケーキ", 100, 140, 30)]))[0], ["喫茶", "すみれ", "珈琲とケーキ"]);
  });
});
