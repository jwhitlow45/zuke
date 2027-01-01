import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** What some tests need beside Zuke's own code. Without it they are skipped. */

/** Why a test that runs ffmpeg is skipped, and false where it is not. */
export const withoutFfmpeg = spawnSync("ffmpeg", ["-version"]).status !== 0 && "ffmpeg is not installed here";

/** The thread that reads text in pictures, as `pnpm build:ocr` makes it. */
export const thread = path.join(import.meta.dirname, "../dist/ocr/thread.mjs");
export const withoutThread = !existsSync(thread) && "dist/ocr is not built";

export const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, "fixtures", name));
