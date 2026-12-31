import type Hls from "hls.js";

/** Smaller than this, a piece holds no picture and no sound. It takes two packets of 188 bytes only to say what is in it. */
const SMALLEST = 3 * 188;
/** Seconds to go back at first after a jump past the end. */
const BACK = 2;

/**
 * Ends a video where its picture and sound do. Plex promises pieces for as long as the longest track of the file,
 * which can be subtitles that run on for a minute, and rounds up to whole seconds. For what is not there it sends
 * empty pieces, and only after its converter came to a proper end. hls.js waits for them forever, or takes them for damage.
 */
export function endAtLastPiece({ Events }: Pick<typeof Hls, "Events">, hls: Hls, el: HTMLMediaElement) {
  const gone = new AbortController();
  let over = false, back = BACK;
  const playable = () => Array.from({ length: el.buffered.length }, (_, i) => i).some((i) => el.buffered.start(i) - 0.5 <= el.currentTime && el.currentTime <= el.buffered.end(i) + 0.5);
  hls.on(Events.FRAG_LOADED, (_, { payload }) => {
    if (payload.byteLength >= SMALLEST) { back = BACK; return; }
    hls.stopLoad();
    if (playable()) {
      over = true;
      return void hls.trigger(Events.BUFFER_EOS, { type: null });
    }
    // Not even its start has anything, so this stream is of no use. Waiting would not tell, because a player that has nothing yet is paused.
    if (!el.currentTime) return void el.dispatchEvent(new Event("error"));
    // Somebody jumped past the end, and nothing says how far.
    el.currentTime = Math.max(0, el.currentTime - back);
    back *= 2;
    hls.startLoad(el.currentTime);
  });
  // Going back from the end can need pieces that were never loaded.
  el.addEventListener("seeking", () => { if (over) { over = false; hls.startLoad(el.currentTime); } }, { signal: gone.signal });
  hls.on(Events.DESTROYING, () => gone.abort());
  return () => over;
}
