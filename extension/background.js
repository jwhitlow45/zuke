/** Passes reports on to Zuke, and keeps the ones that could not be sent. */

const connection = fetch(chrome.runtime.getURL("connection.json")).then((r) => r.json());
const get = async (key, otherwise) => (await chrome.storage.local.get(key))[key] ?? otherwise;

/** One at a time, because two at once would overwrite each other's list of unsent reports. */
let line = Promise.resolve();
const inTurn = (work) => (line = line.then(work, work));

async function send(report) {
  const { origin, token } = await connection;
  const res = await fetch(`${origin}/api/ingest/playback`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(report) });
  if (res.status === 401) throw new Error("Zuke no longer knows this browser. Download the extension again in Zuke, under Sources.");
  if (res.status >= 500) throw new Error("Zuke has a problem. The time is kept and sent later.");
  return res.json();
}

async function flush(current, tabId) {
  // Each report carries the full total so far, so only the newest of each viewing is worth keeping.
  const unsent = await get("unsent", {});
  if (current) unsent[current.session] = current;
  let problem = null;
  for (const [session, report] of Object.entries(unsent).slice(-50)) {
    try {
      const answer = await send(report);
      delete unsent[session];
      if (report !== current) continue;
      await chrome.storage.local.set({ now: { ...answer, seconds: current.seconds, at: Date.now() } });
      if (tabId) await chrome.action.setBadgeText({ tabId, text: answer.tracked ? "on" : "" }).catch(() => {});
    } catch (err) {
      problem = err instanceof TypeError ? "Zuke cannot be reached. The time is kept and sent later." : err.message;
      break;
    }
  }
  await chrome.storage.local.set({ unsent: Object.fromEntries(Object.entries(unsent).slice(-200)), problem });
}

chrome.runtime.onMessage.addListener(({ report }, sender) => {
  if (!report) return;
  // A player inside a frame knows neither the name nor the address of the page around it.
  if (!report.top) Object.assign(report, { url: sender.tab?.url ?? report.url, page: sender.tab?.title ?? report.page });
  void inTurn(() => flush(report, sender.tab?.id));
});

const idFor = (origin) => `site ${origin}`;

async function startCounting(match) {
  await chrome.scripting.registerContentScripts([{ id: idFor(match), matches: [match], js: ["track.js"], allFrames: true, persistAcrossSessions: true }]).catch(() => {});
  for (const tab of await chrome.tabs.query({ url: match })) await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["track.js"] }).catch(() => {});
}

// Asking for permission can close the window that asked, so the rest of the work happens here.
chrome.permissions.onAdded.addListener(async ({ origins = [] }) => { for (const match of origins) await startCounting(match); });
chrome.permissions.onRemoved.addListener(({ origins = [] }) => { for (const match of origins) chrome.scripting.unregisterContentScripts({ ids: [idFor(match)] }).catch(() => {}); });

chrome.runtime.onStartup.addListener(() => inTurn(() => flush(null)));
chrome.runtime.onInstalled.addListener(() => { void chrome.action.setBadgeBackgroundColor({ color: "#4a5bd0" }); void chrome.action.setBadgeTextColor({ color: "#ffffff" }); });
