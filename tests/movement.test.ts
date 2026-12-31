import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync("app/globals.css", "utf8");
const KEYFRAMES = [...css.matchAll(/@keyframes ([\w-]+) \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map(([, name, steps]) => ({ name: name!, transforms: [...steps!.matchAll(/[\s;{]transform: ([^;}]+)/g)].map(([, value]) => value!.trim()) }));
/** The functions of a transform in order, such as "translateX scaleY". */
const functions = (transform: string) => [...transform.replace(/calc\(|var\(/g, "").matchAll(/([a-z][A-Za-z0-9]*)\(/g)].map(([, name]) => name).join(" ");

test("no movement goes through a size of nothing in steps a browser cannot blend", () => {
  assert.ok(KEYFRAMES.length > 40);
  for (const { name, transforms } of KEYFRAMES) {
    if (!transforms.some((t) => /scale[XY]?\((?:[^()]*,\s*)?0(?:\s*,[^()]*)?\)/.test(t))) continue;
    // Steps with the same functions blend one by one. Others blend as a whole, and a whole of no size cannot, so it jumps.
    assert.equal(new Set(transforms.filter((t) => t !== "none").map(functions)).size, 1, `${name}: ${transforms.join(" / ")}`);
  }
});
