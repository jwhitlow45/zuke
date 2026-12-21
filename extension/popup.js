const $ = (id) => document.getElementById(id);
const { origin } = await fetch("connection.json").then((r) => r.json());
$("open").href = origin;

const line = (tag, content, className = "") => Object.assign(document.createElement(tag), { textContent: content, className });
const minutes = (seconds) => (seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`);

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const address = tab?.url && /^https?:/.test(tab.url) ? new URL(tab.url) : null;
const builtIn = chrome.runtime.getManifest().content_scripts.flatMap((s) => s.matches).map((m) => m.split("/")[2].replace("*.", ""));
const counted = address && builtIn.some((host) => address.hostname === host || address.hostname.endsWith(`.${host}`));

const match = address && { origins: [`${address.protocol}//${address.hostname}/*`] };

async function show() {
  const [{ now, problem }, added] = await Promise.all([chrome.storage.local.get(["now", "problem"]), match && chrome.permissions.contains(match)]);
  $("problem").hidden = !problem;
  $("problem").textContent = problem ?? "";
  const offered = address && !counted && address.origin !== origin;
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
  $("site").onclick = async () => { await (added ? chrome.permissions.remove(match) : chrome.permissions.request(match)); await show(); };
}

await show();
chrome.storage.onChanged.addListener(show);
