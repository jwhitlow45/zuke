/** Makes the installers for the computer this runs on, in out/dist, from what bundle.mts put together. With --dir only the app itself, without installers. With --next the same under a higher version in out/next, to try an update with. */
import { build } from "electron-builder";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const desktop = path.join(import.meta.dirname, ".."), bundle = path.join(desktop, "bundle");
const next = process.argv.includes("--next"), out = path.join(desktop, "out", next ? "next" : "dist");
const version = next ? "99.0.0" : (JSON.parse(readFileSync(path.join(desktop, "../package.json"), "utf8")) as { version: string }).version;
process.chdir(desktop);
const made = await build({
  projectDir: desktop, publish: "never", dir: process.argv.includes("--dir"),
  config: {
    extends: "electron-builder.yml", extraMetadata: { version }, directories: { output: out },
    // electron-builder leaves out a node_modules that is not named itself.
    extraResources: [{ from: "bundle/server", to: "server" }, { from: "bundle/server/node_modules", to: "server/node_modules" }],
  },
});

const unpacked = readdirSync(out).find((name) => /^mac|-unpacked$/.test(name) && (!name.startsWith("mac") || existsSync(path.join(out, name, "Zuke.app"))))!;
const packed = path.join(out, unpacked, process.platform === "darwin" ? "Zuke.app/Contents/Resources" : "resources");
const files = (folder: string) => readdirSync(folder, { withFileTypes: true, recursive: true }).filter((e) => !e.isDirectory() && e.name !== ".gitkeep").map((e) => path.relative(folder, path.join(e.parentPath, e.name)));
const lost = files(bundle).filter((file) => !existsSync(path.join(packed, file)));
if (lost.length > 0) throw new Error(`${lost.length} files did not make it into the app, such as ${lost.slice(0, 5).join(", ")}`);
for (const file of made) console.log(path.relative(desktop, file));
