import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { APPEARANCES, barColors, contrast, DEFAULT_GRAPH, DEFAULT_THEME, GRAPH_IDS, isAppearance, isGraph, isTheme, stronger, THEME_IDS, themeColors, themeCss } from "../lib/themes";
import { C } from "../lib/theme";

type Color = [number, number, number];
const MODES = ["light", "dark"] as const;
const linear = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as Color;
const toHex = (rgb: number[]) => `#${rgb.map((c) => Math.round(255 * Math.min(1, Math.max(0, c))).toString(16).padStart(2, "0")).join("")}`;
const times = (m: Color[], v: Color) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) as Color;
const oklab = (rgb: Color) => times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]],
  times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], rgb).map(Math.cbrt) as Color);
const fromOklab = (lab: Color) => toHex(times([[4.0767416621, -3.3077115913, 0.2309699292], [-1.2684380046, 2.6097574011, -0.3413193965], [-0.0041960863, -0.7034186147, 1.707614701]],
  times([[1, 0.3963377774, 0.2158037573], [1, -0.1055613458, -0.0638541728], [1, -0.0894841775, -1.291485548]], lab).map((c) => c ** 3) as Color).map((c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)));

/** What a browser makes of a color, which may be another one or a mix of two. */
function resolve(value: string, all: Record<string, string>): string {
  if (value === "black") return "#000000";
  if (value === "white") return "#ffffff";
  const variable = /^var\(--([\w-]+)\)$/.exec(value), mixed = /^color-mix\(in oklab, (.+) (\d+)%, (.+)\)$/.exec(value);
  if (variable) return resolve(all[variable[1]!]!, all);
  if (!mixed) return value;
  const [a, b] = [mixed[1]!, mixed[3]!].map((c) => oklab(linear(resolve(c, all)))) as [Color, Color], share = Number(mixed[2]) / 100;
  return fromOklab(a.map((c, i) => c * share + b[i]! * (1 - share)) as Color);
}

/** How far apart two colors look, for most eyes or for those that mix up red and green (Machado 2009). */
const EYES: Record<string, Color[]> = {
  most: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};
function apart(a: string, b: string, eyes: Color[]): number {
  const [x, y] = [a, b].map((hex) => oklab(times(eyes, linear(hex)).map((c) => Math.min(1, Math.max(0, c))) as Color)) as [Color, Color];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

test("text can be read in every theme, in light and in dark", () => {
  for (const id of THEME_IDS) for (const mode of MODES) for (const graph of GRAPH_IDS) {
    const c = themeColors(id, mode, graph);
    const enough = (text: string, on: string, least: number) => {
      const got = contrast(resolve(c[text]!, c), resolve(c[on]!, c));
      assert.ok(got >= least, `${id} ${mode} ${graph}: ${text} on ${on} is ${got.toFixed(2)}, under ${least}`);
    };
    for (const on of ["ground", "surface", "sunken", "accent-wash", "bar", "bar-place"]) enough("text", on, 7);
    for (const on of ["ground", "surface"]) for (const text of ["muted", "accent", "danger", "good", "fresh", "hard"]) enough(text, on, 4.5);
    for (const on of ["sunken", "accent-wash"]) for (const text of ["muted", "accent"]) enough(text, on, 4.5);
    for (const on of ["accent", "accent-mark"]) enough("on-accent", on, 4.5);
    enough("text", "marker", 4.5);
    // The other sets reuse colors of the graph for these.
    if (graph === DEFAULT_GRAPH) for (const way of ["way-import", "way-playlist", "way-hand"]) enough(way, "surface", 3);
    for (const [text, on] of [[C.mutedOnBar, "bar"], [C.mutedOnBar, "bar-place"], ["white", "badge"]] as const) {
      const got = contrast(resolve(text, c), resolve(c[on]!, c));
      assert.ok(got >= 4.5, `${id} ${mode} ${graph}: ${text} on ${on} is ${got.toFixed(2)}, under 4.5`);
    }
    assert.notEqual(c.bar, c["bar-place"]);
    for (let n = 1; n <= 5; n++) {
      enough(`on-stat-${n}`, `stat-${n}`, 3);
      // Yellow by day is the exception. Its name or icon is always with it.
      enough(`stat-${n}`, "surface", mode === "light" ? 2.1 : 3);
    }
  }
});

test("whoever asked for more contrast gets it: text at 7, and edges, switches and graphs at 3", () => {
  for (const id of THEME_IDS) for (const mode of MODES) for (const graph of GRAPH_IDS) {
    const c = { ...themeColors(id, mode, graph), ...stronger(id, mode, graph) };
    for (const on of ["ground", "surface"]) for (const [name, least] of [["muted", 7], ["line-strong", 3], ...[1, 2, 3, 4, 5].map((n) => [`stat-${n}`, 3])] as [string, number][]) {
      if (name.startsWith("stat") && on === "ground") continue;
      const got = contrast(resolve(c[name]!, c), resolve(c[on]!, c));
      assert.ok(got >= least, `${id} ${mode} ${graph}: ${name} on ${on} is ${got.toFixed(2)}, under ${least}`);
    }
  }
});

test("the map of the year gets darker by day and lighter by night, step by step", () => {
  for (const id of THEME_IDS) for (const mode of MODES) for (const graph of GRAPH_IDS) {
    const c = themeColors(id, mode, graph);
    const steps = [0, 1, 2, 3, 4].map((n) => oklab(linear(resolve(c[`heat-${n}`]!, c)))[0] * (mode === "light" ? -1 : 1));
    for (let n = 1; n < 5; n++) assert.ok(steps[n]! - steps[n - 1]! > 0.04, `${id} ${mode} ${graph}: step ${n} is too close to the one before it`);
  }
});

test("any two colors of a graph can be told apart, also by color blind eyes", () => {
  // The first set is older than this rule. In it only neighbors can, and the ways of a place, for which it has colors of their own.
  const next = [[1, 2], [2, 3], [3, 4], [4, 5]].map((pair) => pair.map((n) => `stat-${n}`));
  const every = [1, 2, 3, 4, 5].flatMap((a) => [1, 2, 3, 4, 5].filter((b) => b > a).map((b) => [`stat-${a}`, `stat-${b}`]));
  const places = ["stat-1", "stat-2", "stat-3", "way-import", "way-playlist", "way-hand"].flatMap((a, i, all) => all.slice(i + 1).map((b) => [a, b]));
  for (const graph of GRAPH_IDS) for (const mode of MODES) {
    const c = themeColors(DEFAULT_THEME, mode, graph);
    for (const [a, b] of [...(graph === DEFAULT_GRAPH ? next : every), ...places]) for (const [who, eyes] of Object.entries(EYES)) {
      const got = apart(resolve(c[a!]!, c), resolve(c[b!]!, c), eyes);
      assert.ok(got >= (who === "most" ? 13 : 8), `${graph} ${mode}: ${a} and ${b} are ${got.toFixed(1)} apart for ${who} eyes`);
    }
  }
});

test("every color the styles and components ask for is there, whatever is chosen", () => {
  const css = readFileSync("app/globals.css", "utf8"), names = readFileSync("lib/theme.ts", "utf8");
  // What the styles or a component set for themselves, for one place on a page.
  const own = new Set([...css.matchAll(/--([\w-]+)\s*:/g)].map((m) => m[1]!));
  const tokens = new Set(Object.keys(themeColors(DEFAULT_THEME, "light")));
  for (const [, name] of names.matchAll(/var\(--([\w-]+)\)/g)) assert.ok(tokens.has(name!), `--${name} is in no theme`);
  for (const name of ["ground", "surface", "raised", "sunken", "line", "text", "muted", "accent", "badge", "marker", "lift", "stat-1", "bar"]) assert.ok(!own.has(name), `--${name} is set in globals.css as well`);
  for (const id of THEME_IDS) for (const appearance of APPEARANCES) for (const graph of GRAPH_IDS) {
    const root = themeCss(id, appearance, graph).split(".screen")[0]!;
    // Only one block when the mode is chosen, so it has to have everything.
    for (const block of root.split("@media")) for (const name of tokens) assert.ok(block.includes(`--${name}:`), `${id} ${appearance} ${graph} has no --${name}`);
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
  assert.ok(isTheme(DEFAULT_THEME) && isAppearance("dark") && isGraph(DEFAULT_GRAPH));
  for (const wrong of ["pink", "toString", "__proto__", "", null, 3]) assert.ok(!isTheme(wrong) && !isAppearance(wrong) && !isGraph(wrong));
});
