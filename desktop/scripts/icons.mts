/** Draws the pictures in `icons` from docs/icon.svg, with Chrome. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const icons = path.join(import.meta.dirname, "..", "icons");
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const tile = readFileSync(path.join(import.meta.dirname, "../../docs/icon.svg"), "utf8");

/** macOS draws the picture for its menu bar in black or white by itself, and only asks where to. */
const JAR = "M26 68V74C26 80 14 82 14 94V180Q14 202 36 202H124Q146 202 146 180V94C146 82 134 80 134 74V68Z";
const template = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-14 28 188 188"><clipPath id="jar"><path d="${JAR}"/></clipPath>
<rect y="124" width="160" height="90" clip-path="url(#jar)"/><path d="${JAR}" fill="none" stroke="#000" stroke-width="13" stroke-linejoin="round"/><rect x="16" y="38" width="128" height="30" rx="9"/></svg>`;

const folder = mkdtempSync(path.join(tmpdir(), "zuke-icons-"));
/** `body` is how much of the square the drawing takes. Apple leaves room around the icons in the Dock. */
function draw(name: string, svg: string, size: number, body = 1) {
  const page = path.join(folder, `${name}.html`);
  writeFileSync(page, `<style>body{margin:0;width:${size}px;height:${size}px;display:grid;place-items:center}svg{display:block;width:${size * body}px;height:${size * body}px}</style>${svg}`);
  // Chrome does not make a window as small as these.
  execFileSync(chrome, ["--headless", `--user-data-dir=${folder}`, `--screenshot=${path.join(icons, `${name}.png`)}`, `--window-size=${size},${size}`, "--force-device-scale-factor=1", "--default-background-color=00000000", "--hide-scrollbars", `file://${page}`], { stdio: "ignore", timeout: 60_000 });
}
try {
  draw("icon", tile, 1024);
  draw("icon-macos", tile, 1024, 824 / 1024);
  draw("tray", tile, 16);
  draw("tray@2x", tile, 32);
  draw("trayTemplate", template, 18);
  draw("trayTemplate@2x", template, 36);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
