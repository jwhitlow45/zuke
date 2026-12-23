import assert from "node:assert/strict";
import { test } from "node:test";
import { eased, sliding, straighten, type Still } from "../lib/turning";

const PHONE: [number, number] = [393, 852];
const upright: Still = { x: 196.5, y: 116.6, width: 365, turn: 0, page: [393, 793], angle: 0 };
const sideways = (angle: number): Still => ({ x: 426, y: 196.5, width: 698.7, turn: 0, page: [852, 393], angle });
/** On its side on an upright page, as the full screen button leaves it. */
const lying: Still = { x: 196.5, y: 396.5, width: 698.7, turn: 90, page: [393, 793], angle: 0 };

/** Where the eye sees the picture, from the middle of the phone: iOS turns the page, and scales it from its old width to its new one. */
function seen(from: Still, to: Still, at: number, own = at) {
  const s = straighten(from, to, PHONE, at, own), mix = (a: number, b: number) => a + (b - a) * at;
  const size = (q: Still) => (q.angle ? [852, 393] : [393, 852]), top = (q: Still) => (q.angle ? 0 : 59);
  const scale = mix(from.page[0], to.page[0]) / to.page[0], angle = mix(from.angle, to.angle), a = (angle * Math.PI) / 180;
  const x = -mix(size(from)[0]!, size(to)[0]!) / 2 + scale * (to.x + s.x), y = -mix(size(from)[1]!, size(to)[1]!) / 2 + mix(top(from), top(to)) + scale * (to.y + s.y);
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a), width: scale * s.scale * to.width, turned: angle + s.turn };
}
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 0.5, `${what}: ${a} is not ${b}`);

test("a turned phone moves the picture straight from its old place to its new one, whichever way it turns", () => {
  for (const angle of [90, -90]) for (const [from, to] of [[upright, sideways(angle)], [sideways(angle), upright]] as const) {
    const start = seen(from, to, 0), end = seen(from, to, 1);
    near(start.width, from.width, "width before");
    near(start.y, from.angle ? 0 : -250.4, "height before");
    const rest = straighten(from, to, PHONE, 1);
    for (const [k, v] of Object.entries({ x: 0, y: 0, turn: 0, scale: 1 })) near(rest[k as keyof typeof rest], v, `${k} after`);
    near(end.width, to.width, "width after");
    for (let at = 0; at <= 1; at += 0.05) near(seen(from, to, at).x, 0, `sideways at ${at.toFixed(2)}`);
  }
});

test("a picture already on its side stays still while the page turns to it", () => {
  for (let at = 0; at <= 1; at += 0.1) {
    const p = seen(lying, sideways(90), at);
    near(p.turned, 90, "turned");
    near(p.width, 698.7, "width");
    near(p.x, 0, "x");
  }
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
