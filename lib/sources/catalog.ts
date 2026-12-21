/** Names and form fields for every source. No server code, so the browser can import it. */

export type Field = {
  key: string;
  label: string;
  placeholder?: string;
  help?: string;
  secret?: boolean;
  optional?: boolean;
  inputMode?: "url" | "numeric";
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
  /** Only makes sense for one target language. */
  language?: string;
};

export const CATALOG: CatalogEntry[] = [
  {
    type: "plex", label: "Plex", summary: "Everything you play, on any device. No Plex Pass needed.", mediaServer: true,
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:32400", inputMode: "url" },
      { key: "secret", label: "Token", secret: true, help: "In Plex Web, open any item, choose Get Info, then View XML. The token is at the end of the address, after X-Plex-Token=." },
    ],
  },
  {
    type: "jellyfin", label: "Jellyfin", summary: "Everything you play, on any device.", mediaServer: true,
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:8096", inputMode: "url" },
      { key: "secret", label: "API key", secret: true, help: "In Jellyfin, open Dashboard, then API Keys, and add one." },
    ],
  },
  {
    type: "emby", label: "Emby", summary: "Everything you play, on any device.", mediaServer: true,
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:8096", inputMode: "url" },
      { key: "secret", label: "API key", secret: true, help: "In Emby, open Settings, then API Keys, and add one." },
    ],
  },
  {
    type: "youtube-tv", label: "YouTube on TV", summary: "Follows the YouTube app on your TV or console.",
    fields: [{ key: "code", label: "TV code", placeholder: "123 456 789 012", inputMode: "numeric", help: "On the TV, open YouTube, then Settings, then Link with TV code. Your TV may say that Zuke connected." }],
  },
  {
    type: "youtube-playlist", label: "YouTube playlist", summary: "Logs every video you save to a playlist. Best option for the phone app.",
    fields: [{ key: "url", label: "Playlist link", placeholder: "https://www.youtube.com/playlist?list=...", inputMode: "url", help: "The playlist must be public or unlisted. Checked every 10 minutes." }],
  },
  {
    type: "audiobookshelf", label: "Audiobookshelf", summary: "Audiobook and podcast listening time, including past sessions.",
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:13378", inputMode: "url" },
      { key: "secret", label: "API token", secret: true, help: "In Audiobookshelf, open Settings, then API Keys, and add one for your user." },
    ],
  },
  {
    type: "anki", label: "Anki", summary: "Review time per deck, including past reviews and ones done on your phone.", decks: true,
    fields: [
      { key: "url", label: "AnkiConnect address", placeholder: "http://192.168.1.20:8765", inputMode: "url", help: "Install the AnkiConnect add-on (code 2055492159). In its config, set webBindAddress to 0.0.0.0 so Zuke can reach it. It answers only while Anki is open." },
      { key: "secret", label: "AnkiConnect API key", secret: true, optional: true, help: "Recommended. Set apiKey in the add-on's config, and enter the same value here." },
    ],
  },
  {
    type: "wanikani", label: "WaniKani", summary: "Counts answers. Time is estimated, because WaniKani does not record it.", language: "ja",
    fields: [
      { key: "secret", label: "API token", secret: true, help: "In WaniKani, open Settings, then API Tokens. A read-only token is enough." },
      { key: "secondsPerAnswer", label: "Seconds per answer", placeholder: "5", optional: true, inputMode: "numeric" },
    ],
  },
];

const OTHER_LABELS: Record<string, string> = {
  manual: "Logged by hand", youtube: "YouTube", player: "Watched in Zuke", timer: "Timer", api: "API", import: "Import", netflix: "Netflix",
  link: "Link", anilist: "AniList", podcast: "Podcast",
};

export const sourceLabel = (type: string) => CATALOG.find((c) => c.type === type)?.label ?? OTHER_LABELS[type] ?? type;
