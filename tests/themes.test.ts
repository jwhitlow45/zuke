import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { APPEARANCES, barColors, DEFAULT_THEME, isAppearance, isTheme, THEME_IDS, themeColors, themeCss } from "../lib/themes";

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);

test("text can be read in every theme, in light and in dark", () => {
  for (const id of THEME_IDS) for (const mode of ["light", "dark"] as const) {
    const c = themeColors(id, mode);
    const enough = (text: string, on: string, least: number) => {
      const got = contrast(c[text]!, c[on]!);
      assert.ok(got >= least, `${id} ${mode}: ${text} on ${on} is ${got.toFixed(2)}, under ${least}`);
    };
    for (const on of ["ground", "surface", "sunken", "accent-wash", "bar", "bar-place"]) enough("text", on, 7);
    for (const on of ["ground", "surface"]) for (const text of ["muted", "accent", "danger", "good"]) enough(text, on, 4.5);
    enough("on-accent", "accent", 4.5);
    assert.notEqual(c.bar, c["bar-place"]);
  }
});

test("every color the styles and components ask for is there, whatever is chosen", () => {
  const css = readFileSync("app/globals.css", "utf8"), names = readFileSync("lib/theme.ts", "utf8");
  // What the styles or a component set for themselves, for one place on a page.
  const own = new Set([...css.matchAll(/--([\w-]+)\s*:/g)].map((m) => m[1]!));
  const tokens = new Set(Object.keys(themeColors(DEFAULT_THEME, "light")));
  for (const [, name] of names.matchAll(/var\(--([\w-]+)\)/g)) assert.ok(tokens.has(name!), `--${name} is in no theme`);
  for (const name of ["ground", "surface", "raised", "sunken", "line", "text", "muted", "accent", "badge", "marker", "lift"]) assert.ok(!own.has(name), `--${name} is set in globals.css as well`);
  for (const id of THEME_IDS) for (const appearance of APPEARANCES) {
    const root = themeCss(id, appearance).split(".screen")[0]!;
    // Only one block when the mode is chosen, so it has to have everything.
    for (const block of root.split("@media")) for (const name of tokens) assert.ok(block.includes(`--${name}:`), `${id} ${appearance} has no --${name}`);
    assert.equal(root.includes("prefers-color-scheme"), appearance === "auto");
  }
});

test("the bars of the phone follow the mode that was chosen", () => {
  const both = barColors("nori", "auto").map((b) => b.color);
  assert.notEqual(both[0], both[1]);
  assert.deepEqual(barColors("nori", "dark").map((b) => b.color), [both[1], both[1]]);
  assert.deepEqual(barColors("nori", "light").map((b) => b.color), [both[0], both[0]]);
});

test("only a theme there is can be chosen", () => {
  assert.ok(isTheme(DEFAULT_THEME) && isAppearance("dark"));
  for (const wrong of ["pink", "toString", "__proto__", "", null, 3]) assert.ok(!isTheme(wrong) && !isAppearance(wrong));
});
