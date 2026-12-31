/** The parts of a video, as its file or its media server knows them. */

export type Chapter = { title: string; start: number };
/** An intro or credits that a media server found by itself. */
export type Marked = { kind: "intro" | "credits"; start: number; /** Left out where it lasts until the end. */ end?: number };

/** Two that are closer than this, in seconds, are a slip of whoever cut the file. */
const LEAST = 1;
/** What a server finds is less exact, so a moment before the intro is part of it. */
const LEAST_FOUND = 3;
/** What many files name a chapter by: the time it starts at, which stands beside it already. */
const A_TIME = /^\d+:\d{2}(:\d{2})?([.,]\d+)?$/;
/** In any language, since a server names its own in the one it is set to. */
const A_NUMBER = /^\D+\d+$/;

/** One every few minutes is what Jellyfin and Emby make up for a file that has none. */
function isMadeUp(chapters: Chapter[]): boolean {
  const apart = chapters.slice(1).map((c, i) => c.start - chapters[i]!.start), [far = 0] = apart;
  // Two have nothing to be as far apart as, so they are told by the full minutes that nobody cuts a film to.
  const regular = apart.length === 1 ? chapters[0]!.start === 0 && far % 60 === 0 : apart.every((other) => Math.abs(other - far) < 0.1);
  return apart.length > 0 && regular && chapters.every((c) => A_NUMBER.test(c.title));
}

/** What a file has, in order and from the very start. Only one is the whole video, which leaves nothing to choose. */
export function chaptersOf(found: { title?: string | null; start: number }[], seconds: number | null, least = LEAST): Chapter[] {
  const inside = found.filter((c) => c.start >= 0 && c.start < (seconds ?? Infinity) - least).sort((a, b) => a.start - b.start);
  const chapters = inside.filter((c, i) => (inside[i + 1]?.start ?? Infinity) - c.start >= least).map(({ title, start }, i) => {
    const name = title?.trim();
    return { title: name && !A_TIME.test(name) ? name : `Chapter ${i + 1}`, start };
  });
  if (!chapters[0] || isMadeUp(chapters)) return [];
  if (chapters[0].start < least) chapters[0].start = 0;
  else chapters.unshift({ title: "Start", start: 0 });
  return chapters.length > 1 ? chapters : [];
}

const NAMES = { intro: ["Intro", "After the intro"], credits: ["Credits", "After the credits"] } as const;
/** For a file without chapters, around what its server found. */
export const chaptersAround = (marked: Marked[], seconds: number | null) =>
  chaptersOf(marked.flatMap(({ kind, start, end }) => [{ title: NAMES[kind][0], start }, ...(end === undefined ? [] : [{ title: NAMES[kind][1], start: end }])]), seconds, LEAST_FOUND);

/** What the file has, and without that what its server found. */
export function chaptersIn(own: Parameters<typeof chaptersOf>[0], marked: Marked[], seconds: number | null): Chapter[] {
  const chapters = chaptersOf(own, seconds);
  return chapters.length ? chapters : chaptersAround(marked, seconds);
}

/** The place in the list of the one that a moment is in. */
export const chapterAt = (chapters: Chapter[], now: number) => Math.max(0, chapters.findLastIndex((c) => c.start <= now));
