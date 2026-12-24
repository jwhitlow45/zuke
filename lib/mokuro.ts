import type { BookLine } from "./bookText";
import { InvalidInput } from "./entries";
import { languageOfScript } from "./languages";

/**
 * The text of a manga as Mokuro reads it off the pictures.
 *
 * A .mokuro file, as version 0.2.5 writes it, is JSON: `title`, `volume`, and
 * `pages`, each with `img_path`, `img_width`, `img_height`, and `blocks`, one for
 * each bubble, each with `box` in pixels, `vertical`, and its `lines` of text.
 */

export type MokuroPage = { picture: string; bubbles: (Pick<BookLine, "text" | "upright"> & { box: [number, number, number, number] })[] };
export type Mokuro = { title: string | null; volume: string | null; pages: MokuroPage[] };

const MOST_PAGES = 3000, MOST_BUBBLES = 200;
const share = (value: unknown, of: number) => Math.round(Math.min(1, Math.max(0, Number(value) / of)) * 10_000) / 10_000;
const named = (value: unknown) => (typeof value === "string" && value.trim() ? value.replaceAll("\0", "").trim().slice(0, 200) : null);

export function readMokuro(file: string): Mokuro {
  let data: { title?: unknown; volume?: unknown; pages?: unknown };
  try {
    data = JSON.parse(file) as typeof data;
  } catch {
    throw new InvalidInput("The Mokuro file is damaged.");
  }
  if (!Array.isArray(data?.pages)) throw new InvalidInput("The Mokuro file is damaged.");
  const pages = (data.pages as Record<string, unknown>[]).slice(0, MOST_PAGES).map((p): MokuroPage => {
    const [width, height] = [Number(p?.img_width), Number(p?.img_height)];
    const blocks = Array.isArray(p?.blocks) && width > 0 && height > 0 ? (p.blocks as Record<string, unknown>[]).slice(0, MOST_BUBBLES) : [];
    return {
      picture: String(p?.img_path ?? "").replaceAll("\\", "/"),
      bubbles: blocks.flatMap((b) => {
        const box = Array.isArray(b?.box) ? b.box : [], lines = Array.isArray(b?.lines) ? b.lines : [];
        const rows = lines.filter((l) => typeof l === "string") as string[];
        // A word runs on from one row of a bubble to the next, except in languages with spaces.
        const joined = rows.join(languageOfScript(rows.join("")) === "ja" || !/[a-z]/i.test(rows.join("")) ? "" : " ");
        const text = joined.replace(/[\u0000-\u001f]/g, "").replace(/[．.]{2,}|・{3,}/g, "…").trim().slice(0, 400);
        const place: [number, number, number, number] = [share(box[0], width), share(box[1], height), share(box[2], width), share(box[3], height)];
        return text && place.every(Number.isFinite) && place[2] > place[0] && place[3] > place[1] ? [{ text, box: place, ...(b.vertical === true && { upright: true as const }) }] : [];
      }),
    };
  });
  return { title: named(data.title), volume: named(data.volume), pages };
}

const bare = (name: string) => name.normalize("NFC").toLowerCase().replace(/\.[a-z0-9]{2,5}$/, "");
const last = (name: string) => name.slice(name.lastIndexOf("/") + 1);

/**
 * The bubbles as lines, in the order they are read. `names` are the pictures of
 * the manga in order. Mokuro may have seen the pictures in another folder, or
 * before they were converted to another kind of file.
 */
export function bubbleLines(mokuro: Mokuro, names: string[]): BookLine[] {
  const byPath = new Map(names.map((n, i) => [bare(n), i])), byName = new Map(names.map((n, i) => [bare(last(n)), i]));
  // Two chapters can each have a 001.jpg, and then only the folder tells them apart.
  const unique = byName.size === names.length;
  const pageOf = ({ picture }: MokuroPage, i: number) => {
    const path = bare(picture);
    const same = byPath.get(path) ?? [...byPath].find(([n]) => n.endsWith(`/${path}`))?.[1] ?? (unique ? byName.get(last(path)) : undefined);
    return same ?? (mokuro.pages.length === names.length ? i : undefined);
  };
  return mokuro.pages
    .flatMap((p, i) => { const page = pageOf(p, i); return page === undefined ? [] : [{ page, bubbles: p.bubbles }]; })
    .sort((a, b) => a.page - b.page)
    .flatMap(({ page, bubbles }) => bubbles.map((b): BookLine => ({ ...b, page })));
}
