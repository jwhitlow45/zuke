import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { available, finish } from "./helpers.mts";

const { pool, ready } = await import("../lib/db");
const auth = await import("../lib/auth");
const { youtubePlaylist } = await import("../lib/sources/youtubePlaylist");
const { lookupVideo } = await import("../lib/youtube");
type Connection = import("../lib/sources/types").Connection;

const page = (id: string, seconds: number) => `<script>var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails: { videoId: id, title: `動画 ${id}です`, author: "Ch", lengthSeconds: String(seconds) }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: "ja", kind: "asr" }] } } })};</script>`;
const refusing = (status: string, reason: string) => `<script>var ytInitialPlayerResponse = ${JSON.stringify({ playabilityStatus: { status, reason } })};</script>`;

describe("a YouTube playlist", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const context = { targets: ["ja"], rules: [], timezone: "UTC", dayStartHour: 0 };
  const real = globalThis.fetch;
  const path = process.env.PATH;
  let folder = "", userId = "", asked = 0;
  let answer: (id: string) => Response = (id) => new Response(page(id, 600));
  const video = (n: number, list: string) => `${list}${String(n).padStart(11 - list.length, "0")}`;

  before(async () => {
    await ready();
    userId = await auth.createAccount({ username: "Saver", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }], timezone: "UTC" });
    folder = await mkdtemp(join(tmpdir(), "zuke-"));
    process.env.PATH = `${folder}:${path}`;
    globalThis.fetch = async (url) => { asked++; return answer(new URL(String(url)).searchParams.get("v")!); };
  });
  after(async () => {
    globalThis.fetch = real;
    process.env.PATH = path;
    await rm(folder, { recursive: true, force: true });
    await finish(() => pool().end());
  });

  const holding = (ids: string[]) => writeFile(join(folder, "yt-dlp"), `#!/bin/sh\necho '${JSON.stringify({ title: "List", entries: ids.map((id) => ({ id })) })}'\n`, { mode: 0o755 });
  const following = (list: string): Connection => ({ id: `c-${list}`, user_id: userId, type: "youtube-playlist", name: "List", config: { url: `https://www.youtube.com/playlist?list=PL${list.repeat(16)}` }, secret: "", state: {}, allow_private: false });
  const look = async (c: Connection) => {
    const { entries = [], state } = await youtubePlaylist.poll(c, context);
    c.state = { ...c.state, ...state };
    return entries.map((e) => e.entry.media_ref!.youtube);
  };

  it("takes what is in a playlist chosen later as already there, like the first one", async () => {
    const c = following("a");
    await holding([video(1, "a")]);
    assert.deepEqual(await look(c), []);
    await holding([video(1, "a"), video(2, "a")]);
    assert.deepEqual(await look(c), [video(2, "a")]);
    c.config = following("b").config;
    await holding([video(1, "b"), video(2, "b")]);
    assert.deepEqual(await look(c), []);
    await holding([video(1, "b"), video(2, "b"), video(3, "b")]);
    assert.deepEqual(await look(c), [video(3, "b")]);
  });

  it("keeps following one from before the playlist was remembered", async () => {
    const c = following("k");
    c.state = { seen: [video(1, "k")] };
    await holding([video(1, "k"), video(2, "k")]);
    assert.deepEqual(await look(c), [video(2, "k")]);
  });

  it("comes back to a video YouTube would not talk about", async () => {
    const c = following("d");
    await holding([]);
    await look(c);
    await holding([video(1, "d")]);
    for (const refusal of [() => new Response("", { status: 429 }), () => new Response(refusing("LOGIN_REQUIRED", "Sign in to confirm you’re not a bot")), () => new Response("<html>Before you continue</html>")]) {
      answer = refusal;
      await assert.rejects(look(c), /YouTube/);
    }
    answer = (id) => new Response(page(id, 600));
    assert.deepEqual(await look(c), [video(1, "d")]);
  });

  it("waits for a live stream to end, since it has no length before", async () => {
    const c = following("e");
    await holding([]);
    await look(c);
    await holding([video(1, "e"), video(2, "e")]);
    answer = (id) => new Response(page(id, id === video(1, "e") ? 0 : 600));
    assert.deepEqual(await look(c), [video(2, "e")]);
    assert.ok(!(c.state.seen as string[]).includes(video(1, "e")));
  });

  it("does not ask about a private video again with every look", async () => {
    answer = () => new Response(refusing("LOGIN_REQUIRED", "This is a private video."));
    asked = 0;
    for (let i = 0; i < 3; i++) assert.equal(await lookupVideo(video(1, "f")), null);
    assert.equal(asked, 1);
  });
});
