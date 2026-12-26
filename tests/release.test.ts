import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the button in the README names the version in package.json, which pnpm docker-button draws on it", () => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  assert.ok(readFileSync("docs/docker-hub/button.png").includes(`tEXtVersion\0${version}`, 0, "latin1"));
});

test("what Docker Hub shows fits there", () => {
  for (const page of ["zuke", "zuke-anki"]) assert.ok(readFileSync(`docs/docker-hub/${page}.md`).length <= 25_000);
  for (const [, , short] of readFileSync(".github/workflows/release.yml", "utf8").matchAll(/^ +page (\S+) "([^"]*)"/gm)) assert.ok(short!.length <= 100, short);
});
