import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { available, finish } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db.ts");
const auth = await import("../lib/auth.ts");

const EGGPLANT = { theme: "eggplant", appearance: "auto", graph_colors: "pickles" } as const;
const PLUM = { theme: "plum", appearance: "dark", graph_colors: "pickles" } as const;
const CUCUMBER = { theme: "cucumber", appearance: "light", graph_colors: "pickles" } as const;

let id = "", other = "";
const signIn = (user = id) => auth.startVerifiedSession(user, "test");
const seen = async (token: string) => {
  const { theme, appearance, graph_colors } = (await auth.userForSession(token))!;
  return { theme, appearance, graph_colors };
};
const isSame = async (token: string) => (await auth.userForSession(token))!.same_theme;

before(async () => {
  if (!available) return;
  await ready();
  [id, other] = (await query<{ id: string }>("INSERT INTO users (username) VALUES ('Phone'), ('Other') RETURNING id")).map((u) => u.id) as [string, string];
});
after(() => finish(() => pool().end()));

it("a theme is for every device until one of them is to have its own", { skip: !available }, async () => {
  const [phone, computer, stranger] = [await signIn(), await signIn(), await signIn(other)];
  await auth.setLook(id, phone, PLUM, true);
  assert.deepEqual([await seen(phone), await seen(computer), await seen(stranger)], [PLUM, PLUM, EGGPLANT]);

  await auth.setLook(id, phone, PLUM, false);
  assert.deepEqual([await seen(phone), await seen(computer)], [PLUM, PLUM], "nothing changes color when that is turned off");
  assert.equal(await isSame(computer), false, "and it is off for all of them");
  await auth.setLook(id, phone, CUCUMBER, false);
  assert.deepEqual([await seen(phone), await seen(computer), await seen(await signIn())], [CUCUMBER, PLUM, PLUM], "a new device starts with the last one they shared");

  await auth.setLook(id, computer, EGGPLANT, false);
  await auth.setLook(id, phone, CUCUMBER, true);
  assert.deepEqual([await seen(phone), await seen(computer), await isSame(computer)], [CUCUMBER, CUCUMBER, true], "turned on, the others get the one of this device");
  await auth.setLook(id, computer, PLUM, true);
  assert.deepEqual([await seen(phone), await seen(computer)], [PLUM, PLUM]);
});

it("a session of somebody else is never changed", { skip: !available }, async () => {
  const [phone, stranger] = [await signIn(), await signIn(other)];
  await auth.setLook(other, stranger, CUCUMBER, false);
  await auth.setLook(id, stranger, PLUM, false);
  await auth.setLook(id, phone, PLUM, true);
  assert.deepEqual(await seen(stranger), CUCUMBER);
});
