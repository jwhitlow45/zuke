/**
 * Where to report to. The download for Chrome brings this along. The one for
 * Firefox goes through Mozilla to be signed, so it holds no address and no key,
 * and gets both from the Zuke page it is connected on.
 */
const brought = fetch(chrome.runtime.getURL("connection.json")).then((r) => r.json()).catch(() => null);
const connection = async () => (await brought) ?? (await chrome.storage.local.get("connection")).connection ?? null;

/** Browsers give permission for a whole host, whatever the port. */
const everythingOn = ({ protocol, hostname }) => `${protocol}//${hostname}/*`;

/** The name a site somebody added is registered under. */
const idFor = (match) => `site ${match}`;

/** What looking words up on every site needs, and the name it is registered under. */
const EVERYWHERE = ["https://*/*", "http://*/*"], LOOKUP = "lookup";
