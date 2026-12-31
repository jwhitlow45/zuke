/** Names and form fields for every source. No server code, so the browser can import it. */

export type Field = {
  key: string;
  label: string;
  placeholder?: string;
  /** What it says before anyone types. */
  start?: string;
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
  /** Keeps decks inside others. */
  nested?: boolean;
  /** Can bring in what was played before it was connected. */
  history?: boolean;
  /** Can be given subtitles that did not come with a video. */
  takesSubtitles?: boolean;
  /** Can receive saved words as flashcards. */
  words?: boolean;
  /** Says what is on every card of a deck. */
  cards?: boolean;
  /** Connected by signing in on the service's own site. */
  signIn?: boolean;
  /** Only makes sense for one target language. */
  language?: string;
};

export const CATALOG: CatalogEntry[] = [
  {
    type: "plex", label: "Plex", summary: "Logs what you play on any device. No Plex\u00a0Pass\u00a0needed.", mediaServer: true, history: true, takesSubtitles: true,
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:32400", inputMode: "url" },
      { key: "secret", label: "Token", secret: true, help: "In Plex Web, open any item, choose Get\u00a0Info, then View\u00a0XML. The token is at the end of the address, after X-\u2060Plex-\u2060Token=." },
    ],
  },
  {
    type: "jellyfin", label: "Jellyfin", summary: "Logs what you play on any\u00a0device.", mediaServer: true, history: true,
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:8096", inputMode: "url" },
      { key: "secret", label: "API key", secret: true, help: "In Jellyfin, open Dashboard, then API\u00a0Keys, and add\u00a0one." },
    ],
  },
  {
    type: "emby", label: "Emby", summary: "Logs what you play on any\u00a0device.", mediaServer: true, history: true,
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:8096", inputMode: "url" },
      { key: "secret", label: "API key", secret: true, help: "In Emby, open Settings, then API\u00a0Keys, and add\u00a0one." },
    ],
  },
  {
    type: "youtube-tv", label: "YouTube on TV", summary: "Logs what you play in the YouTube app on a TV or\u00a0console.",
    fields: [{ key: "code", label: "TV code", placeholder: "123 456 789 012", inputMode: "numeric", help: "On the TV, open YouTube, then Settings, then Link with\u00a0TV\u00a0code." }],
  },
  {
    type: "youtube-playlist", label: "YouTube playlist", summary: "For the YouTube app on a phone. Logs each video you add to a playlist, at full\u00a0length.",
    fields: [{ key: "url", label: "Playlist link", placeholder: "https://www.youtube.com/playlist?list=...", inputMode: "url", help: "The playlist must be public or\u00a0unlisted." }],
  },
  {
    type: "audiobookshelf", label: "Audiobookshelf", summary: "Logs audiobooks and podcasts, including past\u00a0sessions.",
    fields: [
      { key: "url", label: "Server address", placeholder: "http://192.168.1.10:13378", inputMode: "url" },
      { key: "secret", label: "API token", secret: true, help: "In Audiobookshelf, open Settings, then API\u00a0Keys, and add one for your user." },
    ],
  },
  {
    type: "spotify", label: "Spotify", summary: "Logs podcasts, and songs if turned on. Needs\u00a0Premium.", signIn: true,
    fields: [
      { key: "clientId", label: "Client ID", help: "In that app's\u00a0settings." },
      { key: "secret", label: "Client secret", secret: true },
      { key: "songs", label: "Songs", options: [{ value: "", label: "Do not count" }, { value: "count", label: "Count songs in your languages" }] },
    ],
  },
  {
    type: "jimaku", label: "Jimaku", summary: "Finds Japanese subtitles for videos on your media server that have\u00a0none.", language: "ja",
    fields: [{ key: "secret", label: "API key", secret: true, help: "Make a free account on jimaku.cc. On its Account\u00a0page, generate an API\u00a0key." }],
  },
  {
    type: "subdl", label: "SubDL", summary: "Finds subtitles in many languages for videos on your media server that have\u00a0none.",
    fields: [{ key: "secret", label: "API key", secret: true, help: "Make a free account on subdl.com. The key is on its API\u00a0page." }],
  },
  {
    type: "anki", label: "Anki", summary: "Logs past and new reviews from every device. Turns saved words into\u00a0cards.", decks: true, nested: true, words: true, cards: true,
    fields: [
      { key: "url", label: "AnkiConnect address", placeholder: "http://192.168.1.20:8765", inputMode: "url", help: "Install the AnkiConnect\u00a0add-on (code 2055492159). In its config, set webBindAddress to 0.0.0.0, then restart\u00a0Anki. Zuke syncs only while Anki is\u00a0open." },
      { key: "secret", label: "AnkiConnect API key", secret: true, optional: true, help: "Without one, every device on your network can use AnkiConnect. Set apiKey in the add-on's config, and enter the same value\u00a0here." },
    ],
  },
  {
    type: "jpdb", label: "jpdb", summary: "Logs reviews. Time is measured in\u00a0Zuke, and estimated for answers given on their\u00a0site. Reviews can be done in\u00a0Zuke. Adds saved words to a\u00a0deck.", words: true, language: "ja",
    fields: [
      { key: "secret", label: "API key", secret: true, help: "In jpdb, open Settings. The key is at the bottom of the\u00a0page." },
      { key: "secondsPerAnswer", label: "Seconds per answer", placeholder: "8", optional: true, inputMode: "numeric" },
    ],
  },
  {
    type: "mochi", label: "Mochi", summary: "Logs past and new reviews. Turns saved words into\u00a0cards.", decks: true, nested: true, words: true,
    fields: [{ key: "secret", label: "API key", secret: true, help: "In Mochi, open Account\u00a0Settings, then API\u00a0Keys." }],
  },
  {
    type: "wanikani", label: "WaniKani", summary: "Logs reviews. Time is measured in\u00a0Zuke, and estimated for answers given on their\u00a0site. Reviews and lessons can be done in\u00a0Zuke.", language: "ja",
    fields: [
      { key: "secret", label: "API token", secret: true, help: "In WaniKani, open Settings, then API\u00a0Tokens. A read-only token logs reviews. Studying in Zuke takes one that may create reviews and start\u00a0assignments." },
      { key: "secondsPerAnswer", label: "Seconds per answer", placeholder: "5", optional: true, inputMode: "numeric" },
    ],
  },
];

/** Anki on the same computer as the desktop app, where the add-on works as it comes and nobody else can reach it. */
const ANKI_HERE: Field[] = [
  { key: "url", label: "AnkiConnect address", start: "http://127.0.0.1:8765", inputMode: "url", help: "Install the AnkiConnect\u00a0add-on (code 2055492159), then restart\u00a0Anki. Zuke syncs only while Anki is\u00a0open." },
  { key: "secret", label: "AnkiConnect API key", secret: true, optional: true, help: "The apiKey in the add-on's config, if you set\u00a0one." },
];
export const catalogFor = (desktop: boolean) => (desktop ? CATALOG.map((c) => (c.type === "anki" ? { ...c, fields: ANKI_HERE } : c)) : CATALOG);

const OTHER_LABELS: Record<string, string> = {
  manual: "Logged by hand", youtube: "YouTube", player: "Watched in Zuke", reader: "Read in Zuke", timer: "Timer", api: "API", import: "Import", netflix: "Netflix",
  link: "Link", anilist: "AniList", podcast: "Podcast", browser: "Browser",
};

export const sourceLabel = (type: string) => CATALOG.find((c) => c.type === type)?.label ?? OTHER_LABELS[type] ?? type;

/** The servers whose videos play inside Zuke. */
export const MEDIA_SERVERS = CATALOG.filter((c) => c.mediaServer).map((c) => c.type);
/** The apps whose decks can be looked after in Zuke. */
export const WITH_DECKS = CATALOG.filter((c) => c.words).map((c) => c.type);
/** The apps whose cards can be looked through in Zuke. */
export const WITH_CARDS = CATALOG.filter((c) => c.cards).map((c) => c.type);
/** The apps that keep decks inside others. */
export const NESTED = CATALOG.filter((c) => c.nested).map((c) => c.type);
/** The apps that say which deck a review was in, so that each deck can count as a language. */
export const BY_DECK = CATALOG.filter((c) => c.decks).map((c) => c.type);
