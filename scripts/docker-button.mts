/** Draws the README's button with the version in package.json. It needs Chrome, and its font comes from Google. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";

const root = join(import.meta.dirname, "..");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const folder = mkdtempSync(join(tmpdir(), "zuke-button-"));
try {
  const drawn = join(folder, "button.png");
  execFileSync(chrome, [
    "--headless", `--user-data-dir=${folder}`, `--screenshot=${drawn}`, "--window-size=362,82", "--force-device-scale-factor=3", "--default-background-color=00000000", "--hide-scrollbars", "--virtual-time-budget=10000",
    `file://${join(root, "docs/docker-hub/button.html")}#v${version}`,
  ], { stdio: "ignore", timeout: 60_000 });
  // The version once more as text inside the file, for the test that finds a button from the release before.
  const png = readFileSync(drawn), text = Buffer.from(`tEXtVersion\0${version}`, "latin1"), length = Buffer.alloc(4), sum = Buffer.alloc(4), END = 12;
  length.writeUInt32BE(text.length - 4);
  sum.writeUInt32BE(crc32(text));
  writeFileSync(join(root, "docs/docker-hub/button.png"), Buffer.concat([png.subarray(0, -END), length, text, sum, png.subarray(-END)]));
} finally {
  rmSync(folder, { recursive: true, force: true });
}
