/** Ways to study more of a deck than is due, under the names Anki and WaniKani have for them. Safe in the browser and on the server. */
export const WAYS = {
  new: "More new cards",
  review: "More reviews",
  forgotten: "Forgotten cards",
  ahead: "Review ahead",
  preview: "Preview new cards",
  lessons: "Recent lessons",
  mistakes: "Recent mistakes",
  burned: "Burned items",
  all: "All cards",
  allNew: "New cards",
  allDue: "Due cards",
  allReview: "Review cards",
} as const;
export type WayId = keyof typeof WAYS;
export const isWay = (way: unknown): way is WayId => typeof way === "string" && Object.hasOwn(WAYS, way);

/** These are one way to the person, who picks the kind of card in it. */
export const BY_KIND: readonly WayId[] = ["all", "allNew", "allDue", "allReview"];

/** Where `amount` is a number of days. In the other ways it is a number of cards. */
export const BY_DAYS: readonly WayId[] = ["forgotten", "ahead", "preview", "lessons", "mistakes"];
export const DAYS = [1, 3, 7, 30];

/** What can be chosen, and how many cards that brings. */
export type Portion = { amount: number; cards: number };
/** What an answer does: Anki or jpdb plans the card anew, or keeps the answer and leaves the plan alone, or never hears of it. */
export type Effect = "plans" | "keeps" | "none";
export type Way = { id: WayId; portions: Portion[]; effect: Effect };
/** `tags` narrow down the ways of `BY_KIND`. `session` is for a deck that only holds cards of others for a while, which has no more to give. */
export type More = { session: boolean; ways: Way[]; tags: string[] };
/** What to get ready. A session can be filled again, or emptied, which puts its cards back. */
export type Wish = { way: WayId | "rebuild" | "empty"; amount: number; tag: string; without: string };

const FEW = [5, 10, 20, 50], MANY = [20, 50, 100];
/** All of them at once only where that is what somebody may want: a new card comes back for weeks, and burned ones can be thousands. */
export function ofCards(id: WayId, cards: number, effect: Effect = "plans"): Way {
  const steps = id === "new" || id === "review" ? FEW : MANY;
  const amounts = [...steps.filter((n) => n < cards), ...(cards > 0 && (BY_KIND.includes(id) || cards <= steps.at(-1)!) ? [cards] : [])];
  return { id, effect, portions: amounts.map((amount) => ({ amount, cards: amount })) };
}
export const ofDays = (id: WayId, count: (days: number) => number, effect: Effect = "plans"): Way => ({ id, effect, portions: DAYS.map((amount) => ({ amount, cards: count(amount) })).filter((p) => p.cards > 0) });
/** Leaves out what would bring nothing. */
export const offer = (ways: Way[], tags: string[] = []): More => ({ session: false, ways: ways.filter((w) => w.portions.length > 0), tags });
