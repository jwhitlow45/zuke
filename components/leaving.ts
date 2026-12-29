import { beacon } from "./api";

/**
 * What a phone does as a video of YouTube loses the screen, for the server's
 * log. It differs between versions of iOS and between locking the phone and
 * going to another app, and nothing of it can be seen on the phone itself.
 */
let steps: { at: number; what: string }[] = [];
let hiddenAt = 0;
let sending: ReturnType<typeof setTimeout> | undefined;

/** Seconds before it left that can still say why, and after it came back that show whether the video goes on, also when it has to be loaded again. */
const BEFORE_MS = 5_000, AFTER_MS = 12_000;
const MOST = 80;

export const note = (what: string) => { steps = [...steps.slice(1 - MOST), { at: Date.now(), what }]; };

function send(video: string) {
  const from = hiddenAt - BEFORE_MS;
  const told = steps.filter((s) => s.at >= from).map((s) => `${s.at - hiddenAt} ${s.what}`).join(", ");
  steps = [];
  hiddenAt = 0;
  if (told) beacon(`youtube/${video}/left`, { steps: told });
}

/** Listens until the video is put away. */
export function noteLeaving(video: () => string) {
  const heard = new AbortController(), { signal } = heard;
  document.addEventListener("visibilitychange", () => {
    clearTimeout(sending);
    if (document.visibilityState === "hidden") { hiddenAt ||= Date.now(); note("hidden"); return; }
    note("visible");
    if (hiddenAt) sending = setTimeout(() => send(video()), AFTER_MS);
  }, { signal, capture: true });
  for (const event of ["blur", "focus", "pagehide", "pageshow"]) window.addEventListener(event, () => note(event), { signal });
  for (const event of ["touchstart", "touchcancel"]) document.addEventListener(event, () => note(event), { signal, capture: true, passive: true });
  return () => heard.abort();
}
