import { inflateSync } from "node:zlib";
import { assText, plainText, tidy } from "./subtitles";
import type { Line } from "./transcripts";

/**
 * Takes the subtitles out of an MKV file without downloading it.
 *
 * Plex does not hand out subtitles that are inside a video file. An MKV ends
 * with an index, though, and it usually says where every subtitle is. So a few
 * hundred tiny reads do, instead of a gigabyte. Files without that index are
 * read from start to end, once.
 */

export type RemoteFile = {
  read(start: number, length: number): Promise<Buffer>;
  /** Everything from `start` on. */
  stream(start: number): Promise<AsyncIterable<Buffer>>;
};

export type SubtitleTrack = { number: number; codec: string; language: string | null; name: string | null; forced: boolean };
type Track = SubtitleTrack & { type: number; unpack: (data: Buffer) => Buffer };

const ID = {
  segment: 0x18538067, seekHead: 0x114d9b74, seek: 0x4dbb, seekId: 0x53ab, seekPosition: 0x53ac, info: 0x1549a966, scale: 0x2ad7b1,
  tracks: 0x1654ae6b, track: 0xae, trackNumber: 0xd7, trackType: 0x83, codec: 0x86, language: 0x22b59c, languageTag: 0x22b59d, name: 0x536e, forced: 0x55aa,
  encodings: 0x6d80, encoding: 0x6240, compression: 0x5034, algorithm: 0x4254, settings: 0x4255,
  cues: 0x1c53bb6b, cue: 0xbb, cueTime: 0xb3, cuePositions: 0xb7, cueTrack: 0xf7, cueCluster: 0xf1, cueRelative: 0xf0, cueDuration: 0xb2,
  cluster: 0x1f43b675, clusterTime: 0xe7, blockGroup: 0xa0, block: 0xa1, blockDuration: 0x9b,
} as const;

const SUBTITLE = 17;
const HEAD = 256 * 1024;
const MOST_INDEX = 32 * 1024 * 1024;
/** Longer than any subtitle, and far shorter than most pictures. */
const MOST_BLOCK = 64 * 1024;
const FIRST_GUESS = 1024;
/** The longest an element's id and size can be together. */
const LONGEST_HEADER = 12;
const AT_ONCE = 8;
/** Thrown rather than returning the lines there are, because those are kept, and the rest of a download would never be read. */
const unfinished = () => new Error("That video could not be read.");

type Header = { id: number; size: number; length: number };

/** The id and size in front of every element. Null when `buf` ends first. */
function header(buf: Buffer, at: number): Header | null {
  if (at >= buf.length) return null;
  const idLength = Math.clz32(buf[at]!) - 23;
  const sizeAt = at + idLength;
  if (idLength > 4 || sizeAt >= buf.length) return null;
  const sizeLength = Math.clz32(buf[sizeAt]!) - 23;
  if (sizeLength > 8 || sizeAt + sizeLength > buf.length) return null;
  let size = buf[sizeAt]! & (0xff >> sizeLength);
  let unknown = size === 0xff >> sizeLength;
  for (let i = 1; i < sizeLength; i++) {
    const byte = buf[sizeAt + i]!;
    if (byte !== 0xff) unknown = false;
    size = size * 256 + byte;
  }
  return { id: buf.readUIntBE(at, idLength), size: unknown ? Infinity : size, length: idLength + sizeLength };
}

function* children(buf: Buffer): Generator<{ id: number; data: Buffer; at: number; whole: boolean }> {
  let at = 0;
  for (let h = header(buf, at); h; h = header(buf, at)) {
    const from = at + h.length;
    yield { id: h.id, data: buf.subarray(from, Math.min(buf.length, from + h.size)), at, whole: from + h.size <= buf.length };
    at = from + h.size;
  }
}
const child = (buf: Buffer, id: number) => [...children(buf)].find((c) => c.id === id)?.data;
const number = (data: Buffer | undefined, otherwise = 0) => (data ? data.reduce((n, byte) => n * 256 + byte, 0) : otherwise);
const string = (data: Buffer | undefined) => data?.toString("utf8").replace(/\0+$/, "") || null;

function readTrack(data: Buffer): Track {
  const compression = [...children(child(data, ID.encodings) ?? Buffer.alloc(0))].map((e) => child(e.data, ID.compression)).find(Boolean);
  const algorithm = compression ? number(child(compression, ID.algorithm)) : null;
  const removed = compression && child(compression, ID.settings);
  return {
    number: number(child(data, ID.trackNumber)), type: number(child(data, ID.trackType)), codec: string(child(data, ID.codec)) ?? "",
    // The format's own rule: no tag at all means English.
    language: string(child(data, ID.languageTag)) ?? string(child(data, ID.language)) ?? "eng", name: string(child(data, ID.name)), forced: number(child(data, ID.forced)) === 1,
    unpack: algorithm === 0 ? (d) => inflateSync(d, { maxOutputLength: MOST_BLOCK }) : algorithm === 3 && removed ? (d) => Buffer.concat([removed, d]) : (d) => d,
  };
}

const blockText = (track: Track, payload: Buffer) => {
  const text = track.unpack(payload).toString("utf8");
  return /ASS|SSA/.test(track.codec) ? assText(text, 8) : plainText(text);
};

/** The subtitle in a block, or null when the block belongs to another track. */
function readGroup(track: Track, group: Buffer): { offset: number; duration: number; text: string } | null {
  const block = child(group, ID.block);
  if (!block || (block[0]! & 0x7f) !== track.number || !(block[0]! & 0x80)) return null;
  return { offset: block.readInt16BE(1), duration: number(child(group, ID.blockDuration)), text: blockText(track, block.subarray(4)) };
}

async function inBatches<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < items.length) { const i = next++; results[i] = await work(items[i]!); }
  }));
  return results;
}

/** Hands out bytes from a stream in order, and throws the rest away without keeping it. */
class Feed {
  private held: Buffer = Buffer.alloc(0);
  private received = 0;
  /** How many bytes were used up so far. */
  get passed(): number { return this.received - this.held.length; }
  constructor(private source: AsyncIterator<Buffer>) {}
  private async more(): Promise<boolean> {
    const next = await this.source.next();
    if (next.done) return false;
    this.received += next.value.length;
    this.held = this.held.length ? Buffer.concat([this.held, next.value]) : next.value;
    return true;
  }
  async take(length: number): Promise<Buffer | null> {
    while (this.held.length < length) if (!(await this.more())) return null;
    const taken = this.held.subarray(0, length);
    this.held = this.held.subarray(length);
    return taken;
  }
  async skip(length: number): Promise<void> {
    while (length > this.held.length) {
      length -= this.held.length;
      this.held = Buffer.alloc(0);
      if (!(await this.more())) return;
    }
    this.held = this.held.subarray(length);
  }
  async header(): Promise<Header | null> {
    for (;;) {
      const h = header(this.held, 0);
      if (h) { this.held = this.held.subarray(h.length); return h; }
      // Not an element at all, as in a file that is damaged or only partly downloaded. Waiting for more
      // bytes to make sense of it would hold the rest of the video in memory.
      if (this.held.length >= LONGEST_HEADER || !(await this.more())) return null;
    }
  }
}

/** `end` is where the file says its contents stop, or Infinity when it does not. */
async function scan(file: RemoteFile, from: number, end: number, track: Track, seconds: (ticks: number) => number): Promise<Line[]> {
  const lines: Line[] = [];
  const source = (await file.stream(from))[Symbol.asyncIterator]();
  const feed = new Feed(source);
  let clusterTime = 0;
  let readAll = false;
  try {
    for (let h = await feed.header(); h; h = await feed.header()) {
      if (h.id === ID.cluster) { readAll = false; continue; } // Its contents follow directly.
      if (h.id === ID.cues) readAll = true; // The index comes after what it lists.
      if (h.id === ID.clusterTime && h.size <= 8) clusterTime = number((await feed.take(h.size)) ?? undefined);
      else if (h.id === ID.blockGroup && h.size <= MOST_BLOCK) {
        const group = await feed.take(h.size);
        const found = group && readGroup(track, group);
        if (found) lines.push({ start: seconds(clusterTime + found.offset), end: seconds(clusterTime + found.offset + found.duration), text: found.text });
      } else if (h.size === Infinity) return lines;
      else await feed.skip(h.size);
    }
  } finally {
    await source.return?.();
  }
  if (!readAll && end !== Infinity && from + feed.passed < end) throw unfinished();
  return lines;
}

/** Null when it is not an MKV file, or `choose` wants none of its tracks. */
export async function matroskaSubtitles(file: RemoteFile, choose: (tracks: SubtitleTrack[]) => SubtitleTrack | undefined): Promise<Line[] | null> {
  const head = await file.read(0, HEAD);
  const start = [...children(head)].find((c) => c.id === ID.segment);
  if (!start || head.readUInt32BE(0) !== 0x1a45dfa3) return null;
  const { length: opening, size } = header(head, start.at)!;
  const segment = start.at + opening;

  const parts = new Map<number, Buffer>();
  const places = new Map<number, number>();
  let firstCluster: number | null = null;
  for (const c of children(head.subarray(segment))) {
    if (c.id === ID.cluster) { firstCluster = segment + c.at; break; }
    if (c.id === ID.seekHead) for (const s of children(c.data)) places.set(number(child(s.data, ID.seekId)), number(child(s.data, ID.seekPosition)));
    if (c.whole) parts.set(c.id, c.data);
  }
  const part = async (id: number): Promise<Buffer | null> => {
    const known = parts.get(id);
    if (known) return known;
    const place = places.get(id);
    if (place === undefined) return null;
    const front = await file.read(segment + place, 16);
    const h = header(front, 0);
    return h && h.id === id && h.size <= MOST_INDEX ? file.read(segment + place + h.length, h.size) : null;
  };

  const tracks = [...children((await part(ID.tracks)) ?? Buffer.alloc(0))].filter((c) => c.id === ID.track).map((c) => readTrack(c.data));
  // Picture subtitles, as on a Blu-ray, have no text to read.
  const wanted = choose(tracks.filter((t) => t.type === SUBTITLE && t.codec.startsWith("S_TEXT/")).map(({ type: _, unpack: __, ...t }) => t));
  const track = wanted && tracks.find((t) => t.number === wanted.number);
  if (!track) return null;
  const scale = number(child((await part(ID.info)) ?? Buffer.alloc(0), ID.scale), 1_000_000);
  const seconds = (ticks: number) => (ticks * scale) / 1e9;

  const index = [...children((await part(ID.cues)) ?? Buffer.alloc(0))].flatMap((cue) => {
    const time = number(child(cue.data, ID.cueTime));
    return [...children(cue.data)].filter((c) => c.id === ID.cuePositions && number(child(c.data, ID.cueTrack)) === track.number)
      .map((c) => ({ time, cluster: number(child(c.data, ID.cueCluster)), relative: child(c.data, ID.cueRelative), duration: child(c.data, ID.cueDuration) }));
  });
  if (index.length === 0 || index.some((c) => !c.relative)) return tidy(await scan(file, firstCluster ?? segment, segment + size, track, seconds));

  // Positions count from the end of a cluster's own header, whose length varies.
  const clusters = [...new Set(index.map((c) => c.cluster))];
  const lengths = new Map(await inBatches(clusters, async (at) => {
    const h = header(await file.read(segment + at, LONGEST_HEADER), 0);
    if (!h) throw unfinished();
    return [at, h.length] as const;
  }));
  const lines = await inBatches(index, async (cue) => {
    const at = segment + cue.cluster + lengths.get(cue.cluster)! + number(cue.relative);
    let bytes = await file.read(at, FIRST_GUESS);
    const h = header(bytes, 0);
    if (bytes.every((byte) => byte === 0)) throw unfinished();
    if (!h || h.id !== ID.blockGroup || h.size > MOST_BLOCK) return null;
    if (h.length + h.size > bytes.length) bytes = await file.read(at, h.length + h.size);
    if (h.length + h.size > bytes.length) throw unfinished();
    const found = readGroup(track, bytes.subarray(h.length, h.length + h.size));
    return found && { start: seconds(cue.time), end: seconds(cue.time + (found.duration || number(cue.duration))), text: found.text };
  });
  return tidy(lines.filter((l) => l !== null));
}
