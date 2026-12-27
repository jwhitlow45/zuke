import {
  createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual,
} from "node:crypto";

/** Passwords, tokens, and encryption of stored credentials. Standard library only. */

const DEV_SECRET = "development-only-secret-do-not-deploy";

/**
 * Encrypts Plex tokens, API keys, and TOTP secrets at rest. Production refuses
 * to start without a real one: with the fallback, a stolen database backup would
 * hand over every credential in it.
 */
export function appSecret(): string {
  const secret = process.env.APP_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("APP_SECRET must be set to at least 32 characters. Generate one with: openssl rand -hex 32");
  }
  return DEV_SECRET;
}

const cipherKey = () => Buffer.from(hkdfSync("sha256", appSecret(), "", "zuke stored credentials", 32));

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), body].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function decrypt(stored: string): string {
  const [version, iv, tag, body] = stored.split(".");
  if (version !== "v1" || !iv || !tag || body === undefined) throw new Error("Unreadable stored credential");
  const decipher = createDecipheriv("aes-256-gcm", cipherKey(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  try {
    return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("A stored credential could not be decrypted. Was APP_SECRET changed?");
  }
}

/** False for what was encrypted with another APP_SECRET. */
export function canDecrypt(stored: string): boolean {
  try {
    decrypt(stored);
    return true;
  } catch {
    return false;
  }
}

export const newToken = (prefix = "") => prefix + randomBytes(32).toString("base64url");

/** For random tokens only. They carry 256 bits, so a fast hash is safe. Passwords use scrypt below. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** What only a server with the same APP_SECRET can answer, for the desktop app to tell its own from another program on the same port. */
export const proofOf = (question: string, secret = appSecret()) => createHmac("sha256", Buffer.from(hkdfSync("sha256", secret, "", "zuke desktop server", 32))).update(question).digest("hex");

/** For codes short enough to write down. Somebody with a copy of the database could try all of them, but not without APP_SECRET. */
export const hashShortCode = (code: string) => createHmac("sha256", Buffer.from(hkdfSync("sha256", appSecret(), "", "zuke short codes", 32))).update(code).digest("hex");

const COST = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

const derive = (password: string, salt: Buffer, options: { N: number; r: number; p: number; maxmem: number }) =>
  new Promise<Buffer>((resolve, reject) =>
    // NFKC so a password typed with a different keyboard's composed accents still matches.
    scrypt(password.normalize("NFKC"), salt, 32, options, (err, key) => (err ? reject(err) : resolve(key))),
  );

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST);
  return `scrypt.${COST.N}.${COST.r}.${COST.p}.${salt.toString("base64url")}.${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, N, r, p, salt, key] = stored.split(".");
  if (scheme !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64url");
  const actual = await derive(password, Buffer.from(salt, "base64url"), {
    N: Number(N), r: Number(r), p: Number(p), maxmem: COST.maxmem,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
