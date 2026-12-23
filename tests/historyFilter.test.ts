import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { filterParts, historyHref, readFilter, searchOnly, subtitleOrder, without } from "../lib/historyFilter";

describe("history filter", () => {
  it("reads what makes sense and leaves out the rest", () => {
    assert.deepEqual(readFilter({}), {});
    assert.deepEqual(
      readFilter({ q: "  shirokuma ", kind: "watching", place: "YouTube", way: "tv", subs: "unknown", language: "ja", counted: "no", title: "Polar Bear Cafe", page: "2" }),
      { q: "shirokuma", kind: "watching", place: "YouTube", way: "tv", subs: "unknown", language: "ja", counted: "no", title: "Polar Bear Cafe" },
    );
    assert.deepEqual(readFilter({ kind: "sleeping", way: "tv", subs: "<script>", language: "x", counted: "maybe", day: "2026-02-30", from: "yesterday", to: "0000-01-01" }), {});
    assert.deepEqual(readFilter({ place: "YouTube", way: "carrier pigeon" }), { place: "YouTube" });
    assert.deepEqual(readFilter({ subs: "none" }), { subs: "none" });
    assert.deepEqual(readFilter({ subs: "pt-BR" }), { subs: "pt-BR" });
  });

  it("reads a day as both ends, and puts ends the wrong way round in order", () => {
    assert.deepEqual(readFilter({ day: "2026-12-14", from: "2026-01-01" }), { from: "2026-12-14", to: "2026-12-14" });
    assert.deepEqual(readFilter({ from: "2026-12-14", to: "2026-12-01" }), { from: "2026-12-01", to: "2026-12-14" });
    assert.deepEqual(readFilter({ to: "2026-12-14" }), { to: "2026-12-14" });
  });

  it("writes an address that reads back the same", () => {
    const filters = [
      {},
      { from: "2026-12-14", to: "2026-12-14" },
      { q: "a & b", from: "2026-11-22", to: "2026-12-21", kind: "listening", place: "Spotify", way: "podcasts", subs: "en", language: "ko", counted: "yes", title: "Reply 1988" },
    ] as const;
    for (const filter of filters) {
      const href = historyHref(filter);
      assert.deepEqual(readFilter(Object.fromEntries(new URLSearchParams(href.split("?")[1]))), filter, href);
    }
    assert.equal(historyHref({}), "/history");
    assert.equal(historyHref({ from: "2026-12-14", to: "2026-12-14" }), "/history?day=2026-12-14");
    assert.equal(historyHref({ kind: "study" }, 3), "/history?kind=study&page=3");
    assert.equal(historyHref({ way: "tv" }), "/history");
  });

  it("takes off one part at a time, or all but the search", () => {
    const filter = { q: "cafe", from: "2026-12-01", to: "2026-12-14", place: "YouTube", way: "tv" as const, kind: "watching" as const };
    assert.deepEqual(without(filter, "days"), { q: "cafe", place: "YouTube", way: "tv", kind: "watching" });
    assert.deepEqual(without(filter, "place"), { q: "cafe", from: "2026-12-01", to: "2026-12-14", kind: "watching" });
    assert.deepEqual(searchOnly(filter), { q: "cafe" });
    assert.deepEqual(searchOnly({ kind: "study" }), {});
  });

  it("names each part", () => {
    const labels = (filter: Parameters<typeof filterParts>[0]) => filterParts(filter).map((p) => p.label.replaceAll("\u00a0", " "));
    assert.deepEqual(labels({ from: "2026-12-14", to: "2026-12-14" }), ["Mon, Dec 14"]);
    assert.deepEqual(labels({ from: "2026-12-01", to: "2026-12-14" }), ["Dec 1 to Dec 14"]);
    assert.deepEqual(labels({ from: "2025-12-22", to: "2026-01-04" }), ["Dec 22, 2025 to Jan 4, 2026"]);
    assert.deepEqual(labels({ from: "2026-12-01" }), ["Since Dec 1"]);
    assert.deepEqual(labels({ to: "2026-12-01" }), ["Until Dec 1"]);
    assert.deepEqual(
      labels({ q: "not a part", kind: "watching", place: "YouTube", way: "tv", subs: "unknown", language: "ja", counted: "no", title: "Polar Bear Cafe" }),
      ["Watching", "YouTube (TV)", "Subtitles not known", "Japanese", "Not counted", "Polar Bear Cafe"],
    );
    assert.deepEqual(labels({ subs: "none" }), ["No subtitles"]);
    assert.deepEqual(labels({ subs: "en" }), ["English subtitles"]);
  });

  it("orders subtitles: none, the languages being learned, the rest by name, then unknown", () => {
    // English before German, by name rather than by code.
    assert.deepEqual(subtitleOrder(["unknown", "de", "ja", "none", "ko", "en"], ["ko", "ja"]), ["none", "ko", "ja", "en", "de", "unknown"]);
  });
});
