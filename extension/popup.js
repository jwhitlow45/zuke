const $ = (id) => document.getElementById(id);
const line = (tag, content, className = "") => Object.assign(document.createElement(tag), { textContent: content, className });
const minutes = (seconds) => (seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`);

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const address = tab?.url && /^https?:/.test(tab.url) ? new URL(tab.url) : null;
const builtIn = chrome.runtime.getManifest().content_scripts.flatMap((s) => s.matches).map((m) => m.split("/")[2].replace("*.", ""));
const counted = address && builtIn.some((host) => address.hostname === host || address.hostname.endsWith(`.${host}`));

const match = address && { origins: [everythingOn(address)] };

/** Whether the page in front is a Zuke. A click on the icon is what allows looking. */
const onZuke = async () => {
  if (!address) return false;
  const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.querySelector('meta[name="application-name"]')?.content }).catch(() => []);
  return result === "Zuke";
};

async function showConnecting() {
  const here = await onZuke();
  $("now").replaceChildren(line("p", here ? "Connect this browser, and Zuke counts what you watch in it." : "Open Zuke in this browser, then click this icon again."));
  $("site").hidden = !here;
  if (!here) return;
  // Kept before the click: the browser closes this window to ask for permission, and only allows asking right after a click.
  await chrome.storage.local.set({ offer: { origin: address.origin, tab: tab.id } });
  $("site").textContent = `Connect to ${address.host}`;
  $("site").onclick = async () => { if (await chrome.permissions.request(match)) await chrome.runtime.sendMessage({ connect: true }); };
}

/** Pointing at words works on the sites built in, and on every other one once that is allowed. */
async function showWords() {
  const on = Boolean((await chrome.storage.local.get(LOOKUP))[LOOKUP]) && (await chrome.permissions.contains({ origins: EVERYWHERE }));
  $("words").hidden = false;
  $("everywhere").ariaChecked = String(on);
  $("everywhere").onclick = async () => {
    if (on) await chrome.runtime.sendMessage({ everywhere: false });
    else if (await chrome.permissions.request({ origins: EVERYWHERE })) await chrome.runtime.sendMessage({ everywhere: true });
    await show();
  };
  $("how").textContent = on || counted || !address ? "Hold Shift and point at a\u00a0word." : "On this site, select a word and right\u00a0click\u00a0it.";
}

async function show() {
  const [{ now, problem, worn }, added, zuke] = await Promise.all([chrome.storage.local.get(["now", "problem", "worn"]), match && chrome.scripting.getRegisteredContentScripts({ ids: [idFor(match.origins[0])] }).then((found) => found.length > 0), connection()]);
  if (worn) $("icon").src = worn.picture;
  $("problem").hidden = !problem;
  $("problem").textContent = problem ?? "";
  $("open").hidden = !zuke;
  if (!zuke) return showConnecting();
  $("open").href = zuke.origin;
  await showWords();
  const offered = address && !counted && address.origin !== zuke.origin;
  // A report comes every 15 seconds, so an older one is about something that stopped.
  if (now && Date.now() - now.at < 40_000) {
    $("now").replaceChildren(line("strong", now.title ?? "Playing"), line("p", now.tracked ? `Counting, ${minutes(now.seconds)} so far` : "Not counted", now.tracked ? "on" : ""));
    if (now.reason) $("now").append(line("p", now.reason));
  } else {
    $("now").replaceChildren(line("p", offered && !added ? "Zuke does not look at this site." : counted || added ? "Play something, and Zuke counts it." : "Open a video, and Zuke counts it."));
  }
  $("site").hidden = !offered;
  if (!offered) return;
  $("site").textContent = `${added ? "Stop counting" : "Count"} ${address.hostname.replace(/^www\./, "")}`;
  $("site").onclick = async () => {
    if (added) await chrome.runtime.sendMessage({ stop: match.origins[0] });
    else if (await chrome.permissions.request(match)) await chrome.runtime.sendMessage({ count: match.origins[0] });
    await show();
  };
}

await show();
chrome.storage.onChanged.addListener((changes) => { if (!("offer" in changes) || Object.keys(changes).length > 1) void show(); });
