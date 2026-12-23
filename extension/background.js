/** Passes reports on to Zuke, and keeps the ones that could not be sent. */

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

chrome.runtime.onMessage.addListener(({ report, connect: wanted, count, stop }, sender, answer) => {
  const asked = wanted ? connect : count ? () => startCounting(count) : stop ? () => stopCounting(stop) : null;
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

async function startCounting(match) {
  await chrome.scripting.registerContentScripts([{ id: idFor(match), matches: [match], js: ["track.js"], allFrames: true, persistAcrossSessions: true }]).catch(() => {});
  for (const tab of await chrome.tabs.query({ url: match })) await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["track.js"] }).catch(() => {});
}

async function stopCounting(match) {
  await chrome.scripting.unregisterContentScripts({ ids: [idFor(match)] }).catch(() => {});
  for (const tab of await chrome.tabs.query({ url: match })) await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => { globalThis.zukeTracks = false; } }).catch(() => {});
  const zuke = await connection();
  // Another service on the same machine as Zuke shares its permission, which is still needed to report.
  if (!zuke || match !== everythingOn(new URL(zuke.origin))) await chrome.permissions.remove({ origins: [match] }).catch(() => {});
}

// Asking for permission can close the window that asked, so the rest of the work happens here.
chrome.permissions.onAdded.addListener(({ origins = [] }) => void inTurn(async () => {
  const zuke = (await chrome.storage.local.get("offer")).offer ?? (await connection());
  for (const match of origins) {
    if (zuke && match === everythingOn(new URL(zuke.origin))) await connect();
    else await startCounting(match);
  }
}));
chrome.permissions.onRemoved.addListener(({ origins = [] }) => void inTurn(async () => {
  const zuke = await connection();
  if (zuke && origins.includes(everythingOn(new URL(zuke.origin)))) await chrome.storage.local.remove("connection");
  for (const match of origins) await chrome.scripting.unregisterContentScripts({ ids: [idFor(match)] }).catch(() => {});
}));

/** Browsers forget which sites were added when the extension is updated, and keep only the permission for them. */
async function countAddedSites() {
  const { content_scripts, host_permissions = [] } = chrome.runtime.getManifest();
  const zuke = await connection();
  const others = [...content_scripts.flatMap((s) => s.matches), ...host_permissions, zuke && everythingOn(new URL(zuke.origin))];
  const { origins = [] } = await chrome.permissions.getAll();
  for (const match of origins) if (!others.includes(match)) await startCounting(match);
}

chrome.runtime.onStartup.addListener(() => { void inTurn(countAddedSites); void inTurn(() => flush()); });
chrome.runtime.onInstalled.addListener(() => { void inTurn(countAddedSites); void chrome.action.setBadgeBackgroundColor({ color: "#4a5bd0" }); void chrome.action.setBadgeTextColor({ color: "#ffffff" }); });
