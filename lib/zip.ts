import { crc32, inflateRawSync } from "node:zlib";

/** Far more than any real file here unpacks to. Stops a small file made to fill all memory. */
const LARGEST = 512 * 1024 * 1024;

export const isZip = (bytes: Buffer) => bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50;

/** Reads a zip file already in memory, one file at a time. Enough for dictionaries and exports. */
export function* readZip(zip: Buffer): Generator<{ name: string; data: () => Buffer }> {
  // The index sits at the end, after an optional comment of up to 64 KB.
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("This is not a zip file, or it was cut short.");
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
    yield { name, data: () => (method === 0 ? body : inflateRawSync(body, { maxOutputLength: LARGEST })) };
  }
}

/** Packs a few small files, without compressing them. */
export function writeZip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [], index: Buffer[] = [];
  let at = 0;
  for (const { name, data } of files) {
    const label = Buffer.from(name);
    // Shared by both headers: version, names in UTF-8, not compressed, midnight on 1 January 1980, checksum, sizes, name length.
    const facts = Buffer.alloc(26);
    facts.writeUInt16LE(20, 0);
    facts.writeUInt16LE(0x0800, 2);
    facts.writeUInt16LE(0x21, 8);
    facts.writeUInt32LE(crc32(data), 10);
    facts.writeUInt32LE(data.length, 14);
    facts.writeUInt32LE(data.length, 18);
    facts.writeUInt16LE(label.length, 22);
    const offset = Buffer.alloc(14);
    offset.writeUInt32LE(at, 10);
    index.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), facts, offset, label);
    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), facts, label, data);
    at += 30 + label.length + data.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, directory, end]);
}
