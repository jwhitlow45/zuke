import assert from "node:assert/strict";
import { test } from "node:test";
import { canBeWatched, optionsFor, spotFor, WIDTH, type Holdable } from "../lib/holdMenu";
import type { About } from "../lib/marks";

const SERVER = "517385e9-f48e-4546-924c-57c99a5c0c3e", video: Holdable = { item: `media:${SERVER}:7`, title: "S01E03 Three", by: "A show", show: "1", seconds: 1440, position: 0 };
const about: About = { watched: false, saved: false, seconds: 1440, position: 0, show: "1", before: 2, site: { name: "Plex", url: "https://app.plex.tv/" }, removable: true };

test("a menu has only what does something", () => {
  assert.deepEqual(optionsFor(video, about, 0), ["earlier", "log", "episodes", "site"]);
  assert.deepEqual(optionsFor({ ...video, begun: true }, { ...about, position: 300, before: 0 }, 0), ["over", "log", "episodes", "site", "remove"]);
  assert.deepEqual(optionsFor({ ...video, onShow: true }, { ...about, before: 0, site: null, seconds: null }, 0), ["log"]);
  assert.deepEqual(optionsFor({ ...video, begun: true }, { ...about, removable: false, before: 0 }, 0), ["log", "episodes", "site"]);
  assert.deepEqual(optionsFor(video, about, 12), ["earlier", "over", "log", "episodes", "site"], "a place on this device");
});

test("without an answer there is what the page knows", () => {
  assert.deepEqual(optionsFor({ ...video, position: 300, begun: true }, null, 0), ["over", "log", "episodes"]);
  assert.deepEqual(optionsFor({ item: "youtube:aaaaaaaaaaa", title: "A video", by: null }, null, 0), []);
});

test("what holds several videos has less", () => {
  const none: About = { ...about, seconds: null, before: 0, show: null, removable: false };
  assert.deepEqual(optionsFor({ item: `show:${SERVER}:1`, title: "A show", by: "Series" }, none, 0), ["site"]);
  assert.deepEqual([canBeWatched(`show:${SERVER}:1`), canBeWatched("youtube:aaaaaaaaaaa"), canBeWatched("playlist:PLx")], [true, true, false]);
});

const room = { ceiling: 8, floor: 760, width: 402 }, tall = { menu: 340, title: 56 };
test("the menu goes under what is held, over it, or beside it, and the title above both", () => {
  const under = spotFor({ left: 32, top: 280, right: 182, bottom: 364 }, tall, room);
  assert.deepEqual(under, { left: 32, top: 374, title: 214, most: 340 });
  const over = spotFor({ left: 32, top: 600, right: 182, bottom: 684 }, tall, room);
  assert.deepEqual(over, { left: 32, top: 250, title: 184, most: 340 });
  assert.equal(spotFor({ left: 250, top: 280, right: 400, bottom: 364 }, tall, room).left, 402 - 8 - WIDTH, "never past the edge");
});

test("a long title never lies under the menu", () => {
  for (const title of [56, 124, 200, 300]) for (const top of [20, 60, 200, 420, 600]) for (const [width, floor] of [[320, 480], [402, 760], [667, 312]] as const) {
    const spot = spotFor({ left: 32, top, right: 182, bottom: top + 84 }, { menu: 250, title }, { ceiling: 8, floor, width });
    if (floor - title < 8 + 90 + 10) continue;
    assert.ok(spot.title >= 8 && spot.title + title <= spot.top && spot.top + Math.min(250, spot.most) <= floor, JSON.stringify({ title, top, width, spot }));
  }
});

test("with little room it is lower, and scrolls", () => {
  for (const on of [{ left: 32, top: 100, right: 182, bottom: 184 }, { left: 500, top: 150, right: 650, bottom: 234 }]) for (const floor of [200, 240, 312]) {
    const spot = spotFor(on, tall, { ceiling: 8, floor, width: 667 });
    assert.ok(spot.title >= 8 && spot.title + tall.title <= spot.top && spot.top + Math.min(tall.menu, spot.most) <= floor, JSON.stringify({ floor, spot }));
    assert.ok(spot.left + WIDTH <= on.left || spot.left >= on.right, "beside it");
  }
});
