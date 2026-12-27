import { randomUUID } from "node:crypto";
import type { Playing } from "../live";
import { normalizeLanguage } from "../languages";
import { lookupPlaying, videoItem } from "../youtube";
import { str, type Connection, type Source } from "./types";

/**
 * Follows the YouTube app on a TV, the way a phone does when it is paired as a
 * remote control.
 *
 * This is the protocol YouTube's own apps use. It is not a published API, so
 * YouTube can change it without notice. Message shapes follow the open source
 * pyytlounge library. This client only listens and never sends a command.
 */

const base = () => process.env.YOUTUBE_LOUNGE_URL ?? "https://www.youtube.com/api/lounge";

/** The states YouTube reports. Anything else, including ads (1081), is not watching. */
const PLAYING = 1;
const STOPPED = -1;

type Screen = { screenId: string; loungeToken: string; name?: string };
type LoungeEvent = [number, [string, ...unknown[]]];

const form = (path: string, body: Record<string, string>) =>
  fetch(base() + path, { method: "POST", body: new URLSearchParams(body), signal: AbortSignal.timeout(15_000) });

/**
 * Splits the stream into messages. Each is a length on its own line, then that
 * many characters of JSON. Returns whatever is incomplete for the next read.
 */
export function readChunks(buffer: string): { events: LoungeEvent[]; rest: string } {
  const events: LoungeEvent[] = [];
  for (;;) {
    const header = /^\s*(\d+)\n/.exec(buffer);
    if (!header) return { events, rest: buffer };
    const end = header[0].length + Number(header[1]);
    if (buffer.length < end) return { events, rest: buffer };
    events.push(...(JSON.parse(buffer.slice(header[0].length, end)) as LoungeEvent[]));
    buffer = buffer.slice(end);
  }
}

export class TvListener {
  private stopped = false;
  private abort = new AbortController();
  private sid = "";
  private gsession = "";
  private lastEvent = 0;
  private videoId = "";
  private state = STOPPED;
  private subtitles: string | null = null;
  error: string | null = null;

  constructor(private screenId: string, private retryMs = 30_000) {
    void this.run();
  }

  stop() {
    this.stopped = true;
    this.abort.abort();
  }

  async snapshot(): Promise<Playing[]> {
    const id = this.videoId;
    if (!id || this.state === STOPPED) return [];
    const video = await lookupPlaying(id);
    if (!video) return [];
    return [{ key: `${id}/${this.subtitles ?? ""}`, playing: this.state === PLAYING, item: videoItem(video, this.subtitles) }];
  }

  handle([id, [type, ...args]]: LoungeEvent) {
    this.lastEvent = id;
    const data = (args[0] ?? {}) as Record<string, string>;
    if (type === "c") this.sid = String(args[0]);
    else if (type === "S") this.gsession = String(args[0]);
    else if (type === "nowPlaying") {
      if (data.videoId !== this.videoId) this.subtitles = null;
      this.videoId = data.videoId ?? "";
      this.state = data.state === undefined ? STOPPED : Number(data.state);
    } else if (type === "onStateChange") this.state = Number(data.state);
    else if (type === "onAdStateChange" && Number(data.adState) === PLAYING) this.state = 1081;
    else if (type === "onSubtitlesTrackChanged" && args[0]) this.subtitles = normalizeLanguage(data.languageCode) ?? "none";
    else if (type === "loungeScreenDisconnected") this.disconnected();
  }

  private disconnected() {
    this.sid = this.gsession = this.videoId = "";
    this.state = STOPPED;
  }

  private async run() {
    while (!this.stopped) {
      try {
        const token = await this.token();
        if (await this.isOn(token)) {
          await this.connect(token);
          this.error = null;
          while (this.sid && !this.stopped) {
            const [began, last] = [Date.now(), this.lastEvent];
            await this.listen(token);
            // YouTube holds each request open for minutes. One that was refused, or ended at once with nothing new, would be asked for again without end.
            if (Date.now() - began < this.retryMs && (!this.sid || this.lastEvent === last)) await this.pause();
          }
          continue;
        }
        this.error = null;
      } catch (err) {
        if (!this.stopped) this.error = (err as Error).message || "The TV connection failed.";
      }
      this.disconnected();
      await this.pause();
    }
  }

  private async pause() {
    if (!this.stopped) await new Promise((r) => setTimeout(r, this.retryMs));
  }

  private async token(): Promise<string> {
    const res = await form("/pairing/get_lounge_token_batch", { screen_ids: this.screenId });
    const screen = res.ok ? ((await res.json()) as { screens?: Screen[] }).screens?.[0] : undefined;
    if (!screen) throw new Error("YouTube no longer recognizes this TV. Pair it again.");
    return screen.loungeToken;
  }

  private async isOn(token: string): Promise<boolean> {
    const res = await form("/pairing/get_screen_availability", { lounge_token: token });
    if (!res.ok) return false;
    return ((await res.json()) as { screens?: { status: string }[] }).screens?.[0]?.status === "online";
  }

  private async connect(token: string) {
    const res = await form("/bc/bind?RID=1&VER=8&CVER=1&auth_failure_option=send_error", {
      app: "web", "mdx-version": "3", name: "Zuke", id: randomUUID(), device: "REMOTE_CONTROL", capabilities: "que,dsdtr,atp,vsp",
      magnaKey: "cloudPairedDevice", ui: "false", theme: "cl", loungeIdToken: token,
      deviceContext: "user_agent=zuke&window_width_points=&window_height_points=&os_name=android&ms=",
    });
    if (!res.ok) throw new Error(`The TV refused the connection (status ${res.status}).`);
    readChunks(await res.text()).events.forEach((e) => this.handle(e));
    if (!this.sid) throw new Error("The TV did not open a session.");
  }

  /** One long request that YouTube holds open and writes events into, then closes every few minutes. */
  private async listen(token: string) {
    const params = new URLSearchParams({
      name: "Zuke", loungeIdToken: token, SID: this.sid, AID: String(this.lastEvent), gsessionid: this.gsession,
      device: "REMOTE_CONTROL", app: "youtube-desktop", VER: "8", v: "2", RID: "rpc", CI: "0", TYPE: "xmlhttp",
    });
    const res = await fetch(`${base()}/bc/bind?${params}`, { signal: this.abort.signal });
    if (!res.ok || !res.body) return this.disconnected();
    let buffer = "";
    const decoder = new TextDecoder();
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      const read = readChunks(buffer + decoder.decode(chunk, { stream: true }));
      buffer = read.rest;
      read.events.forEach((e) => this.handle(e));
      if (!this.sid) return;
    }
  }
}

const listeners = new Map<string, TvListener>();

export const youtubeTv: Source = {
  intervalSeconds: 15,

  async prepare(c: Connection) {
    const code = str(c.config, "code").replace(/\D/g, "");
    if (code.length !== 12) throw new Error("The TV code is 12 digits. On the TV, open YouTube, then Settings, then Link with TV code.");
    const res = await form("/pairing/get_screen", { pairing_code: code });
    const screen = res.ok ? ((await res.json()) as { screen?: Screen }).screen : undefined;
    if (!screen) throw new Error("YouTube did not accept that code. Codes expire, so get a new one from the TV.");
    // Whoever holds the screen id can control the TV, so it is stored as a secret.
    return { config: { screen: screen.name ?? "TV" }, secret: screen.screenId };
  },

  async test(c) {
    return { message: `Paired with ${str(c.config, "screen") || "the TV"}.` };
  },

  async poll(c) {
    let listener = listeners.get(c.id);
    if (!listener) listeners.set(c.id, (listener = new TvListener(c.secret)));
    if (listener.error) throw new Error(listener.error);
    return { playing: await listener.snapshot() };
  },

  stop(id) {
    listeners.get(id)?.stop();
    listeners.delete(id);
  },
  open: () => [...listeners.keys()],
};
