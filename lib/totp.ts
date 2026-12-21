import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Time based one time passwords (RFC 6238) with the defaults every authenticator app expects. */

const STEP_SECONDS = 30;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const out: number[] = [];
  let bits = 0, value = 0;
  for (const char of text.toUpperCase().replace(/[\s=]/g, "")) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new Error("Not base32");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

export function totpAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

/**
 * The time step a code belongs to, or null. One step either side is accepted
 * because phone clocks drift. The caller stores the step and passes it back as
 * `after`, which is what makes a code single use.
 */
export function matchTotp(secret: string, code: string, after: number, now = Date.now()): number | null {
  const digits = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(digits)) return null;
  let match: number | null = null;
  for (const step of [-1, 0, 1].map((d) => currentStep(now) + d)) {
    if (timingSafeEqual(Buffer.from(totpAt(secret, step)), Buffer.from(digits)) && step > after) match = step;
  }
  return match;
}

export const otpauthUrl = (secret: string, username: string) =>
  `otpauth://totp/${encodeURIComponent(`Zuke:${username}`)}?secret=${secret}&issuer=Zuke`;
