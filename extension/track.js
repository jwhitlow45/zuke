/** Counts the time something plays in this page, and reports the running total. */
(() => {
  // A site somebody added is injected at once and again on the next load.
  const again = globalThis.zukeTracks !== undefined;
  globalThis.zukeTracks = true;
  if (again) return;
  // Zuke counts what plays on its own pages by itself. One comes by here when another site on the same machine was added.
  if (document.querySelector('meta[name="application-name"]')?.content === "Zuke") return;

  const REPORT_EVERY = 15;
  /** Shorter ones are adverts, previews, and sound effects. */
  const SHORTEST = 60;

  /** The browser's own unique names are only there on pages served over HTTPS. */
  const uniqueName = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

  let told = null;
  document.addEventListener("zuke-playing", (e) => { told = JSON.parse(e.detail); });
  /** What the site's own player says about this. YouTube keeps its large player around while a short or a preview plays outside of it. */
  const about = (media) => (told?.id && !media.closest("#movie_player") ? null : told);

  /** Some players hide inside components that an ordinary search does not enter. */
  function search(root, found = []) {
    for (const el of root.querySelectorAll("*")) {
      if (el instanceof HTMLMediaElement) found.push(el);
      if (el.shadowRoot) search(el.shadowRoot, found);
    }
    return found;
  }

  const isPlaying = (m) => !m.paused && !m.ended && !m.muted && m.volume > 0 && m.readyState > 2 && (m.duration >= SHORTEST || m.duration === Infinity);
  const size = (m) => m.clientWidth * m.clientHeight;
  let hidden = [], ticks = 0;
  function playingNow() {
    if (document.querySelector("#movie_player.ad-showing")) return null;
    let media = [...document.querySelectorAll("video, audio")];
    if (media.length === 0) {
      if (ticks % 5 === 0) hidden = search(document);
      media = hidden;
    }
    return media.filter(isPlaying).sort((a, b) => size(b) - size(a))[0] ?? null;
  }

  const text = (selector) => document.querySelector(selector)?.innerText?.trim().slice(0, 300) || null;
  let now = null, last = null;

  /** On YouTube a video goes on in a corner while other pages open, and music plays from any page, so the address can be of something else. */
  const address = (known) => (known?.id ? `${location.origin}/watch?v=${known.id}` : location.href);

  /** One video in one language. Changing to the dub starts another, so only the right part counts. */
  const identity = (media, known) => {
    const { pathname, searchParams } = new URL(address(known));
    return `${pathname}?${searchParams.get("v") ?? ""} ${known?.audio?.language ?? ""} ${media.tagName}`;
  };

  /** `over` is for the last word on something that stopped or was paused. */
  function report(over = false) {
    if (!now || now.seconds < 1) return;
    Object.assign(now, { sent: now.seconds, over });
    const { session: reported } = now;
    const session = navigator.mediaSession?.metadata;
    // Titles arrive late on some sites, so they are read again for every report.
    chrome.runtime.sendMessage({
      report: {
        over, session: now.session, started: now.started, seconds: Math.round(now.seconds), length: Number.isFinite(now.media.duration) ? Math.round(now.media.duration) : null, kind: now.media.tagName.toLowerCase(),
        url: now.url, top: window === window.top, page: document.title, heading: text("h1"), show: text('a[href*="/series/"]'), playing: now.known,
        session_title: session?.title || null, session_artist: session?.artist || null, session_album: session?.album || null,
      },
    }).then((answer) => {
      // Only Zuke knows when this person's day ends. What was sent so far stays with the day before, as after a video paused overnight.
      if (answer?.renew && now?.session === reported) now = { ...now, session: uniqueName(), started: Date.now(), seconds: now.seconds - now.sent, sent: 0, over: false };
    }).catch(() => {});
  }

  const timer = setInterval(() => {
    // The extension was updated or removed while this page stayed open.
    if (!chrome.runtime?.id) return clearInterval(timer);
    ticks++;
    // Taking a site off the list also stops the pages of it that are open.
    const media = globalThis.zukeTracks ? playingNow() : null;
    if (!media) {
      if (now && (!now.over || now.sent !== now.seconds)) report(true);
      last = null;
      return;
    }
    const known = about(media);
    const key = identity(media, known);
    if (now?.key !== key) {
      report();
      now = { key, media, url: address(known), session: uniqueName(), started: Date.now(), seconds: 0, sent: 0 };
      last = null;
    }
    Object.assign(now, { media, known });
    const at = { clock: performance.now() / 1000, place: media.currentTime };
    if (last) {
      // The smaller of the two: skipping ahead adds no time, and neither does a stalled video.
      now.seconds += Math.max(0, Math.min(at.clock - last.clock, (at.place - last.place) / media.playbackRate));
    }
    last = at;
    // Said at once after a pause, because the last word was that it stopped.
    if (now.seconds - now.sent >= (now.over ? 1 : REPORT_EVERY)) report();
  }, 1000);
  addEventListener("pagehide", () => report(true));
})();
