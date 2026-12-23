import assert from "node:assert/strict";
import { test } from "node:test";
import { iconQuery, iconSvg, lookFrom } from "../components/vesselIcon";
import { DEFAULT_GRAPH, DEFAULT_THEME, GRAPH_IDS, THEME_IDS } from "../lib/themes";

test("an icon is drawn in the colors its address names, each choice with an address and a look of its own", async () => {
  const drawn = new Set<string>(), addresses = new Set<string>();
  for (const theme of THEME_IDS) for (const graph of GRAPH_IDS) {
    const query = await iconQuery("onigiri", { theme, graph });
    assert.deepEqual(lookFrom(new URLSearchParams(query)), { theme, graph });
    addresses.add(query);
    const svg = await iconSvg("onigiri", "tab", { theme, graph });
    assert.ok(!svg.includes("var(") && !svg.includes("undefined"));
    drawn.add(svg);
  }
  assert.deepEqual([drawn.size, addresses.size], [36, 36]);
});

test("an address without colors, or with wrong ones, gets the first look", async () => {
  const first = { theme: DEFAULT_THEME, graph: DEFAULT_GRAPH };
  for (const query of ["", "v=1", "theme=pink&graph=__proto__"]) assert.deepEqual(lookFrom(new URLSearchParams(query)), first);
  assert.equal(await iconSvg("jar", "tab"), await iconSvg("jar", "tab", first));
});
