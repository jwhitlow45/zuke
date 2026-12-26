import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";

test("the button in the README names the version in package.json, which pnpm docker-button draws on it", () => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  assert.ok(readFileSync("docs/docker-hub/button.png").includes(`tEXtVersion\0${version}`, 0, "latin1"));
});

test("what Docker Hub shows fits there", () => {
  for (const page of ["zuke", "zuke-anki"]) assert.ok(readFileSync(`docs/docker-hub/${page}.md`).length <= 25_000);
  for (const [, , short] of readFileSync(".github/workflows/release.yml", "utf8").matchAll(/^ +page (\S+) "([^"]*)"/gm)) assert.ok(short!.length <= 100, short);
});

test("what Firefox's store shows is about the version of the extension, and fits there", () => {
  const { version } = JSON.parse(readFileSync("extension/manifest.json", "utf8")) as { version: string };
  assert.equal(readFileSync("docs/firefox-store/notes.md", "utf8").split("\n")[0], version);
  const { summary, pictures } = JSON.parse(readFileSync("docs/firefox-store/page.json", "utf8")) as { summary: string; pictures: { file: string }[] };
  assert.ok(summary.length <= 250);
  for (const { file } of pictures) assert.ok(statSync(`docs/firefox-store/${file}`).size < 4 * 1024 * 1024, file);
});
