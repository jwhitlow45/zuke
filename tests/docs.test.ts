import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { test } from "node:test";

const PAGES = globSync(["*.md", "docs/**/*.md"]);
const ON_GITHUB = "https://github.com/jwhitlow45/zuke/blob/main/";
const read = (file: string) => readFileSync(file, "utf8");
/** The way GitHub makes an anchor from a heading. */
const anchors = (page: string) => [...read(page).replace(/^```.*?^```/gms, "").matchAll(/^#+ (.+)$/gm)].map(([, title]) => title!.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, "").replaceAll(" ", "-"));

function check(link: string, from: string, folder: string) {
  const [path, anchor] = link.split("#"), file = path ? normalize(join(folder, decodeURI(path))) : from;
  assert.ok(existsSync(file), `${from} links to ${link}`);
  if (anchor) assert.ok(anchors(file).includes(anchor), `${from} links to ${link}`);
}

test("links between the pages of the documentation lead somewhere", () => {
  for (const page of PAGES) for (const [, a, b] of read(page).matchAll(/\]\(([^)\s]+)\)|(?:href|src)="([^"]+)"/g)) if (!/^https?:/.test(a ?? b!)) check(a ?? b!, page, dirname(page));
});

test("links to the documentation from the app, the settings, and Docker Hub lead somewhere", () => {
  const files = [...PAGES, ...globSync(["components/**/*.tsx", "extension/*", "lib/**/*.ts"]), "docker-compose.yml", ".env.example"];
  const links = files.flatMap((file) => read(file).split(ON_GITHUB).slice(1).map((rest) => ({ file, link: /^[\w./#-]+/.exec(rest)![0] })));
  assert.ok(links.length > 5);
  for (const { file, link } of links) check(link, file, ".");
});

test("the guide to self-hosting explains every setting", () => {
  const guide = read("docs/self-hosting.md");
  for (const [, name] of read(".env.example").matchAll(/^([A-Z_]+)=/gm)) assert.ok(guide.includes(name!.startsWith("OIDC_") ? "`OIDC_…`" : `| \`${name}\` |`), name);
});
