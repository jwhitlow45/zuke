import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { version } from "../package.json";
import { available, finish, standInFor } from "./helpers.mts";

const { pool, query, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { dismissRelease, isNewer, lookForRelease, newerRelease } = await import("../lib/releases");

it("compares versions by their numbers", () => {
  assert.ok(isNewer("1.10.0", "1.9.9") && isNewer("2.0.0", "1.99.0") && isNewer("1.4.2", "1.4.1"));
  assert.ok(!isNewer("1.4.1", "1.4.1") && !isNewer("1.4.1", "1.10.0"));
});

describe("newer versions of Zuke", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const admin = { id: "", is_admin: true }, member = { id: "", is_admin: false };
  let latest: object = {}, asked: string[] = [], restore = () => {};
  before(async () => {
    await ready();
    const person = async (username: string, invite?: string) => auth.createAccount({ username, password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC", invite });
    admin.id = await person("Admin");
    member.id = await person("Member", await auth.createInvite(admin.id, null));
    restore = await standInFor((host, path) => { asked.push(host + path); return { json: latest }; });
  });
  after(() => finish(async () => { restore(); await pool().end(); }));
  const nextDay = () => query("UPDATE newest_release SET checked_at = now() - interval '1 day'");

  it("are looked for once a day, and shown to admins until they put the notice away", async () => {
    assert.equal(await newerRelease(admin), null);
    latest = { tag_name: `v${version}` };
    await lookForRelease();
    assert.equal(await newerRelease(admin), null);

    latest = { tag_name: "v98.0.0" };
    await lookForRelease();
    assert.deepEqual(asked, ["api.github.com/repos/jwhitlow45/zuke/releases/latest"]);
    await nextDay();
    await lookForRelease();
    assert.equal(asked.length, 2);
    assert.equal(await newerRelease(admin), "98.0.0");
    assert.equal(await newerRelease(member), null);

    await dismissRelease(member, "98.0.0");
    await dismissRelease(admin, "not a version");
    assert.equal(await newerRelease(admin), "98.0.0");
    await dismissRelease(admin, "98.0.0");
    assert.equal(await newerRelease(admin), null);

    latest = { tag_name: "v98.0.1" };
    await nextDay();
    await lookForRelease();
    assert.equal(await newerRelease(admin), "98.0.1");
  });

  it("stay known when GitHub says something else, and are forgotten when nobody wants to know", async () => {
    latest = { message: "rate limit" };
    await nextDay();
    await lookForRelease();
    assert.equal(await newerRelease(admin), "98.0.1");
    asked = [];
    process.env.UPDATE_CHECK = "off";
    try { await lookForRelease(); } finally { delete process.env.UPDATE_CHECK; }
    assert.equal(await newerRelease(admin), null);
    assert.deepEqual(asked, []);
  });

  it("are the business of the desktop app where that runs Zuke", async () => {
    process.env.ZUKE_DESKTOP = "1";
    try {
      await lookForRelease();
      assert.deepEqual([asked, await newerRelease(admin)], [[], null]);
    } finally { delete process.env.ZUKE_DESKTOP; }
  });
});
