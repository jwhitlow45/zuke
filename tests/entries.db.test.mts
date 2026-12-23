import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { available, finish } from "./helpers.mts";

const { pool, query, transaction } = await import("../lib/db");
const auth = await import("../lib/auth");
const { countViewing, deleteEntry, insertEntry } = await import("../lib/entries");
type NewEntry = import("../lib/entries").NewEntry;

describe("deleted entries", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let user: import("../lib/auth").User;
  before(async () => {
    const id = await auth.createAccount({ username: "Entries", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    user = (await auth.userForSession((await auth.startVerifiedSession(id, ""))!))!;
  });
  after(() => finish(() => pool().end()));

  const rows = () => query<{ title: string; seconds: number; units: number | null }>("SELECT title, seconds, units FROM entries WHERE user_id = $1 ORDER BY occurred_at", [user.id]);
  const entry = (more: Partial<NewEntry> & { external_id: string }) => ({ category: "watching" as const, title: "薬屋のひとりごと", source: "browser", language: "ja", occurred_at: new Date("2026-12-21T10:00:00Z"), seconds: 600, ...more });

  it("stay deleted when their player reports at the same moment", async () => {
    const viewing = entry({ external_id: "browser:race" });
    assert.equal((await countViewing(user, viewing)).tracked, true);
    // Deletes as deleteEntry() does, and stays open until the player's report is waiting for it.
    const report = await transaction(async (db) => {
      await db.query("DELETE FROM entries WHERE user_id = $1", [user.id]);
      await db.query("INSERT INTO deleted_viewings (user_id, external_id) VALUES ($1, $2)", [user.id, viewing.external_id]);
      const waiting = countViewing(user, { ...viewing, seconds: 615 });
      await new Promise((r) => setTimeout(r, 300));
      return { waiting };
    });
    assert.deepEqual([(await report.waiting).renew, (await rows()).length], [true, 0]);
  });

  it("stay deleted when anki and audiobookshelf list their past again, apart from what was added since", async () => {
    for (const source of ["anki", "audiobookshelf"]) {
      const report = (seconds: number, units: number) => transaction((db) => insertEntry(db, user.id, entry({ source, external_id: `${source}:c:day`, seconds, units, unit_name: "reviews" }), "set"));
      const id = await report(600, 40);
      assert.ok(await deleteEntry(user.id, id!));
      assert.equal(await report(600, 40), null);
      assert.deepEqual(await rows(), []);
      const later = await report(900, 65);
      assert.deepEqual((await rows()).map((r) => [r.seconds, r.units]), [[300, 25]], "only the reviews made after it was deleted");
      await report(960, 70);
      assert.deepEqual((await rows()).map((r) => [r.seconds, r.units]), [[360, 30]]);
      assert.ok(await deleteEntry(user.id, later!));
      assert.equal(await report(960, 70), null, "deleted a second time");
      assert.deepEqual(await rows(), []);
    }
    const kept = await query("SELECT 1 FROM deleted_viewings WHERE user_id = $1 AND deleted_at > now() + interval '100 years'", [user.id]);
    assert.equal(kept.length, 2, "remembered for as long as they can be listed");
  });
});
