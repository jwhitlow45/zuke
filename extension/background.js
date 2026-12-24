/** Passes reports on to Zuke, and keeps the ones that could not be sent. Also asks it about words, and saves them there. */

// Firefox loads this file through the manifest, and has no such function.
globalThis.importScripts?.("connection.js");

const get = async (key, otherwise) => (await chrome.storage.local.get(key))[key] ?? otherwise;

/** One at a time, because two at once would send the same reports. */
let line = Promise.resolve();
const inTurn = (work) => (line = line.then(work, work));

/** Changes the list of unsent reports, apart from the sending, which can take long. Each change starts from what the one before it left. */
let writing = Promise.resolve();
const changeUnsent = (change) => (writing = writing.catch(() => {}).then(async () => {
  const unsent = await get("unsent", {});
  change(unsent);
  await chrome.storage.local.set({ unsent: Object.fromEntries(Object.entries(unsent).slice(-200)) });
}));

/** A server that is stuck would hold up everything behind it. Chrome stops this script after 30 seconds of waiting for one answer. */
const PATIENCE = 20_000;

async function send(report, { origin, token }) {
  const res = await fetch(`${origin}/api/ingest/playback`, { method: "POST", signal: AbortSignal.timeout(PATIENCE), headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(report) });
  if (res.status === 401) {
    await chrome.storage.local.remove("connection");
    throw new Error(`Zuke no longer knows this browser. ${(await brought) ? "Download the extension again in Zuke, under Sources." : "The time is kept, and sent once it is connected again."}`);
  }
  const problem = "Zuke has a problem. The time is kept and sent later.";
  // Zuke itself failed on this report. The others can still go through, unlike when nothing answers behind the address.
  if (res.status === 500) throw new Error(problem, { cause: "report" });
  if (res.status > 500) throw new Error(problem);
  // A page in place of an answer comes from something in front of Zuke.
  return res.json().catch(() => { throw new Error(problem); });
}

const putOn = async (picture) => {
  const drawn = await createImageBitmap(await (await fetch(picture)).blob());
  const paper = new OffscreenCanvas(drawn.width, drawn.height).getContext("2d");
  paper.drawImage(drawn, 0, 0);
  await chrome.action.setIcon({ imageData: paper.getImageData(0, 0, drawn.width, drawn.height) });
};

/** The icon follows what the person fills up in Zuke, as it does on their home screen. */
async function wear(vessel, origin) {
  if (!vessel || (await get("worn", null))?.vessel === vessel) return;
  const res = await fetch(`${origin}/icons/${vessel}/tab.png`, { signal: AbortSignal.timeout(PATIENCE) });
  if (!res.ok) return;
  const picture = `data:image/png;base64,${btoa(String.fromCharCode(...new Uint8Array(await res.arrayBuffer())))}`;
  await putOn(picture);
  await chrome.storage.local.set({ worn: { vessel, picture } });
}

// Browsers forget a changed icon when they close.
void get("worn", null).then((worn) => worn && putOn(worn.picture)).catch(() => {});

/** The tab each viewing is in, for what its icon says. Reports of others wait from before this script started. */
const tabs = new Map();

/** Sends everything that waits, and gives back what Zuke said about one viewing. */
async function flush(asked) {
  let said = null;
  // Each report carries the full total so far, so only the newest of each viewing is worth keeping.
  const unsent = await get("unsent", {});
  let problem = null;
  const to = await connection();
  for (const [session, report] of to ? Object.entries(unsent).slice(-50) : []) {
    try {
      const answer = await send(report, to);
      if (session === asked) said = answer;
      // A newer one can have come in meanwhile.
      await changeUnsent((left) => { if (left[session]?.seconds === report.seconds && left[session].over === report.over) delete left[session]; });
      await wear(answer.vessel, to.origin).catch(() => {});
      if (!tabs.has(session)) continue;
      if (report.over) await chrome.storage.local.remove("now");
      else await chrome.storage.local.set({ now: { ...answer, seconds: report.seconds, at: Date.now() } });
      await chrome.action.setBadgeText({ tabId: tabs.get(session), text: answer.tracked && !report.over ? "on" : "" }).catch(() => {});
    } catch (err) {
      problem = err instanceof TypeError || err.name === "TimeoutError" ? "Zuke cannot be reached. The time is kept and sent later." : err.message;
      if (err.cause !== "report") break;
    }
  }
  await chrome.storage.local.set({ problem });
  return said;
}

/** The Zuke page itself asks for the key, since only it knows who is signed in. */
async function connect() {
  const { offer } = await chrome.storage.local.get("offer");
  if (!offer) return;
  const ask = async () => {
    const res = await fetch("/api/extension/token", { method: "POST" });
    return { origin: location.origin, status: res.status, ...(res.ok ? await res.json() : null) };
  };
  const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId: offer.tab }, world: "MAIN", func: ask }).catch(() => []);
  if (result?.origin !== offer.origin || !result.token) {
    return chrome.storage.local.set({ problem: result?.status === 401 ? "Sign in to Zuke first." : "Zuke did not answer. Reload its page and try again." });
  }
  await chrome.storage.local.set({ connection: { origin: result.origin, token: result.token } });
  await chrome.storage.local.remove("offer");
  await wear(result.vessel, result.origin).catch(() => {});
  await chrome.action.setBadgeText({ tabId: offer.tab, text: "✓" }).catch(() => {});
  await flush();
}

chrome.runtime.onMessage.addListener(({ report, connect: wanted, count, stop, everywhere, lookup, forced, decks, save, forget }, sender, answer) => {
  // Not in turn with the rest: somebody is looking at the word, and a report can take long.
  const words = lookup ? lookUp(lookup, forced) : decks ? decksOf(decks) : save ? saveWord(save, sender) : forget ? forgetWords(forget) : null;
  if (words) {
    words.then(answer, (err) => answer({ problem: err.message }));
    return true;
  }
  const asked = wanted ? connect : count ? () => startCounting(count) : stop ? () => stopCounting(stop) : everywhere === undefined ? null : everywhere ? startLookingUp : stopLookingUp;
  if (asked) {
    inTurn(asked).then(() => answer(true), () => answer(false));
    // Tells the browser that the answer comes later.
    return true;
  }
  if (!report) return;
  // A player inside a frame knows neither the name nor the address of the page around it.
  if (!report.top) Object.assign(report, { url: sender.tab?.url ?? report.url, page: sender.tab?.title ?? report.page });
  if (sender.tab) tabs.set(report.session, sender.tab.id);
  // Written down at once, because the browser can stop this script while it waits for Zuke.
  changeUnsent((unsent) => { unsent[report.session] = report; }).then(() => inTurn(() => flush(report.session))).then(answer, () => answer(null));
  return true;
});

// ------------------------------------------------------------------- words

const UNREACHED = "Zuke cannot be reached.";

async function ask(path, options = {}) {
  const to = await connection();
  if (!to) throw new Error("Connect this browser to Zuke first: open Zuke in it, then click the Zuke icon.");
  const res = await fetch(`${to.origin}/api/${path}`, { ...options, signal: AbortSignal.timeout(PATIENCE), headers: { Authorization: `Bearer ${to.token}`, ...(options.body && { "Content-Type": "application/json" }) } }).catch(() => { throw new Error(UNREACHED); });
  const said = await res.json().catch(() => null);
  // An older Zuke does not know the address, and takes the key for nobody.
  if (res.status === 404 || (res.status === 401 && path.startsWith("word-card"))) throw new Error("This Zuke cannot look words up from here. It may need an update, or this browser has to be connected again.");
  if (!res.ok || !said) throw new Error(said?.error ?? UNREACHED);
  return said;
}

/** How long to go by what Zuke last said about the letters of the languages somebody learns. */
const LETTERS_MS = 60 * 60_000;

/**
 * Text in other letters is of no use to Zuke, and so never leaves the browser.
 * `forced` is for a right click, where somebody expects an answer. Pointing at a
 * page with Shift held can also mean something else.
 */
async function lookUp({ text, before, hint }, forced) {
  const letters = await get("letters", null);
  const fits = letters && new RegExp(`^(?:${letters.these})`, "u").test(text);
  if (!forced && (letters ? !fits && Date.now() - letters.at < LETTERS_MS : !(await connection()))) return null;
  try {
    const card = await ask(`word-card?${new URLSearchParams({ text, before, hint })}`);
    await chrome.storage.local.set({ letters: { these: card.letters, at: Date.now() } });
    // As they were last time, since asking the flashcard app can take seconds.
    return { ...card, decks: (await get("decks", {}))[card.language] };
  } catch (err) {
    if (forced || fits) throw err;
    return null;
  }
}

async function decksOf(language) {
  const decks = await ask(`word-decks?${new URLSearchParams({ language })}`);
  await chrome.storage.local.set({ decks: { ...await get("decks", {}), [language]: decks } });
  return decks;
}

/** What a page's frame knows of itself is not what somebody sees in the address bar. */
const saveWord = ({ top, ...word }, { tab }) => ask("words", { method: "POST", body: JSON.stringify({ ...word, ...(top === false && tab?.url && { url: tab.url, page: tab.title }) }) });

async function forgetWords(ids) {
  for (const id of ids) await ask(`words/${encodeURIComponent(id)}`, { method: "DELETE" });
  return { done: true };
}

async function lookUpEverywhere() {
  await chrome.scripting.unregisterContentScripts({ ids: [LOOKUP] }).catch(() => {});
  // Firefox lets somebody allow only one of the two.
  const allowed = await Promise.all(EVERYWHERE.map((match) => chrome.permissions.contains({ origins: [match] })));
  const matches = EVERYWHERE.filter((_, i) => allowed[i]);
  if (matches.length === 0 || !(await get(LOOKUP, false))) return;
  await chrome.scripting.registerContentScripts([{ id: LOOKUP, matches, js: ["lookup.js"], css: ["lookup.css"], allFrames: true, persistAcrossSessions: true }]);
}

async function startLookingUp() {
  await chrome.storage.local.set({ [LOOKUP]: true });
  await lookUpEverywhere();
  // The one in front is where somebody wants to try it.
  for (const tab of await chrome.tabs.query({ active: true })) await putIn({ tabId: tab.id, allFrames: true }).catch(() => {});
}

async function stopLookingUp() {
  await chrome.storage.local.set({ [LOOKUP]: false });
  await lookUpEverywhere();
  const { content_scripts, host_permissions = [] } = chrome.runtime.getManifest();
  const always = new Set((await chrome.tabs.query({ url: content_scripts.flatMap((s) => s.matches) })).map((t) => t.id));
  const others = (await chrome.tabs.query({})).filter((t) => !always.has(t.id));
  await Promise.all(others.map((t) => chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, func: () => { globalThis.zukeLooksUp = false; } }).catch(() => {})));
  // Kept when a site somebody added, or Zuke itself, was never allowed on its own, because it would stop working.
  const zuke = await connection();
  const { origins = [] } = await chrome.permissions.getAll();
  const needed = [...await get("sites", []), ...(zuke ? [everythingOn(new URL(zuke.origin))] : [])];
  if (needed.every((match) => origins.includes(match) || host_permissions.includes(match))) await chrome.permissions.remove({ origins: EVERYWHERE }).catch(() => {});
}

const putIn = (target) => Promise.all([chrome.scripting.insertCSS({ target, files: ["lookup.css"] }), chrome.scripting.executeScript({ target, files: ["lookup.js"] })]);

const MENU = { id: "lookup", title: "Look up in Zuke", contexts: ["selection"] };
// Firefox on Android has no such menu.
chrome.contextMenus?.onClicked.addListener(({ menuItemId, selectionText, frameId = 0 }, tab) => {
  if (menuItemId !== MENU.id || !tab?.id) return;
  // The click itself is what allows looking at the page.
  void putIn({ tabId: tab.id, frameIds: [frameId] }).then(() => chrome.tabs.sendMessage(tab.id, { selected: selectionText }, { frameId })).catch(() => {});
});

// ------------------------------------------------------------- added sites

/** The sites somebody added, which their permissions stopped telling once there was one for every site. */
const changeSites = async (change) => chrome.storage.local.set({ sites: [...change(new Set(await get("sites", [])))] });

async function startCounting(match) {
  await changeSites((sites) => sites.add(match));
  await chrome.scripting.registerContentScripts([{ id: idFor(match), matches: [match], js: ["track.js"], allFrames: true, persistAcrossSessions: true }]).catch(() => {});
  for (const tab of await chrome.tabs.query({ url: match })) await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["track.js"] }).catch(() => {});
}

async function stopCounting(match) {
  await changeSites((sites) => (sites.delete(match), sites));
  await chrome.scripting.unregisterContentScripts({ ids: [idFor(match)] }).catch(() => {});
  for (const tab of await chrome.tabs.query({ url: match })) await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => { globalThis.zukeTracks = false; } }).catch(() => {});
  const zuke = await connection();
  // Another service on the same machine as Zuke shares its permission, which is still needed to report.
  if (!zuke || match !== everythingOn(new URL(zuke.origin))) await chrome.permissions.remove({ origins: [match] }).catch(() => {});
}

// Asking for permission can close the window that asked, so the rest of the work happens here.
chrome.permissions.onAdded.addListener(({ origins = [] }) => void inTurn(async () => {
  const zuke = (await chrome.storage.local.get("offer")).offer ?? (await connection());
  if (origins.some((match) => EVERYWHERE.includes(match))) await startLookingUp();
  for (const match of origins.filter((match) => !EVERYWHERE.includes(match))) {
    if (zuke && match === everythingOn(new URL(zuke.origin))) await connect();
    else await startCounting(match);
  }
}));
chrome.permissions.onRemoved.addListener(({ origins = [] }) => void inTurn(async () => {
  const zuke = await connection();
  if (zuke && !(await chrome.permissions.contains({ origins: [everythingOn(new URL(zuke.origin))] }))) await chrome.storage.local.remove("connection");
  if (origins.some((match) => EVERYWHERE.includes(match))) await lookUpEverywhere();
  for (const match of await get("sites", [])) {
    if (await chrome.permissions.contains({ origins: [match] })) continue;
    await changeSites((sites) => (sites.delete(match), sites));
    await chrome.scripting.unregisterContentScripts({ ids: [idFor(match)] }).catch(() => {});
  }
}));

/** Browsers forget which sites were added when the extension is updated, and keep only the permission for them. */
async function countAddedSites() {
  const { content_scripts, host_permissions = [] } = chrome.runtime.getManifest();
  const zuke = await connection();
  const others = [...EVERYWHERE, ...content_scripts.flatMap((s) => s.matches), ...host_permissions, zuke && everythingOn(new URL(zuke.origin))];
  // Up to version 1.5 there was no list, only the permissions.
  const added = await get("sites", null) ?? (await chrome.permissions.getAll()).origins?.filter((match) => !others.includes(match)) ?? [];
  for (const match of added) await startCounting(match);
}

chrome.runtime.onStartup.addListener(() => { void inTurn(countAddedSites); void inTurn(lookUpEverywhere); void inTurn(() => flush()); });
chrome.runtime.onInstalled.addListener(() => { chrome.contextMenus?.removeAll(() => chrome.contextMenus.create(MENU)); void inTurn(countAddedSites); void inTurn(lookUpEverywhere); void chrome.action.setBadgeBackgroundColor({ color: "#4a5bd0" }); void chrome.action.setBadgeTextColor({ color: "#ffffff" }); });
