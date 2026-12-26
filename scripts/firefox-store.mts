/**
 * Sends the browser extension to Mozilla's store: the version its manifest
 * names, and what docs/firefox-store says about it. The tag extension-v1.9 runs
 * this on GitHub, where the key for the store is.
 */
import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { iconPng } from "../components/vesselIcon";
import { packExtension } from "../lib/extension";

type Page = { summary: string; reviewers: string; pictures: { file: string; caption: string }[] };
type Upload = { uuid: string; processed: boolean; valid: boolean; validation: { messages?: { type: string; message: string; file?: string }[] } | null };
type Preview = { id: number };

const { FIREFOX_ADDON_ID: id = "", AMO_ISSUER: issuer = "", AMO_SECRET: secret = "", AMO_URL = "https://addons.mozilla.org", AMO_WAIT_MS = "3000" } = process.env;
const FOLDER = join(import.meta.dirname, "../docs/firefox-store");
const PATIENCE = 60_000;
/** Mozilla looks through a file in seconds, or in minutes when many are waiting. */
const LOOKS = 200;

const inBase64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** Good for one request. */
function token(): string {
  const now = Math.floor(Date.now() / 1000), said = `${inBase64({ alg: "HS256", typ: "JWT" })}.${inBase64({ iss: issuer, jti: randomUUID(), iat: now, exp: now + 120 })}`;
  return `${said}.${createHmac("sha256", secret).update(said).digest("base64url")}`;
}

async function ask<T>(method: string, path: string, body?: object): Promise<T> {
  const form = body instanceof FormData, headers = new Headers({ Authorization: `JWT ${token()}` });
  if (body && !form) headers.set("Content-Type", "application/json");
  const res = await fetch(`${AMO_URL}/api/v5/addons/${path}`, { method, body: form ? body : body && JSON.stringify(body), headers, signal: AbortSignal.timeout(PATIENCE) });
  const said = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${said.slice(0, 500)}`);
  return (said ? JSON.parse(said) : null) as T;
}

const asForm = (fields: Record<string, string | File>) => {
  const all = new FormData();
  for (const [name, value] of Object.entries(fields)) all.set(name, value);
  return all;
};

async function upload(zip: Buffer): Promise<string> {
  let file = await ask<Upload>("POST", "upload/", asForm({ channel: "listed", upload: new File([new Uint8Array(zip)], "zuke.zip", { type: "application/zip" }) }));
  for (let i = 0; !file.processed; i++) {
    if (i === LOOKS) throw new Error("Mozilla has not looked through the file yet. Nothing was published.");
    await wait(Number(AMO_WAIT_MS));
    file = await ask<Upload>("GET", `upload/${file.uuid}/`);
  }
  for (const m of file.validation?.messages ?? []) console.log(`${m.type}: ${m.message}${m.file ? ` (${m.file})` : ""}`);
  if (!file.valid) throw new Error("Mozilla refuses the file.");
  return file.uuid;
}

/** The new ones come first, so that the page is never without any. */
async function showPictures(addon: string, pictures: Page["pictures"]) {
  const { previews: old } = await ask<{ previews: Preview[] }>("GET", addon);
  for (const [position, { file, caption }] of pictures.entries()) {
    const image = new File([new Uint8Array(await readFile(join(FOLDER, file)))], file, { type: "image/jpeg" });
    const made = await ask<Preview>("POST", `${addon}previews/`, asForm({ image }));
    await ask("PATCH", `${addon}previews/${made.id}/`, { caption: { "en-US": caption }, position });
  }
  for (const { id } of old) await ask("DELETE", `${addon}previews/${id}/`);
}

async function main() {
  if (!id || !issuer || !secret) throw new Error("FIREFOX_ADDON_ID, AMO_ISSUER, and AMO_SECRET are needed.");
  const [page, description, notes] = await Promise.all(["page.json", "description.md", "notes.md"].map((name) => readFile(join(FOLDER, name), "utf8")));
  const { summary, reviewers, pictures } = JSON.parse(page!) as Page, addon = `addon/${encodeURIComponent(id)}/`;
  const zip = await packExtension({ browser: "firefox", id }, async (size) => Buffer.from(await (await iconPng("jar", "tab", size)).arrayBuffer()));
  const file = await upload(zip);
  await ask("PATCH", addon, { summary: { "en-US": summary }, description: { "en-US": description!.trim() } });
  await showPictures(addon, pictures);
  console.log("The page in the store is up to date.");
  // Last, since it works only once for a version, and everything before it can be repeated. The first line of the notes is the version they are about.
  const { version } = await ask<{ version: string }>("POST", `${addon}versions/`, { upload: file, release_notes: { "en-US": notes!.split("\n").slice(1).join("\n").trim() }, approval_notes: reviewers });
  console.log(`Version ${version} waits for Mozilla.`);
}

void main();
