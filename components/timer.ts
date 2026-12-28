/** The timer on Log. Kept in the browser's storage, so it survives closing the tab or locking the phone. */

const KEY = "zuke-timer";
export type Timed = { started: number; stopped?: number };

export function readTimer(): Timed | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Timed | number | null;
    return typeof saved === "number" ? { started: saved } : saved;
  } catch {
    return null;
  }
}
export const writeTimer = (timer: Timed | null) => (timer ? localStorage.setItem(KEY, JSON.stringify(timer)) : localStorage.removeItem(KEY));
export const isTimer = (key: string | null) => key === KEY || key === null;

/** What a shortcut asks of Log: to fill in a time, or to start or stop the timer. */
export type Wish = { minutes: number } | { timer: "start" | "stop"; at: number };
const WISHED = "zuke-log-wish";
let wish: Wish | null = null;

export function wishLog(next: Wish): void {
  wish = next;
  window.dispatchEvent(new Event(WISHED));
}
/** Taken once, by the page if it is open and otherwise as it opens. */
export function onLogWish(then: (wish: Wish) => void): () => void {
  const take = () => { const next = wish; wish = null; if (next) then(next); };
  take();
  window.addEventListener(WISHED, take);
  return () => window.removeEventListener(WISHED, take);
}
