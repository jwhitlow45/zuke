import type { Shelf } from "@/lib/media";

/**
 * The shelves as they were last seen, shown until news of them arrives. So the
 * Library page is there at once after a video, as it was. On its own, for the
 * sign-in page to clear without loading a player with it: the next person has
 * shelves of their own.
 */
let seen: Shelf[] | null = null;
export const seenShelves = () => seen;
export const seeShelves = (shelves: Shelf[] | null) => { seen = shelves; };
