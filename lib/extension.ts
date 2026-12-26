import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { writeZip } from "./zip";

/** Its name in the list of tokens, and how Zuke tells when a browser last reported. */
export const EXTENSION_TOKEN = "Browser extension";

/** What a download knows about whom it is for. */
export type Recipient = { browser: "chrome"; origin: string; token: string } | { browser: "firefox"; id: string } | { browser: "chrome-store" };

type Manifest = { host_permissions: string[]; action: object; background: object; minimum_chrome_version?: string };

/**
 * The browser extension, packed for one person. For Chrome it already holds the
 * address of this server and a token, so there is nothing to set up. Firefox
 * keeps only what Mozilla has signed, and neither of those is Mozilla's to see,
 * so there it is connected with a click instead. The one for the Chrome Web
 * Store is connected the same way, because it is the same file for everybody.
 */
export async function packExtension(to: Recipient, icon: (size: number) => Promise<Buffer>): Promise<Buffer> {
  const folder = path.join(process.cwd(), "extension");
  const files = new Map<string, Buffer>(await Promise.all((await readdir(folder)).sort().map(async (name) => [name, await readFile(path.join(folder, name))] as const)));
  const manifest = JSON.parse(files.get("manifest.json")!.toString()) as Manifest;
  if (to.browser === "chrome") {
    const { protocol, hostname } = new URL(to.origin);
    // Part of what is agreed to on install, so the browser does not ask again.
    manifest.host_permissions.push(`${protocol}//${hostname}/*`);
    files.set("connection.json", Buffer.from(JSON.stringify({ origin: to.origin, token: to.token })));
  } else if (to.browser === "firefox") {
    forFirefox(manifest, to.id);
  }
  files.set("manifest.json", Buffer.from(JSON.stringify(manifest, null, 2)));
  for (const size of [48, 128]) files.set(`icon${size}.png`, await icon(size));
  // Chrome loads an unzipped folder. The stores want the files at the top of the zip.
  const inside = to.browser === "chrome" ? "zuke-extension/" : "";
  return writeZip([...files].map(([name, data]) => ({ name: inside + name, data })));
}

/** An id belongs to the first Mozilla account that has it signed, so everybody needs one, and it has to stay the same for updates. */
export const firefoxId = (userId: string) => `zuke-${createHash("sha256").update(`firefox ${userId}`).digest("hex").slice(0, 16)}@zuke`;

function forFirefox(manifest: Manifest, id: string): void {
  delete manifest.minimum_chrome_version;
  manifest.background = { scripts: ["connection.js", "background.js"] };
  // Otherwise the icon hides in a menu.
  manifest.action = { ...manifest.action, default_area: "navbar" };
  Object.assign(manifest, {
    // Firefox would otherwise turn every http address into https, and a Zuke at home often has only the first.
    content_security_policy: { extension_pages: "script-src 'self'" },
    browser_specific_settings: {
      gecko: {
        id,
        // The first version that shows what an extension sends when it is installed.
        strict_min_version: "140.0",
        data_collection_permissions: { required: ["browsingActivity", "websiteContent"] },
      },
      gecko_android: { strict_min_version: "142.0" },
    },
  });
}
