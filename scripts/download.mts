import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** Sites are out of breath now and then, and say so with a 503 that is over a moment later. */
export async function download(address: string): Promise<Buffer> {
  for (let left = 4; ; left--) {
    const reply = await fetch(address).catch((err: Error) => err);
    if (!(reply instanceof Error) && reply.ok) return Buffer.from(await reply.arrayBuffer());
    if (left === 0) throw new Error(`${address}: ${reply instanceof Error ? reply.message : `status ${reply.status}`}`);
    await new Promise((resolve) => setTimeout(resolve, (5 - left) * 5000));
  }
}

const sum = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Has the file at the address in a place here, from an earlier run when it is still there. Nothing is used that is not exactly the one named. */
export async function obtain(address: string, sha256: string, file: string): Promise<string> {
  if (existsSync(file) && sum(await readFile(file)) === sha256) return file;
  const bytes = await download(address);
  if (sum(bytes) !== sha256) throw new Error(`${address} is not the file that was asked for.`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
  return file;
}
