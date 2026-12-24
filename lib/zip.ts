import { crc32, inflateRawSync } from "node:zlib";

/** Far more than any real file here unpacks to. Stops a small file made to fill all memory. */
const LARGEST = 512 * 1024 * 1024;

export const isZip = (bytes: Buffer) => bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50;

/** A zip file on disk, of which only the piece asked for is read. */
export type ZipSource = { size: number; read: (at: number, length: number) => Buffer };
/** `size` is what the file says about itself, which may be a lie. `data` never gives more than `limit` bytes. */
export type ZipEntry = { name: string; size: number; data: (limit?: number) => Buffer };

/** The names of the 65,535 files a zip can hold, long ones. */
const MOST_INDEXED = 32 * 1024 * 1024;
const DAMAGED = "The zip file is damaged.";

/** Names are in UTF-8 even where nothing says so, or in what Japanese Windows writes. */
function nameOf(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("shift_jis").decode(bytes);
  }
}

/** Reads a zip file, one file at a time. Enough for dictionaries, exports, and books. */
export function* readZip(zip: Buffer | ZipSource): Generator<ZipEntry> {
  const source = Buffer.isBuffer(zip) ? { size: zip.length, read: (at: number, length: number) => zip.subarray(at, at + length) } : zip;
  const piece = (at: number, length: number) => {
    if (at + length > source.size) throw new Error(DAMAGED);
    return source.read(at, length);
  };
  // The index sits at the end, after an optional comment of up to 64 KB.
  const tail = piece(Math.max(0, source.size - 65_557), Math.min(source.size, 65_557));
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 20 > tail.length) throw new Error("This is not a zip file, or it was cut short.");
  const count = tail.readUInt16LE(end + 10);
  const indexed = tail.readUInt32LE(end + 12);
  if (indexed > MOST_INDEXED) throw new Error(DAMAGED);
  const index = piece(tail.readUInt32LE(end + 16), indexed);
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > index.length || index.readUInt32LE(at) !== 0x02014b50) throw new Error(DAMAGED);
    const locked = index.readUInt16LE(at + 8) & 1;
    const method = index.readUInt16LE(at + 10);
    const packed = index.readUInt32LE(at + 20);
    const size = index.readUInt32LE(at + 24);
    const nameLength = index.readUInt16LE(at + 28);
    const local = index.readUInt32LE(at + 42);
    const name = nameOf(index.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + index.readUInt16LE(at + 30) + index.readUInt16LE(at + 32);
    const data = (limit = LARGEST) => {
      if (locked) throw new Error("The zip file is locked with a password.");
      if (method !== 0 && method !== 8) throw new Error("The zip file is packed in a way Zuke cannot read.");
      // Before reading it, since that alone would take as much memory.
      if (packed > limit) throw new RangeError("Too large.");
      // The local header repeats the name, with extra fields of its own length.
      const header = piece(local, 30);
      const body = piece(local + 30 + header.readUInt16LE(26) + header.readUInt16LE(28), packed);
      return method === 8 ? inflateRawSync(body, { maxOutputLength: limit }) : body;
    };
    yield { name, size, data };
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
