import assert from "node:assert/strict";
import { test } from "node:test";
import { eased, LAND, SHOWN_AFTER, sliding, straighten, TURN, type Shift, type Still } from "../lib/turning";

const PHONE: [number, number] = [440, 956];
const upright: Still = { x: 220, y: 137.8, width: 440, turn: 0, page: [440, 894], angle: 0 };
/** Another site's player, on a page that stays clear of the notch. */
const beside = (angle: number): Still => ({ x: 416, y: 198.7, width: 706, turn: 0, page: [832, 440], angle });
const across = (angle: number): Still => ({ x: 478, y: 220, width: 782, turn: 0, page: [956, 440], angle });
/** On its side on an upright page, as the full screen button leaves it. */
const lying: Still = { x: 220, y: 447, width: 782, turn: 90, page: [440, 894], angle: 0 };

const mix = (a: number, b: number, at: number) => a + (b - a) * at;
/** Where the eye sees a picture, from the middle of the phone: iOS turns the page, whose corner slides from its old place to its new one. */
function seen(from: Still, to: Still, ms: number, shift: Shift) {
  const at = eased(Math.min(1, ms / TURN)), corner = (s: Still) => (s.angle ? [-s.page[0] / 2, -220] : [-220, 62 - 478]);
  const angle = mix(from.angle, to.angle, at), a = (angle * Math.PI) / 180;
  const x = mix(corner(from)[0]!, corner(to)[0]!, at) + to.x + shift.x, y = mix(corner(from)[1]!, corner(to)[1]!, at) + to.y + shift.y;
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a), width: shift.scale * to.width, turned: angle + shift.turn };
}
const near = (a: number, b: number, what: string, by = 0.5) => assert.ok(Math.abs(a - b) < by, `${what}: ${a} is not ${b}`);
const STILL: Shift = { x: 0, y: 0, turn: 0, scale: 1 };

test("the page turns as it did in a recording of an iPhone, where nothing moved against it", () => {
  // Milliseconds since iOS began, then the middle of the picture on the phone and how far it was turned.
  for (const [ms, x, y, turned] of [[103, 420.1, 379, 22.6], [137, 392.5, 441.1, 37.8], [170, 343.1, 484.7, 55.1], [203, 295.1, 496.7, 70.2], [253, 251.6, 485.3, 85.5], [300, 241.2, 478, 90]] as const) {
    const s = seen(upright, beside(90), ms, STILL);
    near(s.turned, turned, `turned after ${ms} ms`, 1);
    near(s.x, x - 220, `x after ${ms} ms`, 3);
    near(s.y, y - 478, `y after ${ms} ms`, 3);
  }
});

test("a turned phone moves the picture straight from its old place to its new one, whichever way it turns", () => {
  for (const angle of [90, -90]) for (const wide of [beside(angle), across(angle)]) for (const [from, to] of [[upright, wide], [wide, upright]] as const) {
    const at = (ms: number) => seen(from, to, ms, straighten(from, to, PHONE, ms));
    const start = at(SHOWN_AFTER), end = at(LAND);
    near(start.width, from.width, "width before");
    for (const [k, v] of Object.entries(STILL)) near(straighten(from, to, PHONE, LAND)[k as keyof Shift], v, `${k} after`);
    const long = Math.hypot(end.x - start.x, end.y - start.y);
    let gone = 0;
    for (let ms = SHOWN_AFTER; ms <= LAND; ms += 5) {
      const p = at(ms);
      near(((p.x - start.x) * (end.y - start.y) - (p.y - start.y) * (end.x - start.x)) / long, 0, `off its way after ${ms} ms`);
      const now = Math.hypot(p.x - start.x, p.y - start.y);
      assert.ok(now >= gone - 0.01, `back after ${ms} ms`);
      gone = now;
    }
  }
});

test("the picture starts where the old page has it by the time the new one shows", () => {
  const shown = seen(upright, across(90), SHOWN_AFTER, straighten(upright, across(90), PHONE, SHOWN_AFTER));
  const old = seen(upright, across(90), SHOWN_AFTER, { ...STILL, x: upright.x - 478, y: upright.y - 220 });
  near(shown.x, old.x, "x");
  near(shown.y, old.y, "y");
});

test("a page still as tall as before the turn has the picture on the same way", () => {
  const passing: Still = { x: 388, y: 409, width: 776, turn: 0, page: [832, 818], angle: 90 };
  for (const ms of [75, 92]) {
    const a = seen(upright, passing, ms, straighten(upright, passing, PHONE, ms)), b = seen(upright, beside(90), ms, straighten(upright, beside(90), PHONE, ms));
    near(a.x, b.x, `x after ${ms} ms`, 5);
    near(a.y, b.y, `y after ${ms} ms`, 5);
    near(a.width, b.width, `width after ${ms} ms`, 5);
  }
});

test("a picture already on its side keeps its size while the page turns to it, and only makes up for how far iOS moved it", () => {
  const at = (ms: number) => seen(lying, across(90), ms, straighten(lying, across(90), PHONE, ms));
  let off = 60;
  for (let ms = SHOWN_AFTER; ms <= LAND; ms += 20) {
    const p = at(ms), now = Math.hypot(p.x, p.y);
    near(p.width, 782, "width");
    near(p.turned, 90, "turned", 9);
    assert.ok(now < off, `${now} from its place after ${ms} ms`);
    off = now;
  }
  near(off, 0, "place", 2);
});

test("the picture slides into place without going too far", () => {
  const way = Array.from({ length: 101 }, (_, i) => sliding(i / 100));
  assert.equal(way[0], 0);
  assert.equal(way[100], 1);
  for (let i = 1; i <= 100; i++) assert.ok(way[i]! > way[i - 1]!, `back at ${i}`);
  // Hardly moving by the end.
  assert.ok(way[100]! - way[95]! < 0.002);
  near(eased(0.5), 0.5, "halfway");
  assert.ok(eased(0.1) < 0.05);
});
