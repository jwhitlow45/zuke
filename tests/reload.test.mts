import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { cancelReload, reloadZuke } from "@/components/reload";

let done: string[] = [];
const began = () => new Promise((r) => setTimeout(r, 5));

beforeEach(() => {
  done = [];
  Object.assign(globalThis, { location: { reload: () => done.push("reload") }, window: { stop: () => done.push("stop") } });
});

test("reloads, and is not over until the page is gone", async () => {
  let over = false;
  void reloadZuke().then(() => { over = true; });
  await began();
  assert.deepEqual(done, ["reload"]);
  assert.equal(over, false);
  cancelReload();
});

test("a page opened once the browser is reloading ends that", async () => {
  const reloading = reloadZuke();
  await began();
  cancelReload();
  await reloading;
  assert.deepEqual(done, ["reload", "stop"]);
});

test("a page opened while everything is still fetched keeps the reload from starting", async () => {
  let fetched = () => {};
  const reloading = reloadZuke(() => new Promise((r) => { fetched = r; }));
  cancelReload();
  await reloading;
  fetched();
  await began();
  assert.deepEqual(done, ["stop"]);
});

test("opening a page stops nothing without a reload, or after one that failed", async () => {
  cancelReload();
  await assert.rejects(reloadZuke(() => Promise.reject(new Error("no"))), /no/);
  cancelReload();
  assert.deepEqual(done, []);
});
