import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";

test("every page says which one it is, which a screen reader announces after a tap on the menu", () => {
  // The first address only leads on to the page somebody starts with.
  const pages = globSync("app/**/page.tsx").filter((page) => page !== "app/page.tsx");
  assert.ok(pages.length > 10);
  for (const page of pages) assert.match(readFileSync(page, "utf8"), /export (const|function|async function) (metadata|generateMetadata)\b/, `${page} has no title`);
});
