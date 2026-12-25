import { readFile } from "node:fs/promises";
import path from "node:path";
import { cache } from "react";

/** Names the build of Zuke that is running. Next gives every build a new one. An open page compares it with its own to hear of an update. */
export const version = cache(() => readFile(path.join(/* turbopackIgnore: true */ process.cwd(), ".next", "BUILD_ID"), "utf8").then((id) => id.trim(), () => "development"));
