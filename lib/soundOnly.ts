/**
 * A piece of video without its picture, for a phone that is locked. Chrome on
 * Android stops whatever has a picture while nobody can see it, even in a
 * player that only plays sound.
 */

const PACKET = 188;
/** MPEG audio, AAC in both of its wrappings, and Dolby's. */
const SOUND = new Set([0x03, 0x04, 0x0f, 0x11, 0x81, 0x87]);
const CONTENTS = 0;
/** Says that no part of the stream sets the clock. */
const NO_CLOCK = 0x1fff;

const idAt = (b: Buffer, at: number) => b.readUInt16BE(at) & 0x1fff;

/** The checksum at the end of each table. */
function checksum(b: Buffer): number {
  let sum = 0xffffffff;
  for (const byte of b) {
    sum ^= byte << 24;
    for (let i = 0; i < 8; i++) sum = sum & 0x80000000 ? (sum << 1) ^ 0x04c11db7 : sum << 1;
  }
  return sum >>> 0;
}

/** The table that starts in this packet, without its checksum. Null when it goes on in the next one. */
function tableIn(packet: Buffer): { at: number; table: Buffer } | null {
  const start = 4 + (packet[3]! & 0x20 ? 1 + packet[4]! : 0);
  const at = start + 1 + (packet[start] ?? PACKET);
  if (at + 3 > PACKET) return null;
  const end = at + 3 + (packet.readUInt16BE(at + 1) & 0x0fff);
  return end <= PACKET && end - 4 > at ? { at, table: packet.subarray(at, end - 4) } : null;
}

/** Null when this is not a transport stream it fully understands, or has no sound. */
export function soundOnly(piece: Buffer): Buffer<ArrayBuffer> | null {
  if (piece.length === 0 || piece.length % PACKET !== 0) return null;
  const packets = Array.from({ length: piece.length / PACKET }, (_, i) => piece.subarray(i * PACKET, (i + 1) * PACKET));
  if (packets.some((p) => p[0] !== 0x47)) return null;
  const starting = (id: number) => packets.filter((p) => idAt(p, 1) === id && p[1]! & 0x40);

  const contents = starting(CONTENTS).map(tableIn)[0]?.table;
  if (!contents || contents.length < 12) return null;
  const listId = idAt(contents, 10), kept = new Set([CONTENTS, listId]);

  const lists = new Map<Buffer, Buffer>();
  for (const packet of starting(listId)) {
    const found = tableIn(packet);
    if (!found || found.table.length < 12) return null;
    const { at, table } = found, first = 12 + (table.readUInt16BE(10) & 0x0fff);
    const sounds: Buffer[] = [];
    for (let i = first; i + 5 <= table.length; ) {
      const size = 5 + (table.readUInt16BE(i + 3) & 0x0fff);
      if (SOUND.has(table[i]!)) { sounds.push(table.subarray(i, i + size)); kept.add(idAt(table, i + 1)); }
      i += size;
    }
    if (!sounds.length) return null;
    const list = Buffer.concat([table.subarray(0, first), ...sounds]);
    list.writeUInt16BE((list.readUInt16BE(1) & 0xf000) | (list.length + 4 - 3), 1);
    if (!kept.has(idAt(list, 8))) list.writeUInt16BE((list.readUInt16BE(8) & 0xe000) | NO_CLOCK, 8);
    const fresh = Buffer.alloc(PACKET, 0xff);
    packet.copy(fresh, 0, 0, at);
    list.copy(fresh, at);
    fresh.writeUInt32BE(checksum(list), at + list.length);
    lists.set(packet, fresh);
  }
  return lists.size ? Buffer.concat(packets.filter((p) => kept.has(idAt(p, 1))).map((p) => lists.get(p) ?? p)) : null;
}
