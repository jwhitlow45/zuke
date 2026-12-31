import assert from "node:assert/strict";
import { createElement } from "react";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DRAWINGS, floorOf, Vessel } from "../components/Vessel";

const parts = { watching: 60, listening: 3, reading: 3, study: 31, speaking: 3 };

test("every drawing shows each kind of time from the first percent on, and never above its top", () => {
  for (const [id, drawing] of Object.entries(DRAWINGS)) for (const percent of [1, 3, 12, 40, 98, 100, 250]) for (const lively of [undefined, 1]) {
    const html = renderToStaticMarkup(createElement(Vessel, { id, today: parts, goalSeconds: 10_000 / percent, lively }));
    // From the top down: each layer, and the line under it.
    const edges = [...html.matchAll(/translate:0 ([\d.]+)px/g)].map(([, y]) => Number(y)), about = `${id} at ${percent}%`;
    assert.equal(edges.length, 9, about);
    assert.ok(edges.every((y, i) => i === 0 || y > edges[i - 1]!), about);
    assert.ok(edges[0]! >= drawing.top - 0.001 && edges[8]! < floorOf(drawing), about);
    assert.equal(html.match(/class="ripple"/g)?.length ?? 0, lively ? 9 : 0);
  }
});
