import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { writeZip } from "./zip";

/** Its name in the list of tokens, and how Zuke tells when a browser last reported. */
export const EXTENSION_TOKEN = "Browser extension";

/**
 * The browser extension, packed for one person. It already holds the address
 * of this server and a token, so there is nothing to set up in the browser.
 */
export async function packExtension({ origin, token, icon }: { origin: string; token: string; icon: (size: number) => Promise<Buffer> }): Promise<Buffer> {
  const folder = path.join(process.cwd(), "extension");
  const files: { name: string; data: Buffer }[] = await Promise.all((await readdir(folder)).sort().map(async (name) => ({ name, data: await readFile(path.join(folder, name)) })));
  const manifest = files.find((f) => f.name === "manifest.json")!;
  const contents = JSON.parse(manifest.data.toString()) as { host_permissions: string[] };
  const { protocol, hostname } = new URL(origin);
  // Part of what is agreed to on install, so the browser does not ask again.
  contents.host_permissions.push(`${protocol}//${hostname}/*`);
  manifest.data = Buffer.from(JSON.stringify(contents, null, 2));
  files.push({ name: "connection.json", data: Buffer.from(JSON.stringify({ origin, token })) });
  for (const size of [48, 128]) files.push({ name: `icon${size}.png`, data: await icon(size) });
  return writeZip(files.map((f) => ({ ...f, name: `zuke-extension/${f.name}` })));
}
