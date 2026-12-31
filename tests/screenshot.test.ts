import assert from "node:assert/strict";
import { test } from "node:test";
import { scaleOf, videoIn, type Color, type Pixels } from "../lib/screenshot";
import { THEME_IDS, themeColors } from "../lib/themes";

/** An iPhone 17 Pro, and where a page there has its video. */
const SCREEN = { width: 402, height: 874 }, VIDEO = { left: 14, width: 374, height: 210.375 }, TOP = 151;
const DARK = { ground: [19, 17, 23], surface: [28, 26, 32], line: [46, 42, 53], text: [240, 237, 244] } satisfies Record<string, Color>;
const LIGHT = { ground: [244, 241, 234], surface: [255, 255, 255], line: [228, 223, 211], text: [34, 29, 43] } satisfies Record<string, Color>;
const BLACK = { ...DARK, ground: [0, 0, 0] as Color };
type Colors = typeof DARK | typeof LIGHT | typeof BLACK;

/** Something with many colors, as a film has. */
const film = (x: number, y: number): Color => [(x * 7 + y * 3) % 256, (x * 5 + y * 11) % 256, (x * 13 + y) % 256];
const inBars = (height: number, bar: number, color: Color = [0, 0, 0]) => (x: number, y: number): Color => (y < bar || y >= height - bar ? color : film(x, y));

function canvas(width: number, height: number, scale: number, ground: Color) {
  const pixels: Pixels = { width: Math.round(width * scale), height: Math.round(height * scale), data: new Uint8ClampedArray(Math.round(width * scale) * Math.round(height * scale) * 4).fill(255) };
  /** `color` gets a place in CSS pixels from the corner of what is drawn. */
  const draw = (left: number, top: number, wide: number, high: number, color: Color | ((x: number, y: number) => Color), round = 0) => {
    for (let y = Math.round(top * scale); y < Math.min(pixels.height, Math.round((top + high) * scale)); y++) for (let x = Math.round(left * scale); x < Math.min(pixels.width, Math.round((left + wide) * scale)); x++) {
      const [px, py] = [x / scale - left, y / scale - top], cx = Math.max(round - px, px - (wide - round), 0), cy = Math.max(round - py, py - (high - round), 0);
      if (round && Math.hypot(cx, cy) > round) continue;
      pixels.data.set(typeof color === "function" ? color(px, py) : color, (y * pixels.width + x) * 4);
    }
  };
  /** Looks like letters from afar: ink on every other pixel. */
  const write = (left: number, top: number, wide: number, high: number, color: Color) => draw(left, top, wide, high, (x) => (Math.floor(x) % 2 ? color : ground));
  draw(0, 0, width, height, ground);
  return { pixels, draw, write };
}

/** The page of a video, with a title of one line or two, its transcript below, and the bar of tabs. */
function page({ scale = 3, colors = DARK as Colors, what = film, twoLines = false, wide = false } = {}) {
  const { pixels, draw, write } = canvas(SCREEN.width, SCREEN.height, scale, colors.ground), top = wide ? 62 : TOP + (twoLines ? 23 : 0);
  write(30, 20, 40, 14, colors.text);
  if (!wide) {
    write(44, 84, 270, 17, colors.text);
    if (twoLines) write(44, 107, 200, 17, colors.text);
    write(22, top - 26, 90, 13, colors.text);
  }
  const video = wide ? { left: 0, width: 402, height: 226.125 } : VIDEO, under = top + video.height + (wide ? 0 : 10);
  draw(video.left, top, video.width, video.height, what, wide ? 0 : 18);
  if (!wide) draw(14, under, 374, 874 - 100 - under, colors.line, 18);
  draw(wide ? 0 : 15, under + (wide ? 0 : 1), wide ? 402 : 372, 874 - 102 - under, colors.surface, wide ? 0 : 17);
  for (let y = under + 14; y < 740; y += 36) write(66, y, 250, 20, colors.text);
  write(30, 800, 340, 30, colors.text);
  return { pixels, video, top, scale, colors };
}
type Page = ReturnType<typeof page>;
const find = ({ pixels, video, scale, colors }: Page) => videoIn(pixels, scale, video, colors);
/** To a CSS pixel or two, which is less than anybody sees. */
function finds(shown: Page, off = 1) {
  const found = find(shown);
  assert.ok(found, "nothing found");
  assert.ok(Math.abs(found.top / shown.scale - shown.top) <= off, `${found.top / shown.scale} instead of ${shown.top}`);
  assert.deepEqual([found.left, found.width, found.height], [shown.video.left, shown.video.width, shown.video.height].map((n) => Math.round(n * shown.scale)));
}

test("the video is found on a light and a dark page, whatever the screen's sharpness", () => {
  for (const colors of [LIGHT, DARK, BLACK]) for (const scale of [2, 2.625, 3]) finds(page({ colors, scale }));
  finds(page({ twoLines: true }));
});

test("the video is found where it is as wide as the screen", () => {
  for (const colors of [LIGHT, DARK, BLACK]) finds(page({ colors, wide: true }));
  finds(page({ wide: true, what: inBars(226, 32) }));
});

test("black and white bars of a video belong to it", () => {
  const { height } = VIDEO;
  for (const colors of [LIGHT, DARK]) for (const bar of [6, 26, 60]) for (const color of [[0, 0, 0], [255, 255, 255]] as Color[]) finds(page({ colors, what: inBars(height, bar, color) }));
  // A tall video has them on its sides.
  for (const colors of [LIGHT, DARK]) finds(page({ colors, what: (x, y) => (x < 128 || x > 246 ? [0, 0, 0] : film(x, y)) }));
});

test("black bars on a black page belong to it too", () => {
  for (const bar of [6, 26, 60]) for (const wide of [false, true]) finds(page({ colors: BLACK, wide, what: inBars(wide ? 226.125 : VIDEO.height, bar) }));
  // Subtitles in the lower bar.
  const said = inBars(VIDEO.height, 32);
  finds(page({ colors: BLACK, what: (x, y) => (y > 188 && y < 200 && x > 90 && x < 280 && Math.floor(x) % 2 ? [255, 255, 255] : said(x, y)) }));
});

test("a dark scene is found, and a black one on a black page is not", () => {
  finds(page({ what: () => [0, 0, 0] }));
  assert.equal(find(page({ colors: BLACK, what: () => [0, 0, 0] })), null);
});

test("another app is no page of Zuke", () => {
  for (const colors of [LIGHT, DARK, BLACK]) {
    const { ground, text } = colors;
    // Lines of text with room between them.
    const reader = canvas(SCREEN.width, SCREEN.height, 3, ground);
    for (let y = 60; y < 820; y += 27) reader.write(20, y, 360, 18, text);
    // A video over the whole width, and a list under it.
    const player = canvas(SCREEN.width, SCREEN.height, 3, ground);
    player.draw(0, 59, 402, 226, film);
    for (let y = 300; y < 820; y += 90) { player.draw(12, y, 140, 78, film); player.write(164, y + 8, 200, 40, text); }
    // A picture as high as the video would be here, and wider.
    const wider = canvas(SCREEN.width, SCREEN.height, 3, ground);
    wider.draw(0, 300, 402, VIDEO.height, film);
    // Strokes that go on from letter to letter, and lines between the rows of a table.
    const table = canvas(SCREEN.width, SCREEN.height, 3, ground);
    for (let y = 60; y < 820; y += 27) { table.write(20, y, 360, 18, text); for (const at of [2, 8, 15]) table.draw(20, y + at, 360, 1.7, text); }
    for (const { pixels } of [reader, player, wider, table]) assert.equal(videoIn(pixels, 3, VIDEO, colors), null);
  }
  // Zuke in other colors than it has now.
  assert.equal(find({ ...page({ colors: LIGHT }), colors: DARK }), null);
});

test("only a picture in the shape of the screen can be a screenshot of it", () => {
  assert.equal(scaleOf({ width: 1206, height: 2622 }, SCREEN), 3);
  assert.ok(Math.abs(scaleOf({ width: 1080, height: 2424 }, { width: 412, height: 924 })! - 2.62) < 0.01);
  for (const [width, height] of [[1206, 1200], [2622, 1206], [1179, 2300], [1920, 1080]] as const) assert.equal(scaleOf({ width, height }, SCREEN), null);
});

test("the bars of a video differ from every page but a black one", () => {
  const grounds = THEME_IDS.flatMap((id) => (["light", "dark"] as const).map((mode) => [1, 3, 5].map((at) => parseInt(themeColors(id, mode).ground!.slice(at, at + 2), 16)) as Color));
  for (const ground of grounds.filter((g) => g.some((c) => c > 0))) for (const bar of [0, 255]) assert.ok(ground.some((c) => Math.abs(c - bar) > 8), `${ground}`);
});
