/** How sharp a video from a media server is, by the lines of its picture. */

/** What a server can be asked to convert to, and at most how much of it, in kbit/s. With less than 6640, 3008, 1398, and 832, Plex sends a smaller picture than it was asked for. */
const RATES = { 1080: 8000, 720: 4000, 480: 1500, 360: 1000 } as const;
type Lines = keyof typeof RATES;
export const QUALITIES: readonly Lines[] = [1080, 720, 480, 360];
/** Null is the video as it is in its file. */
export type Quality = Lines | null;
/** The picture in a file, as far as its server knows it. Rates are in kbit/s, with the sound, and `converted` is the most it takes once converted at its own size. */
export type Picture = { lines: number | null; rate: number | null; atMost?: boolean; converted?: number };
/** The same as a player gets it. One that needs exact pieces has even the file converted. */
export const playedAs = (picture: Picture, exact: boolean): Picture => (exact ? { lines: picture.lines, rate: picture.converted ?? null, atMost: true } : picture);

export const readQuality = (text: unknown): Quality => QUALITIES.find((lines) => String(lines) === text) ?? null;

/** Films are often cut to a wider picture, which leaves out lines and not sharpness. */
export function pictureOf(width?: number | null, height?: number | null, rate?: number | null): Picture {
  return { lines: width && height ? Math.max(height, Math.round((width * 9) / 16)) : null, rate: rate || null };
}

/** Those with fewer lines than the file that also take less data. A little less would change nothing. */
export const lowerThan = ({ lines, rate }: Picture) => QUALITIES.filter((q) => (!lines || q < lines * 0.9) && (!rate || RATES[q] < rate * 0.9));
export const fitting = (quality: Quality, picture: Picture): Quality => (quality && lowerThan(picture).includes(quality) ? quality : null);

export const limitsOf = (quality: Lines) => ({ width: Math.round((quality * 8) / 9) * 2, height: quality, rate: RATES[quality] });
/** What to ask a server for, or null for the video as it is. */
export function limitsFor(quality: Quality, picture: Picture, exact: boolean) {
  const fits = fitting(quality, playedAs(picture, exact));
  return fits && limitsOf(fits);
}
/** What a file takes at most once it is converted at its own size: more than before, since the new one is not packed as well, and enough for a server to keep the size. */
export function convertedRate(rate: number, lines: number | null): number {
  const size = QUALITIES.findLast((q) => q >= (lines ?? 1080) * 0.95);
  return Math.min(20_000, Math.max(size ? RATES[size] : Infinity, Math.round(rate * 1.5)));
}

const NAMED = [2160, 1440, 1080, 720, 576, 480, 360];
export function linesName(lines: number): string {
  const named = NAMED.find((n) => Math.abs(n - lines) < n * 0.08) ?? lines;
  return named === 2160 ? "4K" : `${named}p`;
}
/** From kbit/s. */
export function perHour(rate: number): string {
  const gigabytes = (rate * 3600) / 8 / 1e6;
  return `${gigabytes < 10 ? Math.max(0.1, gigabytes).toFixed(1) : Math.round(gigabytes)}\u00a0GB an\u00a0hour`;
}
