import { addressOf, bookItem, mediaItem, songItem, youtubeItem } from "./items";
import { linkName, SPOTIFY_MUSIC, SPOTIFY_PODCASTS } from "./places";

/** Where an entry opens again: in Zuke's own player, and in the site or app it came from. */
export type Opening = { zuke: string | null; site: { name: string; url: string } | null };

/** What the server knows about an entry and its connection. The connection's details never reach the browser. */
export type OpenFrom = {
  source: string;
  library?: string | null;
  url: string | null;
  media_ref: Record<string, string> | null;
  connection: { id: string; type: string; url: string | null; machine: string | null } | null;
};

/** Media servers whose videos play inside Zuke. */
const LIBRARIES = ["plex", "jellyfin", "emby"];

/** Reviews of a day have no page of their own there. */
const CARD_SITES: Record<string, { name: string; url: string }> = {
  wanikani: { name: "WaniKani", url: "https://www.wanikani.com/dashboard" },
  jpdb: { name: "jpdb", url: "https://jpdb.io/" },
  mochi: { name: "Mochi", url: "https://app.mochi.cards/" },
};

/** A server reached by a name without a dot, such as a Docker service or localhost, only works from Zuke's own server. */
function reachable(address: string | null | undefined): string | null {
  if (!address || !URL.canParse(address)) return null;
  const url = new URL(address);
  return url.hostname.includes(".") ? url.href.replace(/(?<!\/)\/+$/, "") : null;
}

function atSource({ source, library, media_ref, connection: c }: OpenFrom): Opening["site"] {
  const [kind, id] = Object.entries(media_ref ?? {})[0] ?? [];
  if (kind === "youtube" && id) return { name: "YouTube", url: `https://www.youtube.com/watch?v=${encodeURIComponent(id)}` };
  if (kind === "spotify" && id) return { name: "Spotify", url: `https://open.spotify.com/${library === SPOTIFY_PODCASTS ? "episode" : "track"}/${encodeURIComponent(id)}` };
  if (CARD_SITES[source]) return CARD_SITES[source];
  if (!id || !c || c.type !== kind) return null;
  // Plex's web app finds the server by its id wherever the person is, unlike the address Zuke uses.
  if (kind === "plex" && c.machine) return { name: "Plex", url: `https://app.plex.tv/desktop/#!/server/${c.machine}/details?key=${encodeURIComponent(`/library/metadata/${id}`)}` };
  const server = reachable(c.url);
  if (!server) return null;
  if (kind === "jellyfin") return { name: "Jellyfin", url: `${server}/web/#/details?id=${encodeURIComponent(id)}` };
  if (kind === "emby") return { name: "Emby", url: `${server}/web/index.html#!/item?id=${encodeURIComponent(id)}` };
  if (kind === "audiobookshelf") return { name: "Audiobookshelf", url: `${server}/item/${encodeURIComponent(id.split("/")[0]!)}` };
  return null;
}

export function opening(entry: OpenFrom): Opening {
  const [kind, id] = Object.entries(entry.media_ref ?? {})[0] ?? [];
  const c = entry.connection;
  const zuke =
    kind === "youtube" && id ? addressOf(youtubeItem(id))
    : kind === "spotify" && id && entry.library === SPOTIFY_MUSIC ? addressOf(songItem(id))
    : kind === "book" && id ? addressOf(bookItem(id))
    : id && c && c.type === kind && LIBRARIES.includes(kind!) ? addressOf(mediaItem(c.id, id))
    : null;
  const named = entry.url && linkName(entry.url);
  return { zuke, site: named ? { name: named, url: entry.url! } : atSource(entry) };
}
