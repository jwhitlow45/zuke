/** Long enough for a screen reader to notice the place, which it only listens to once it knows it. */
const NOTICE = 120;
const FORGET = 10_000;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Words in another language than the rest, for the right voice to read them. */
export type Foreign = { text: string; lang: string };

/**
 * Says something to whoever listens to the page instead of looking at it, for a
 * change that only shows. One place for all of it: what is put on the page
 * along with its words is often never read out.
 */
export function say(...parts: (string | Foreign)[]): void {
  // Nothing outside an open dialog is heard.
  const home = [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body;
  const place = home.querySelector<HTMLElement>(":scope > .spoken") ?? home.appendChild(Object.assign(document.createElement("div"), { className: "spoken sr-only", role: "status" }));
  place.textContent = "";
  clearTimeout(timer);
  timer = setTimeout(() => {
    place.append(...parts.map((p) => (typeof p === "string" ? p : Object.assign(document.createElement("span"), { textContent: p.text, lang: p.lang }))));
    timer = setTimeout(() => { place.textContent = ""; }, FORGET);
  }, NOTICE);
}
