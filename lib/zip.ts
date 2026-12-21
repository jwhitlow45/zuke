import { inflateRawSync } from "node:zlib";

/** Reads a zip file already in memory, one file at a time. Enough for dictionary downloads. */
export function* readZip(zip: Buffer): Generator<{ name: string; data: () => Buffer }> {
  // The index sits at the end, after an optional comment of up to 64 KB.
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("The download is not a zip file, or it was cut short.");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("The zip file is damaged.");
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    // The local header repeats the name, with extra fields of its own length.
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(start, start + size);
    yield { name, data: () => (method === 0 ? body : inflateRawSync(body)) };
  }
}
