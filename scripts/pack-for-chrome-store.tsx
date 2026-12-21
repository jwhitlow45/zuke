import { mkdir, writeFile } from "node:fs/promises";
import { ImageResponse } from "next/og";
import { iconPng, iconSvg } from "../components/vesselIcon";
import { packExtension } from "../lib/extension";

/**
 * Writes the zip to upload to the Chrome Web Store. The download inside Zuke
 * must never go there, because it holds a person's address and token.
 */
const FILE = "dist/zuke-chrome-store.zip";

const bytes = async (picture: Response) => Buffer.from(await picture.arrayBuffer());

/** The store wants an empty edge around its largest icon, and shows it at that size itself. */
async function storeIcon(): Promise<Response> {
  const src = `data:image/svg+xml;base64,${Buffer.from(await iconSvg("jar", "tab")).toString("base64")}`;
  return new ImageResponse(<div style={{ display: "flex", padding: 16 }}><img alt="" width={96} height={96} src={src} /></div>, { width: 128, height: 128 });
}

async function main() {
  const zip = await packExtension({ browser: "chrome-store" }, async (size) => bytes(size === 128 ? await storeIcon() : await iconPng("jar", "tab", size)));
  await mkdir("dist", { recursive: true });
  await writeFile(FILE, zip);
  console.log(FILE);
}

void main();
