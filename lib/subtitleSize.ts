/** How large subtitles are: a share of the picture's height in percent, and the pixels they are never smaller than on a small one. */
export const SUBTITLE_SIZES = [
  { name: "Smallest", share: 2.7, least: 11 },
  { name: "Smaller", share: 3.5, least: 13 },
  { name: "Small", share: 4.4, least: 15 },
  { name: "Medium", share: 5.6, least: 17 },
  { name: "Large", share: 7.2, least: 20 },
] as const;

const MEDIUM = 3;
/** What was kept while there were only three sizes was their number. */
const FIRST_THREE = ["0", "1", "2"];

/** Which size a device has kept, by its share, so more sizes can come without another one taking its place. */
export function keptSize(kept: string | null): number {
  const at = FIRST_THREE.includes(kept ?? "") ? Number(kept) + 2 : SUBTITLE_SIZES.findIndex((s) => String(s.share) === kept);
  return at < 0 ? MEDIUM : at;
}
