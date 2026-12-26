import { inPieces, lettersIn, type BookLine } from "./bookText";
import { Effort } from "./effort";
import { InvalidInput } from "./entries";
import { languageOfScript, normalizeLanguage } from "./languages";
import { readMarkup, textIn, tokens, type Marked, type Tag } from "./markup";
import { decodeSubtitles } from "./subtitles";

/** What Zuke keeps of any book, whatever file it came in. */
export type Chapter = { title: string | null; lines: BookLine[] };
export type Book = {
  title: string; series: string | null; author: string | null; language: string | null; chapters: Chapter[];
  /** The number of a picture. */
  cover: number | null;
  /** For a manga: the pictures that are its pages, in order. */
  pages?: number[];
};

/** The files in a book by name. Both ways to one keep to the limits, whatever the file says about itself. */
export type Files = {
  names: string[];
  bytes: (name: string) => Buffer;
  /** Keeps a picture and gives its number, or null for what is no picture Zuke shows. The same one twice is kept once. */
  picture: (name: string) => Promise<number | null>;
};

export const LOCKED = "This book is locked with DRM, so Zuke cannot open it. Books without DRM work.";
const BROKEN = "This EPUB is damaged, or has nothing in it to read.";

/** An address inside a book, from the folder of the file it stands in. Only ever compared with the names in the zip. */
export function inside(folder: string, address: string): string {
  const [file = ""] = address.split("#");
  let name = file;
  try { name = decodeURIComponent(file); } catch { /* A % that means itself. */ }
  const parts: string[] = [];
  for (const part of `${folder}/${name}`.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}
const folderOf = (name: string) => name.slice(0, Math.max(0, name.lastIndexOf("/")));

/** Shuffled fonts are no lock. Everything else that is encrypted is. */
const FONTS_ONLY = ["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"];

type Entry = { title: string; file: string; id: string };
const MOST_LISTED = 5000;

/** The table of contents, from the list of EPUB 3 or the one older readers use. */
async function contentsOf(markup: string, folder: string, effort: Effort): Promise<Entry[]> {
  const found: Entry[] = [];
  let toc = !/<(?:\w+:)?nav\b/i.test(markup), label: string | null = null, link: string | null = null, kana = false;
  const add = (address: string, title: string) => {
    const name = title.replace(/\s+/g, " ").trim();
    if (name && found.length < MOST_LISTED) found.push({ title: name.slice(0, 200), file: inside(folder, address), id: address.split("#")[1] ?? "" });
  };
  for (const token of tokens(markup, effort)) {
    if (effort.isDue) await effort.rest();
    if (typeof token === "string") { if (label !== null && !kana) label += token; continue; }
    const { name, closes, attributes } = token;
    if (name === "nav") toc = !closes && (attributes["epub:type"] ?? "toc") === "toc";
    if (!toc) continue;
    if (name === "rt" || name === "rp") kana = !closes;
    if (name === "a") {
      if (!closes) { label = ""; link = attributes.href ?? null; }
      else if (link !== null) { add(link, label ?? ""); label = link = null; }
    } else if (name === "text") {
      // In an NCX the name comes first, and the address after it.
      if (!closes) label = "";
    } else if (name === "content" && attributes.src && label !== null) { add(attributes.src, label); label = null; }
  }
  return found;
}

/** The opening tags of these names, in order. */
async function tagsIn(markup: string, names: string[], effort: Effort): Promise<Tag[]> {
  const found: Tag[] = [];
  for (const token of tokens(markup, effort)) {
    if (effort.isDue) await effort.rest();
    if (typeof token === "string" || token.closes || !names.includes(token.name)) continue;
    effort.keep();
    found.push(token);
  }
  return found;
}

export async function readEpub(files: Files, name: string): Promise<Book> {
  const effort = new Effort();
  const has = new Set(files.names);
  const read = (file: string, language?: string | null) => decodeSubtitles(files.bytes(file), language).replace(/^\uFEFF/, "");
  if (has.has("META-INF/encryption.xml")) {
    const ways = await tagsIn(read("META-INF/encryption.xml"), ["encryptionmethod"], effort);
    if (ways.some((t) => !FONTS_ONLY.includes(t.attributes.algorithm ?? ""))) throw new InvalidInput(LOCKED);
  }
  if (["META-INF/rights.xml", "META-INF/sinf.xml", "META-INF/license.lcpl"].some((f) => has.has(f))) throw new InvalidInput(LOCKED);

  const root = has.has("META-INF/container.xml") && (await tagsIn(read("META-INF/container.xml"), ["rootfile"], effort))[0]?.attributes["full-path"];
  const packed = root && has.has(root) ? root : files.names.find((n) => n.toLowerCase().endsWith(".opf"));
  if (!packed) throw new InvalidInput(BROKEN);
  const opf = read(packed), folder = folderOf(packed);
  const tags = await tagsIn(opf, ["item", "itemref", "spine", "meta"], effort);
  const items = new Map(tags.filter((t) => t.name === "item" && t.attributes.href).map((t) => [t.attributes.id ?? "", { file: inside(folder, t.attributes.href!), type: t.attributes["media-type"] ?? "", properties: (t.attributes.properties ?? "").split(/\s+/) }]));
  const once = new Set(files.names);
  const spine = tags.filter((t) => t.name === "itemref" && t.attributes.linear !== "no").flatMap((t) => items.get(t.attributes.idref ?? "") ?? []).filter((i) => once.delete(i.file));

  const guide = [...items.values()].find((i) => i.properties.includes("nav")) ?? items.get(tags.find((t) => t.name === "spine")?.attributes.toc ?? "") ?? [...items.values()].find((i) => i.type === "application/x-dtbncx+xml");
  const contents = guide && has.has(guide.file) ? await contentsOf(read(guide.file), folderOf(guide.file), effort) : [];

  const stated = normalizeLanguage(textIn(opf, "language", effort));
  const pages: (Marked & { file: string })[] = [];
  for (const { file, type } of spine) {
    // A page can also be a picture on its own.
    pages.push(type.startsWith("image/") && !type.includes("svg") ? { file, lines: [{ text: "", src: `/${file}` }], ids: new Map() } : { file, ...(await readMarkup(read(file, stated), effort)) });
  }

  /** Which chapter begins at which line of which page. Without a table of contents, each page is one. */
  const starts = new Map<string, Map<number, string | null>>();
  const shownFiles = new Set(pages.map((p) => p.file)), listed = contents.filter((c) => shownFiles.has(c.file)), listedIn = Map.groupBy(listed, (c) => c.file);
  for (const { file, lines, ids } of pages) {
    const here = new Map<number, string | null>();
    // Where a part and its first chapter begin at once, the chapter comes last and gives the name.
    for (const c of listedIn.get(file) ?? []) here.set(Math.min(c.id ? (ids.get(c.id) ?? 0) : 0, lines.length), c.title);
    if (listed.length < 2 && !here.size) here.set(0, null);
    starts.set(file, here);
  }

  const chapters: Chapter[] = [];
  for (const { file, lines } of pages) {
    const base = folderOf(file), here = starts.get(file)!;
    for (const [i, { src, ...line }] of lines.entries()) {
      if (here.has(i) || !chapters.length) chapters.push({ title: here.get(i) ?? null, lines: [] });
      if (src === undefined) { chapters.at(-1)!.lines.push(...inPieces(line)); continue; }
      const picture = await files.picture(src.startsWith("/") ? src.slice(1) : inside(base, src));
      if (picture !== null) chapters.at(-1)!.lines.push({ ...line, picture });
    }
    // One that begins where its page ends, such as for a page with nothing Zuke shows.
    if (here.has(lines.length) && lines.length) chapters.push({ title: here.get(lines.length)!, lines: [] });
  }

  const coverId = tags.find((t) => t.name === "meta" && t.attributes.name === "cover")?.attributes.content;
  const coverFile = [...items.values()].find((i) => i.properties.includes("cover-image"))?.file ?? (coverId ? items.get(coverId)?.file : undefined);
  const cover = coverFile && has.has(coverFile) ? await files.picture(coverFile) : null;

  const kept = tidyChapters(chapters);
  if (listed.length > 1 && kept[0]) kept[0].title ??= "Opening\u00a0pages";
  const all = kept.flatMap((c) => c.lines), text = all.map((l) => l.text).join("\n"), letters = all.reduce((sum, l) => sum + lettersIn(l.text), 0);
  const shown = [...new Set(all.flatMap((l) => l.picture ?? []))];
  if (!letters && !shown.length) throw new InvalidInput(BROKEN);
  const title = textIn(opf, "title", effort) ?? name;
  const book = { title, series: null, author: textIn(opf, "creator", effort), language: languageOfScript(text) ?? stated ?? languageOfScript(title), cover: cover ?? shown[0] ?? null };
  // A comic as an EPUB is one picture after another, with hardly a word between them.
  return shown.length >= 8 && letters < shown.length * 12 ? { ...book, chapters: [{ title: null, lines: [] }], pages: shown } : { ...book, chapters: kept };
}

/** Drops what has nothing in it, and names a chapter by its heading where the contents do not. */
export function tidyChapters(chapters: Chapter[]): Chapter[] {
  const everywhere = chapters.flatMap((c) => c.lines);
  // Room between every two lines says nothing.
  const spaced = everywhere.filter((l) => l.gap).length > everywhere.length / 2;
  return chapters.filter((c) => c.lines.length > 0).map((c) => ({
    title: c.title ?? c.lines.find((l) => l.heading)?.text.slice(0, 200) ?? null,
    lines: spaced ? c.lines.map(({ gap: _, ...l }) => l) : c.lines,
  }));
}
