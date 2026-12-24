/** What a picture is, by its first bytes. Names and types from a file somebody uploaded say nothing. An SVG can run scripts, so it is not among them. */

export type PictureFacts = { type: string; width: number; height: number };

const starts = (bytes: Buffer, ...with_: number[]) => with_.every((b, i) => bytes[i] === b);
const ascii = (bytes: Buffer, from: number, to: number) => bytes.toString("latin1", from, to);

/** The size stands in the first frame, after any number of blocks about the camera, colors, and so on. */
function jpeg(b: Buffer): [number, number] | null {
  for (let at = 2; at + 9 < b.length; ) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    if (marker === 0xff) { at++; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)];
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

function webp(b: Buffer): [number, number] | null {
  const kind = ascii(b, 12, 16);
  if (kind === "VP8X") return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  if (kind === "VP8 ") return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind !== "VP8L") return null;
  const bits = b.readUInt32LE(21);
  return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
}

/** The first `ispe` box. A picture put together from tiles names the size of a tile there too, so the largest one counts. */
function avif(b: Buffer): [number, number] | null {
  let best: [number, number] | null = null;
  const head = b.subarray(0, 64 * 1024);
  for (let at = head.indexOf("ispe"); at >= 0 && at + 16 <= head.length; at = head.indexOf("ispe", at + 4)) {
    const size: [number, number] = [head.readUInt32BE(at + 8), head.readUInt32BE(at + 12)];
    if (!best || size[0] * size[1] > best[0] * best[1]) best = size;
  }
  return best;
}

function measured(b: Buffer): [type: string, size: [number, number] | null] | null {
  if (b.length < 32) return null;
  if (starts(b, 0xff, 0xd8, 0xff)) return ["image/jpeg", jpeg(b)];
  if (starts(b, 0x89, 0x50, 0x4e, 0x47)) return ["image/png", [b.readUInt32BE(16), b.readUInt32BE(20)]];
  if (ascii(b, 0, 4) === "GIF8") return ["image/gif", [b.readUInt16LE(6), b.readUInt16LE(8)]];
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return ["image/webp", webp(b)];
  if (ascii(b, 4, 12) === "ftypavif") return ["image/avif", avif(b)];
  return null;
}

/** A small file can unpack to more than a phone has memory for. */
const WIDEST = 20_000, MOST_PIXELS = 100_000_000;

/** Null for anything that is not a picture Zuke shows, or is too large to show. */
export function pictureFacts(bytes: Buffer): PictureFacts | null {
  try {
    const [type, size] = measured(bytes) ?? [];
    if (!type || !size) return null;
    const [width, height] = size;
    return width > 0 && height > 0 && Math.max(width, height) <= WIDEST && width * height <= MOST_PIXELS ? { type, width, height } : null;
  } catch {
    // Cut short before its size.
    return null;
  }
}

export const pictureType = (bytes: Buffer): string | null => measured(bytes)?.[0] ?? null;
