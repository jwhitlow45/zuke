/**
 * Which answers of a card have a button. An app can offer more than somebody wants to choose between, and they can turn
 * off all but one that says the card was not known and one that says it was. Answers go by their place, from 1, and
 * `known` is the lowest one that says it was known.
 */

type Named = { label: string };

/** More than a wrong one and a right one. */
export const canHide = (answers: Named[]) => answers.length > 2;

/** `hidden` are the names of those turned off. Names the app no longer has count for nothing. */
export function shownAnswers(answers: Named[], known: number, hidden: string[]): number[] {
  const all = answers.map((_, i) => i + 1), shown = all.filter((place) => !hidden.includes(answers[place - 1]!.label));
  return shown.some((place) => place < known) && shown.some((place) => place >= known) ? shown : all;
}

/** Whether an answer is the last that says what it says. */
export const isLast = (shown: number[], known: number, place: number) => shown.filter((other) => other >= known === place >= known).join() === String(place);

/** The usual answer, or what is nearest to it among those that say the card was known. Of two that are as near, the one that brings the card back sooner. */
export const nearestAnswer = (shown: number[], known: number, usual: number) =>
  shown.filter((place) => place >= known).reduce((best, place) => (Math.abs(place - usual) < Math.abs(best - usual) ? place : best));
