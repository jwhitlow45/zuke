/** Names and form fields for every source. No server code, so the browser can import it. */

export type Field = {
  key: string;
  label: string;
  placeholder?: string;
  help?: string;
  secret?: boolean;
  optional?: boolean;
  inputMode?: "url" | "numeric";
  /** Shown as a list to choose from. The first one is the default. */
  options?: { value: string; label: string }[];
};

export type CatalogEntry = {
  type: string;
  label: string;
  summary: string;
  fields: Field[];
  /** Offers the "who is watching" and per library choices after a test. */
  mediaServer?: boolean;
  /** Offers the deck and language choices after a test. */
  decks?: boolean;
  /** Can bring in what was played before it was connected. */
  history?: boolean;
  /** Can receive saved words as flashcards. */
  words?: boolean;
  /** Connected by signing in on the service's own site. */
  signIn?: boolean;
  /** Only makes sense for one target language. */
  language?: string;
};

export const CATALOG: CatalogEntry[] = [
  {
    type: "plex", label: "Plex", summary: "Everything you play, on any device. No Plex Pass needed.", mediaServer: true, history: true,
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:32400", inputMode: "url" },
      { key: "secret", label: "Token", secret: true, help: "In Plex Web, open any item, choose Get\u00a0Info, then View\u00a0XML. The token is at the end of the address, after X-\u2060Plex-\u2060Token=." },
    ],
  },
  {
    type: "jellyfin", label: "Jellyfin", summary: "Everything you play, on any device.", mediaServer: true, history: true,
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:8096", inputMode: "url" },
      { key: "secret", label: "API key", secret: true, help: "In Jellyfin, open Dashboard, then API\u00a0Keys, and add\u00a0one." },
    ],
  },
  {
    type: "emby", label: "Emby", summary: "Everything you play, on any device.", mediaServer: true, history: true,
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:8096", inputMode: "url" },
      { key: "secret", label: "API key", secret: true, help: "In Emby, open Settings, then API\u00a0Keys, and add\u00a0one." },
    ],
  },
  {
    type: "youtube-tv", label: "YouTube on TV", summary: "Follows the YouTube app on your TV or console.",
    fields: [{ key: "code", label: "TV code", placeholder: "123 456 789 012", inputMode: "numeric", help: "On the TV, open YouTube, then Settings, then Link with\u00a0TV\u00a0code. Your TV may say that Zuke connected." }],
  },
  {
    type: "youtube-playlist", label: "YouTube playlist", summary: "Logs every video you save to a playlist. Best option for the phone app.",
    fields: [{ key: "url", label: "Playlist link", placeholder: "https://www.youtube.com/playlist?list=...", inputMode: "url", help: "The playlist must be public or unlisted. Checked every 10\u00a0minutes." }],
  },
  {
    type: "audiobookshelf", label: "Audiobookshelf", summary: "Audiobook and podcast listening time, including past sessions.",
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:13378", inputMode: "url" },
      { key: "secret", label: "API token", secret: true, help: "In Audiobookshelf, open Settings, then API\u00a0Keys, and add one for your user." },
    ],
  },
  {
    type: "spotify", label: "Spotify", summary: "Podcasts in your language, and songs if you want them counted. Needs Premium.", signIn: true,
    fields: [
      { key: "clientId", label: "Client ID", help: "Make a free app at developer.spotify.com/dashboard. Tick Web\u00a0API there, and add the redirect address shown above." },
      { key: "secret", label: "Client secret", secret: true },
      { key: "songs", label: "Songs", options: [{ value: "", label: "Do not count" }, { value: "count", label: "Count songs in my languages" }] },
    ],
  },
  {
    type: "jimaku", label: "Jimaku", summary: "Finds Japanese subtitles for shows and films on your media server that have none, and fits their timing.", language: "ja",
    fields: [{ key: "secret", label: "API key", secret: true, help: "Make a free account on jimaku.cc. On its Account\u00a0page, generate an API\u00a0key." }],
  },
  {
    type: "anki", label: "Anki", summary: "Review time per deck, including past reviews and ones done on your phone. Can receive the words you save.", decks: true, words: true,
    fields: [
      { key: "url", label: "AnkiConnect address", placeholder: "http://192.168.1.20:8765", inputMode: "url", help: "Install the AnkiConnect\u00a0add-on (code 2055492159). In its config, set webBindAddress to 0.0.0.0 so Zuke can reach it. It answers only while Anki is\u00a0open." },
      { key: "secret", label: "AnkiConnect API key", secret: true, optional: true, help: "Recommended. Set apiKey in the add-on's config, and enter the same value\u00a0here." },
    ],
  },
  {
    type: "jpdb", label: "jpdb", summary: "Receives the words you save, with their sentences.", words: true, language: "ja",
    fields: [{ key: "secret", label: "API key", secret: true, help: "In jpdb, open Settings. The key is at the bottom of the\u00a0page." }],
  },
  {
    type: "mochi", label: "Mochi", summary: "Receives the words you save as cards.", words: true,
    fields: [{ key: "secret", label: "API key", secret: true, help: "In Mochi, open Account\u00a0Settings, then API\u00a0Keys." }],
  },
  {
    type: "wanikani", label: "WaniKani", summary: "Counts answers. Time is estimated, because WaniKani does not record it.", language: "ja",
    fields: [
      { key: "secret", label: "API token", secret: true, help: "In WaniKani, open Settings, then API\u00a0Tokens. A read-only token is\u00a0enough." },
      { key: "secondsPerAnswer", label: "Seconds per answer", placeholder: "5", optional: true, inputMode: "numeric" },
    ],
  },
];

const OTHER_LABELS: Record<string, string> = {
  manual: "Logged by hand", youtube: "YouTube", player: "Watched in Zuke", timer: "Timer", api: "API", import: "Import", netflix: "Netflix",
  link: "Link", anilist: "AniList", podcast: "Podcast", browser: "Browser",
};

/** Sources that cover several things worth telling apart, which their entries name as the library. */
export const SPLIT_SOURCES = ["browser", "spotify"];

export function sourceLabel(type: string, library?: string | null): string {
  if (library && type === "browser") return `${library}\u00a0(browser)`;
  if (library && SPLIT_SOURCES.includes(type)) return library;
  return CATALOG.find((c) => c.type === type)?.label ?? OTHER_LABELS[type] ?? type;
}

/** The apps whose decks can be looked after in Zuke. */
export const WITH_DECKS = CATALOG.filter((c) => c.words).map((c) => c.type);
