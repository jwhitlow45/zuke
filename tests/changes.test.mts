import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";

// Only a build has the fonts. The mark that says something was saved is drawn with one.
Object.assign(createRequire(import.meta.url)("next/font/google"), { Mochiy_Pop_One: () => ({}) });
Object.assign(globalThis, { window: new EventTarget() });
const { useChanges } = await import("../components/useSaver");

/** What a component that was drawn once gets from the hook. How it looks after a change is not drawn again here. */
function changesOf<T extends object>(...how: Parameters<typeof useChanges<T>>) {
  let change: ((to: T) => void) | undefined;
  const Page = () => { change = useChanges<T>(...how).change; return null; };
  renderToString(createElement(AppRouterContext.Provider, { value: { refresh() {} } as never }, createElement(Page)));
  return change!;
}
const soon = () => new Promise((r) => setTimeout(r, 5));

test("changes made while one is on its way go together in the next", async () => {
  const sent: object[] = [];
  let arrive = () => {};
  const change = changesOf<{ a?: number; b?: number }>((to) => { sent.push(to); return new Promise<void>((r) => { arrive = r; }); });
  change({ a: 1 });
  await soon();
  change({ a: 2 });
  change({ b: 3 });
  await soon();
  assert.deepEqual(sent, [{ a: 1 }], "one at a time");
  arrive();
  await soon();
  assert.deepEqual(sent, [{ a: 1 }, { a: 2, b: 3 }]);
});

test("what did not arrive goes along with the next change, unless that changes the same", async () => {
  const sent: object[] = [];
  let works = false;
  const change = changesOf<{ a?: number; b?: number }>(async (to) => { sent.push(to); if (!works) throw new Error("no way there"); });
  change({ a: 1, b: 1 });
  await soon();
  works = true;
  change({ b: 2 });
  await soon();
  change({ a: 3 });
  await soon();
  assert.deepEqual(sent, [{ a: 1, b: 1 }, { a: 1, b: 2 }, { a: 3 }]);
});

test("a list is joined the way its page says", async () => {
  const sent: object[] = [];
  let works = false;
  const change = changesOf<{ list?: string[] }>(async (to) => { sent.push(to); if (!works) throw new Error("no way there"); }, 0, (before, after) => ({ list: [...(before.list ?? []), ...(after.list ?? [])] }));
  change({ list: ["a"] });
  await soon();
  works = true;
  change({ list: ["b"] });
  await soon();
  assert.deepEqual(sent, [{ list: ["a"] }, { list: ["a", "b"] }]);
});
