/**
 * Looks up the word under the pointer while Shift is held: in the text of the
 * page, in YouTube's transcript, and in the captions over a video. The card it
 * opens is a page of the extension's own (card.html) in a frame, where the site
 * around it can neither read it nor click in it.
 */
(() => {
  // Can come in twice: with the site, and with a right click. It is switched off by saying false.
  const again = globalThis.zukeLooksUp !== undefined;
  globalThis.zukeLooksUp = true;
  if (again) return;
  // Zuke has its own way of doing this.
  if (document.querySelector('meta[name="application-name"]')?.content === "Zuke") return;

  /** What the server is given to work with: enough for the longest word, and what leads up to it. */
  const AHEAD = 80, BEFORE = 20;
  const LONGEST_SENTENCE = 300;

  // ----------------------------------------------------------------- text

  /** Furigana would be read as part of the word it stands over. */
  const NOT_TEXT = "rt, rp, script, style, noscript, textarea, select";
  const inside = (r, { x, y }) => x >= r.left && x < r.right && y >= r.top && y <= r.bottom;
  const flows = (el) => /^(inline|ruby|contents)/.test(getComputedStyle(el).display);
  const above = (el) => el.parentElement ?? el.getRootNode().host ?? null;
  const visible = (el) => el?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ?? false;
  const plain = (text) => text.normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "");

  function* textsIn(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (n) => (n.nodeType === 1 && n.matches(NOT_TEXT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 3) { if (n.data.trim()) yield n; }
      else if (n.shadowRoot) yield* textsIn(n.shadowRoot);
    }
  }

  const probe = document.createRange();
  const covers = (node, from, to, point) => {
    probe.setStart(node, from);
    probe.setEnd(node, to);
    return [...probe.getClientRects()].some((r) => inside(r, point));
  };

  /** The letter of a text that is under the pointer. */
  function letterAt(node, point, starts = [...node.data.matchAll(/./gsu)].map((m) => m.index)) {
    return starts.find((i) => i >= 0 && i < node.length && covers(node, i, Math.min(node.length, i + (node.data.codePointAt(i) > 0xffff ? 2 : 1)), point)) ?? -1;
  }

  /** What the player of a video takes up: everything around it that is about as high. */
  function playerOf(media) {
    let player = media;
    const most = media.clientHeight * 1.25;
    for (let up = above(media); up && up !== document.body && up !== document.documentElement && up.clientHeight <= most; up = above(up)) player = up;
    return player;
  }

  const videos = () => [...document.querySelectorAll("video")].filter((v) => v.clientHeight > 100 && visible(v));

  /** Captions let the pointer through to the video, so they have to be found by where they are. */
  function captionAt(point) {
    for (const media of videos()) {
      const player = playerOf(media);
      if (player === media || !inside(player.getBoundingClientRect(), point)) continue;
      const over = [...textsIn(player)].filter((n) => visible(n.parentElement) && covers(n, 0, n.length, point)).at(-1);
      const index = over ? letterAt(over, point) : -1;
      if (index >= 0) return { node: over, index, media, player };
    }
    return null;
  }

  function pageTextAt({ x, y }) {
    const shadowRoots = [];
    for (let el = document.elementFromPoint(x, y); el?.shadowRoot && !shadowRoots.includes(el.shadowRoot); el = el.shadowRoot.elementFromPoint(x, y)) shadowRoots.push(el.shadowRoot);
    const caret = document.caretPositionFromPoint?.(x, y, { shadowRoots });
    const range = caret ? null : document.caretRangeFromPoint?.(x, y);
    const [node, near] = caret ? [caret.offsetNode, caret.offset] : [range?.startContainer, range?.startOffset];
    if (node?.nodeType !== 3 || !node.parentElement || node.parentElement.closest(NOT_TEXT) || node.parentElement.isContentEditable) return null;
    // The place between two letters that is nearest, so the letter is on either side of it.
    const index = letterAt(node, { x, y }, [near, near - 1, near - 2]);
    return index < 0 ? null : { node, index };
  }

  /** The block of text around a word. All of a caption counts as one, though its lines are often blocks of their own. */
  function blockOf({ node, player }) {
    let block = node.parentElement;
    while (flows(block) && above(block)) block = above(block);
    if (!player) return block;
    for (let up = above(block); up && up !== player && player.contains(up) && up.clientHeight < player.clientHeight * 0.4 && up.textContent.length < LONGEST_SENTENCE; up = above(up)) block = up;
    return block;
  }

  /** The text of a block, and where in the page each part of it is. */
  function read({ node, index, ...found }) {
    const block = blockOf({ node, ...found });
    let text = "", at = -1;
    const parts = [];
    const visit = (el) => {
      const kept = getComputedStyle(el).whiteSpace.startsWith("pre");
      for (const n of el.childNodes) {
        if (at >= 0 && text.length > at + LONGEST_SENTENCE) return;
        if (n.nodeType === 3) {
          if (n === node) at = text.length + index;
          parts.push({ node: n, start: text.length });
          // A line break in the source of a page is only a space.
          text += kept ? n.data : n.data.replace(/\s/g, " ");
        } else if (n.nodeType === 1 && !n.matches(NOT_TEXT) && getComputedStyle(n).display !== "none") {
          const apart = n.localName === "br" || !flows(n);
          if (apart) text += "\n";
          visit(n);
          if (apart) text += "\n";
        }
      }
    };
    visit(block);
    return { ...found, node, block, text, at, parts };
  }

  const breaks = (text) => text.replace(/\s*\n\s*/g, "\n").replace(/[^\S\n]+/g, " ");
  const ENDS = /[。！？!?\n]|\.(?=\s)/g;

  function sentenceOf({ text, at, media }) {
    let from = 0, to = text.length;
    // A caption is short, and its rows end anywhere.
    if (!media) {
      for (const { index } of text.matchAll(ENDS)) {
        if (index < at) from = index + 1;
        else { to = index + 1; break; }
      }
      while (/[」』）)"”]/.test(text[to] ?? "")) to++;
    }
    from = Math.max(from, at - LONGEST_SENTENCE / 2);
    const sentence = text.slice(from, Math.min(to, from + LONGEST_SENTENCE));
    // Rows of Japanese run on without a space, and rows of English do not.
    return breaks(sentence).trim().replace(/(.)\n(.)/gsu, (_, a, b) => (/[\u2e80-\uffef]/.test(a) || /[\u2e80-\uffef]/.test(b) ? a + b : `${a} ${b}`));
  }

  /** The word the dictionary found, as a place in the page. Spaces and line breaks were tidied for the lookup, so only what is no space is counted. */
  function placeOf({ text, at, parts }, sent, { matched, back }) {
    const lead = sent.before.slice(sent.before.length - back).replace(/\s/g, "").length;
    const long = matched.replace(/\s/g, "").length;
    let from = at, to = at;
    for (let left = lead; left > 0 && from > 0;) if (!/\s/.test(text[--from])) left--;
    for (let i = from, left = long; left > 0 && i < text.length; i++) if (!/\s/.test(text[i])) { left--; to = i + 1; }
    const range = document.createRange();
    const point = (i, end) => { const part = parts.findLast((p) => (end ? p.start < i : p.start <= i)) ?? parts[0]; return [part.node, Math.min(part.node.length, i - part.start)]; };
    try {
      range.setStart(...point(from));
      range.setEnd(...point(to, true));
    } catch { return null; }
    return range;
  }

  const mark = (range) => {
    if (!globalThis.CSS?.highlights) return;
    if (range) CSS.highlights.set("zuke-word", new Highlight(range));
    else CSS.highlights.delete("zuke-word");
  };

  // ------------------------------------------------------- when a line began

  /** Where the video was when a caption came up, which is where the line starts. Null when somebody jumped into the middle of it. */
  const born = new WeakMap(), followed = new WeakSet();
  /** By what they say, because the same caption is drawn again after a jump, and when the controls of a player come and go. */
  const starts = new Map();
  const LONGEST_LINE = 15;

  function follow(media) {
    const player = playerOf(media);
    if (player === media || followed.has(player)) return;
    followed.add(player);
    let jumped = -1;
    media.addEventListener("seeking", () => { jumped = media.currentTime; });
    new MutationObserver((changes) => {
      const at = media.currentTime;
      for (const { target, addedNodes, type } of changes) {
        for (const n of type === "characterData" ? [target] : addedNodes) {
          const text = plain(n.textContent.slice(0, LONGEST_SENTENCE));
          const before = starts.get(text);
          const same = before !== undefined && at >= before && at < before + LONGEST_LINE;
          const start = same ? before : Math.abs(at - jumped) < 0.5 ? null : at;
          born.set(n, start);
          if (text && start !== null) { starts.delete(text); starts.set(text, start); }
        }
      }
      for (const text of starts.keys()) if (starts.size > 100) starts.delete(text);
    }).observe(player, { childList: true, subtree: true, characterData: true });
  }
  document.addEventListener("play", (e) => { if (e.target instanceof HTMLVideoElement) follow(e.target); }, true);
  document.querySelectorAll("video").forEach((v) => { if (!v.paused) follow(v); });

  /** Null when that is not known, as for a caption that was there before anybody looked. */
  function startOf({ block, player }) {
    const [first] = textsIn(block);
    for (let n = first; n && n !== player; n = n.parentNode ?? n.host) if (born.has(n)) return born.get(n);
    return null;
  }

  // -------------------------------------------------------------- recording

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const streams = new WeakMap();

  /** The sound of a video as it plays. The browser refuses this for protected video, and for sound from a server that does not share it. */
  function soundOf(media) {
    if (media.mediaKeys) return null;
    if (!streams.has(media)) {
      try {
        const stream = media.captureStream?.() ?? media.mozCaptureStream();
        streams.set(media, stream);
        // Firefox takes the sound away from the speakers for as long as it is captured, which is for good.
        if (!media.captureStream) aloud(stream);
      } catch { return null; }
    }
    return streams.get(media);
  }

  function aloud(stream) {
    const speakers = new AudioContext();
    const play = () => { if (stream.getAudioTracks().length) speakers.createMediaStreamSource(stream).connect(speakers.destination); };
    if (stream.getAudioTracks().length) play();
    else stream.addEventListener("addtrack", play, { once: true });
  }

  const encoded = (blob) => new Promise((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.onerror = failed;
    reader.readAsDataURL(blob);
  });

  /** Plays a line again from its start and records it until its caption goes away. */
  async function record({ media, player, start, time, sentence }, wanted) {
    const stream = soundOf(media);
    if (!stream) return null;
    const words = plain(sentence), left = media.currentTime;
    const showing = () => plain([...textsIn(player)].filter((n) => visible(n.parentElement)).map((n) => n.data).join("")).includes(words);
    let recorder = null;
    const pieces = [];
    const begin = () => {
      recorder = new MediaRecorder(new MediaStream(stream.getAudioTracks()), { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 96_000 });
      recorder.ondataavailable = (e) => pieces.push(e.data);
      recorder.start();
    };
    try {
      const from = Math.max(0, start === null ? time - 5 : start - 0.25);
      media.currentTime = from;
      await media.play();
      for (let i = 0; (media.seeking || !stream.getAudioTracks().length) && i < 100; i++) await wait(50);
      if (!stream.getAudioTracks().length) return null;
      if (start !== null) begin();
      // For a moment after a jump, the page still shows the caption it jumped from.
      const settled = start === null ? from + 0.4 : start + 0.3;
      let seen = false;
      for (const until = performance.now() + (LONGEST_LINE + 8) * 1000; wanted() && performance.now() < until; await wait(50)) {
        if (media.currentTime < settled) continue;
        const now = showing();
        // Without knowing where the line starts, its caption has to say so.
        if (now && !recorder) begin();
        if (seen ? !now || media.currentTime > from + LONGEST_LINE : media.currentTime > time + 3) break;
        seen ||= now;
      }
      if (!recorder || !wanted()) return null;
      const over = new Promise((done) => { recorder.onstop = done; });
      recorder.stop();
      await over;
      return await encoded(new Blob(pieces));
    } catch {
      return null;
    } finally {
      if (recorder && recorder.state !== "inactive") recorder.stop();
      media.pause();
      media.currentTime = left;
    }
  }

  // --------------------------------------------------------------- the card

  let told = null;
  document.addEventListener("zuke-playing", (e) => { told = JSON.parse(e.detail); });

  /** `about` is the text looked up, `answer` what Zuke said, and `paused` the video that goes on once the card closes. */
  let frame = null, port = null, about = null, answer = null, paused = null, chosen = null, asked = 0;
  const open = () => Boolean(frame?.matches(":popover-open"));

  function makeFrame() {
    frame = document.createElement("iframe");
    frame.className = "zuke-card";
    frame.src = chrome.runtime.getURL("card.html");
    // Over everything else, also a video that fills the screen.
    frame.popover = "manual";
    const { port1, port2 } = new MessageChannel();
    port = port1;
    port.onmessage = ({ data }) => hear(data);
    // Handed to the card alone, so the page can neither listen nor speak for it.
    frame.onload = () => frame.contentWindow.postMessage("zuke", chrome.runtime.getURL("").slice(0, -1), [port2]);
    document.documentElement.append(frame);
  }

  const MARGIN = 8, GAP = 6;
  let height = 120;
  function place() {
    const now = about.range?.getBoundingClientRect();
    // The caption can be gone from the page by now.
    const r = now?.width ? now : about.around;
    const w = Math.min(360, innerWidth - 2 * MARGIN), h = Math.min(height, innerHeight - 2 * MARGIN);
    const over = r.top - GAP - h, under = r.bottom + GAP;
    // Captions are at the bottom of the picture, and other text is read downward.
    const top = (about.media ? over >= MARGIN || under + h > innerHeight - MARGIN : under + h > innerHeight - MARGIN && over >= MARGIN) ? over : under;
    const put = { left: Math.min(Math.max(MARGIN, r.left - 12), innerWidth - w - MARGIN), top: Math.min(Math.max(MARGIN, top), innerHeight - h - MARGIN), width: w, height: h };
    for (const [side, size] of Object.entries(put)) frame.style.setProperty(side, `${Math.round(size)}px`, "important");
  }

  function show(message) {
    if (!frame?.isConnected) makeFrame();
    // Whatever went full screen meanwhile would be over it otherwise.
    if (open()) frame.hidePopover();
    place();
    frame.showPopover();
    port.postMessage(message);
  }

  function close() {
    asked++;
    mark(null);
    if (open()) frame.hidePopover();
    about = answer = null;
    release();
  }

  /** The time a line of YouTube's own transcript starts at, which stands beside it. */
  function timeBeside(block) {
    for (let el = block, i = 0; el && i < 4; el = above(el), i++) {
      const [time] = /^\s*(?:\d+:)?\d?\d:\d\d(?=\s|$)/.exec(el.innerText ?? "") ?? [];
      if (time) return time.trim().split(":").reduce((sum, n) => sum * 60 + Number(n), 0);
    }
    return null;
  }

  const youtubeVideo = () => (/(^|\.)youtube\.com$/.test(location.hostname) ? told?.id ?? new URLSearchParams(location.search).get("v") : null);

  async function look(found, forced = false) {
    const text = found.text ?? "";
    // Still on the word that is open.
    if (!forced && open() && about?.range?.isPointInRange(found.node, found.index)) return;
    const sent = { text: breaks(text.slice(found.at, found.at + 2 * AHEAD)).slice(0, AHEAD), before: breaks(text.slice(Math.max(0, found.at - 2 * BEFORE), found.at)).slice(-BEFORE), hint: found.node?.parentElement.closest("[lang]")?.lang || document.documentElement.lang };
    const request = ++asked;
    const { media } = found, video = youtubeVideo(), beside = video && !media ? timeBeside(found.block) : null;
    // Noted before the answer comes, because the next caption can come first. A video stops at once, and goes on if there is nothing to show.
    const here = { ...found, sent, video, sentence: found.node ? sentenceOf(found) : text, around: found.around ?? letterRect(found), time: media?.currentTime ?? beside, start: media ? startOf(found) : null };
    hold(media ?? (beside === null ? null : videos().find((v) => !v.paused)));
    const said = await chrome.runtime.sendMessage({ lookup: sent, forced }).catch(() => null);
    // Moved on to another word, or closed.
    if (request !== asked) return;
    const best = said?.results?.[0];
    if (!best && !forced && !said?.language && !said?.problem) return open() ? undefined : release();
    about = { ...here, range: best && found.parts ? placeOf(found, sent, best) : null };
    answer = said ?? { problem: "This did not work." };
    mark(about.range);
    show({ card: answer, ...decks() });
    if (best) void renewDecks(answer.language);
  }

  /** Languages whose decks were asked for since this page opened. */
  const renewed = new Set();
  async function renewDecks(language) {
    if (renewed.has(language)) return;
    renewed.add(language);
    const said = await chrome.runtime.sendMessage({ decks: language }).catch(() => null);
    if (!said?.apps || answer?.language !== language) return;
    answer.decks = said;
    port.postMessage(decks());
  }

  const deckKey = (connection, deck) => `${connection}\n${deck}`;
  /** The deck chosen last, for a run of words that belong together. Nothing to choose from when there is only one. */
  function decks() {
    const { apps = [], last } = answer.decks ?? {};
    const keys = apps.flatMap((a) => a.decks.map((d) => deckKey(a.connection, d.id)));
    chosen = [chosen, last && deckKey(last.connection, last.deck), apps[0] && deckKey(apps[0].connection, apps[0].usual)].find((k) => keys.includes(k)) ?? null;
    return { decks: keys.length > 1 ? { apps, chosen } : null };
  }

  /** Whether every card of the next word goes without the sound of the line, by what its decks are set to. */
  function withoutAudio() {
    const [connection, id] = chosen?.split("\n") ?? [];
    const said = (answer.decks?.apps ?? []).flatMap((a) => a.decks.find((d) => d.id === (a.connection === connection ? id : a.usual))?.audio ?? []);
    return said.length > 0 && !said.includes(true);
  }

  function hold(video) {
    if (!video || video.paused) return;
    video.pause();
    paused = video;
  }
  function release() {
    const video = paused;
    paused = null;
    video?.play().catch(() => {});
  }

  const letterRect = ({ node, index }) => { probe.setStart(node, index); probe.setEnd(node, Math.min(node.length, index + 1)); return probe.getBoundingClientRect(); };

  /** Going back to where the video was draws its caption anew, and the mark goes with the old one. */
  function markAgain() {
    const { left, top, width, height: h } = about.around;
    const found = captionAt({ x: left + width / 2, y: top + h / 2 });
    if (found) mark(about.range = placeOf(read(found), about.sent, answer.results[0]));
  }

  /** What the card asks for. */
  async function hear({ height: h, close: over, deck, save, remove }) {
    if (h) { height = h; if (about) place(); }
    if (over) close();
    if (deck) chosen = deck;
    if (!about || !answer) return;
    const { results } = answer;
    if (remove !== undefined) {
      const ids = results[remove].saved;
      const done = await chrome.runtime.sendMessage({ forget: ids }).catch(() => null);
      if (!done || done.problem) return port.postMessage({ problem: done?.problem ?? "This did not work." });
      results[remove].saved = [];
      port.postMessage({ saved: remove, on: false });
    }
    if (save === undefined) return;
    const word = results[save], here = about, request = asked;
    const wanted = () => request === asked;
    // Zuke gets the sound of a YouTube video by itself, if it is set up to.
    const at = here.video ? here.time : null;
    const zukeListens = answer.youtube && at !== null;
    let recording = null;
    if (here.media && !zukeListens && !here.media.mediaKeys && !withoutAudio()) {
      port.postMessage({ recording: save });
      recording = await record(here, wanted);
    }
    const [connection, id] = chosen?.split("\n") ?? [];
    const said = await chrome.runtime.sendMessage({ save: {
      language: answer.language, word: word.word, reading: word.reading, meaning: word.meaning, matched: word.matched, sentence: here.sentence,
      title: told?.title ? [told.series, told.title].filter(Boolean).join(": ") : null, deck: id ? { connection, deck: id } : null, recording,
      ...(at !== null
        ? { title: told?.title ?? null, url: `https://www.youtube.com/watch?v=${here.video}&t=${Math.floor(here.start ?? at)}s`, image_url: `https://i.ytimg.com/vi/${here.video}/mqdefault.jpg`, seen_at: zukeListens ? { youtube: here.video, at } : null }
        : { url: location.href, page: document.title, top: window === window.top }),
    } }).catch(() => null);
    if (said?.id) word.saved = [said.id];
    if (!wanted()) return;
    if (recording) markAgain();
    port.postMessage(said?.id ? { saved: save, on: true } : { problem: said?.problem ?? "This did not work." });
  }

  // --------------------------------------------------------------- pointing

  let pointer = null, due = false;
  function point() {
    if (due || !pointer) return;
    due = true;
    requestAnimationFrame(() => {
      due = false;
      // The extension was updated or removed while this page stayed open.
      if (!chrome.runtime?.id || !globalThis.zukeLooksUp) return;
      const found = captionAt(pointer) ?? pageTextAt(pointer);
      if (found && /[\p{L}\p{N}]/u.test(found.node.data.slice(found.index, found.index + 2))) void look({ ...read(found), index: found.index });
    });
  }
  const typing = () => { const el = document.activeElement; return el && (el.isContentEditable || /^(input|textarea|select)$/.test(el.localName)); };
  // A page can make up events. By its own doing it would open the card, and lay something over it that people click.
  document.addEventListener("mousemove", (e) => {
    if (!e.isTrusted) return;
    pointer = { x: e.clientX, y: e.clientY };
    // With a button down, Shift is for selecting text.
    if (e.shiftKey && e.buttons === 0) point();
  }, { capture: true, passive: true });
  document.addEventListener("keydown", (e) => {
    if (e.isTrusted && e.key === "Shift" && !e.repeat && !typing()) point();
    if (e.key === "Escape" && about) close();
  }, true);
  for (const kind of ["pointerdown", "wheel"]) document.addEventListener(kind, () => { if (about) close(); }, { capture: true, passive: true });

  /** From the menu of a right click, for the words selected. */
  chrome.runtime.onMessage.addListener(({ selected }) => {
    if (!selected) return;
    const selection = getSelection();
    const range = selection.rangeCount ? selection.getRangeAt(0) : null;
    const around = range?.getBoundingClientRect();
    const node = range?.startContainer;
    if (node?.nodeType === 3 && around?.width) {
      const index = range.startOffset + /^\s*/.exec(node.data.slice(range.startOffset))[0].length;
      if (index < node.length) return void look({ ...read({ node, index }), index }, true);
    }
    // In a text field the browser says only what was selected, not where.
    void look({ text: selected.trim(), at: 0, around: around?.width ? around : new DOMRect(innerWidth / 2 - 180, innerHeight / 4, 0, 0) }, true);
  });
})();
