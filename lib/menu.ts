import { cache } from "react";
import type { User } from "./auth";
import { barOf, isOn } from "./bar";
import { dueCount, showsDue } from "./dueCounts";
import { reviewCount } from "./review";
import { todayShare } from "./goals";

/** What the menu shows on its tabs. `today` is how much of the goal is done, and null where nothing shows it. */
export type Counts = { review: number; due: number; today: number | null };

/** Counted once when the menu and the page in it are drawn together, and only what the menu of this person shows. */
export const menuCounts = cache(async (user: User): Promise<Counts> => {
  const bar = barOf(user.bar);
  const [review, due, today] = await Promise.all([reviewCount(user.id), showsDue(bar) ? dueCount(user.id) : 0, bar.order.includes("today") && isOn(bar, "level") ? todayShare(user) : null]);
  return { review, due, today };
});
