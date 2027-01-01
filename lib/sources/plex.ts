import { judge, type NewEntry } from "../entries";
import { chaptersIn } from "../chapters";
import type { Playing } from "../live";
import { guessOriginalLanguage, trackLanguage } from "../languages";
import { filmSeconds } from "../links";
import { matroskaSubtitles, type RemoteFile } from "../matroska";
import { Missing, openStream, requestBytes, requestJson } from "../net";
import { convertedRate, limitsFor, pictureOf } from "../quality";
import { decodeSubtitles, readSubtitles } from "../subtitles";
import { WATCHED_FROM } from "../upNext";
import { asShows, episodeTitle, join, str, wholeFirst, type Connection, type Library, type LibraryItem, type Playback, type Source } from "./types";

/**
 * Plex, by asking the server what is playing.
 *
 * Polling rather than webhooks, because webhooks need a paid Plex Pass and do
 * not say which audio track was chosen.
 */

type Tag = { tag: string };
type Stream = { streamType: number; codec?: string; key?: string; forced?: boolean; displayTitle?: string; languageCode?: string; languageTag?: string; title?: string; selected?: boolean; id?: string | number };
type Metadata = {
  ratingKey: string;
  type: string;
  title: string;
  grandparentTitle?: string;
  grandparentRatingKey?: string;
  grandparentKey?: string;
  parentRatingKey?: string;
  parentTitle?: string;
  parentIndex?: number;
  index?: number;
  originalTitle?: string;
  librarySectionTitle?: string;
  originallyAvailableAt?: string;
  sessionKey?: string;
  duration?: number;
  viewedAt?: number;
  viewOffset?: number;
  /** How many videos are in a playlist. */
  leafCount?: number;
  viewCount?: number;
  addedAt?: number;
  lastViewedAt?: number;
  Genre?: Tag[];
  Country?: Tag[];
  Guid?: { id: string }[];
  Media?: { selected?: boolean; bitrate?: number; width?: number; height?: number; Part?: { id: number; key: string; container?: string; selected?: boolean; Stream?: Stream[] }[] }[];
  Chapter?: { tag?: string; startTimeOffset?: number }[];
  /** What Plex found by itself: intros, credits, and commercials. */
  Marker?: { type?: string; startTimeOffset?: number; endTimeOffset?: number }[];
  User?: { id?: string; title?: string };
  Player?: { state?: string; machineIdentifier?: string };
};
type Container = { MediaContainer: { machineIdentifier?: string; generalDecisionCode?: number; generalDecisionText?: string; Metadata?: Metadata[]; Account?: { id: number; name: string }[]; Directory?: { key?: string; title: string; type: string }[]; Hub?: { type: string; Metadata?: Metadata[] }[] } };

const PLAYER = "zuke";
const PLAYABLE = ["episode", "movie", "clip"];
const headers = (c: Connection) => ({ Accept: "application/json", "X-Plex-Token": c.secret, "X-Plex-Client-Identifier": PLAYER, "X-Plex-Product": "Zuke", "X-Plex-Device-Name": "Zuke", "X-Plex-Platform": "Safari" });
const address = (c: Connection, path: string) => join(str(c.config, "url"), path);
const get = (c: Connection, path: string) => requestJson<Container>(address(c, path), { allowPrivate: c.allow_private, headers: headers(c) });

async function change(c: Connection, method: "POST" | "PUT" | "DELETE", path: string, body?: Buffer): Promise<void> {
  const { status } = await requestBytes(address(c, path), { allowPrivate: c.allow_private, headers: headers(c), method, body });
  if (status === 401 || status === 403) throw new Error("Plex refused the token.");
  if (status === 404) throw new Missing("Plex does not have that anymore.");
  if (status < 200 || status >= 300) throw new Error(`Plex answered with status ${status}.`);
}

/** The version of it that plays, where there are several. */
const mediaOf = (m: Metadata | undefined) => m?.Media?.find((x) => x.selected) ?? m?.Media?.[0];
const partOf = (m: Metadata | undefined) => {
  const media = mediaOf(m);
  return media?.Part?.find((x) => x.selected) ?? media?.Part?.[0];
};
const placeOf = <T,>(one: T | undefined, all: T[] = []) => String(one ? all.indexOf(one) : 0);
const streams = (m: Metadata | undefined): Stream[] => partOf(m)?.Stream ?? [];
const pictureIn = (m: Metadata | undefined) => {
  const media = mediaOf(m), picture = pictureOf(media?.width, media?.height, media?.bitrate);
  return { ...picture, ...(picture.rate ? { converted: convertedRate(picture.rate, picture.lines) } : {}) };
};
const chaptersFrom = ({ Chapter = [], Marker = [], duration }: Metadata) => chaptersIn(
  Chapter.map(({ tag, startTimeOffset = 0 }) => ({ title: tag, start: startTimeOffset / 1000 })),
  Marker.flatMap(({ type, startTimeOffset = 0, endTimeOffset }) => (type === "intro" || type === "credits" ? [{ kind: type, start: startTimeOffset / 1000, end: endTimeOffset && endTimeOffset / 1000 }] : [])),
  duration ? duration / 1000 : null,
);
const oneItem = async (c: Connection, id: string) => (await get(c, `/library/metadata/${numeric(id)}`)).MediaContainer.Metadata?.[0];

const idOn = (site: string, m: Metadata | undefined) => m?.Guid?.find((g) => g.id.startsWith(`${site}://`))?.id.slice(site.length + 3);

/** The name of subtitles that Zuke added. */
const OURS = "Zuke";
const isOurs = (x: Stream) => x.streamType === 3 && x.title === OURS && Boolean(x.key);

// Titles, genres, and the list of tracks do not change while something plays.
const details = new Map<string, { item?: Metadata; show?: Metadata }>();

async function describe(c: Connection, session: Metadata) {
  const key = `${c.id}:${session.ratingKey}`;
  const known = details.get(key);
  if (known) return known;
  const load = async (ratingKey: string | undefined) => {
    if (!ratingKey) return undefined;
    // A failure here only costs a hint, never the watched time itself.
    return get(c, `/library/metadata/${encodeURIComponent(ratingKey)}`).then((r) => r.MediaContainer.Metadata?.[0], () => undefined);
  };
  const [item, show] = await Promise.all([load(session.ratingKey), load(session.grandparentRatingKey)]);
  if (details.size > 200) details.clear();
  // Only a whole answer is kept, or one failure would hide what the show says about the language until a restart.
  if (item && (show || !session.grandparentRatingKey)) details.set(key, { item, show });
  return { item, show };
}

const titleOf = (m: Metadata) => (m.type === "episode" && m.parentIndex !== undefined && m.index !== undefined ? episodeTitle(m.parentIndex, m.index, m.title) : m.title);

const trackOf = (x: Stream) => ({ language: x.languageTag ?? x.languageCode ?? null, title: x.title ?? null, selected: x.selected === true });

const originalLanguageOf = (parent: Metadata | undefined, item?: Metadata) =>
  guessOriginalLanguage({
    titles: [parent?.originalTitle, item?.originalTitle],
    countries: parent?.Country?.map((t) => t.tag),
    genres: parent?.Genre?.map((t) => t.tag),
  });

/** Many items in one request. Anything deleted from the library since is simply absent. */
async function loadAll(c: Connection, keys: (string | undefined)[]): Promise<Map<string, Metadata>> {
  const wanted = [...new Set(keys.filter((k): k is string => Boolean(k) && /^\d+$/.test(k!)))];
  if (wanted.length === 0) return new Map();
  const found = await get(c, `/library/metadata/${wanted.join(",")}`).then((r) => r.MediaContainer.Metadata ?? [], (err: unknown) => {
    // How Plex says that it has none of them anymore.
    if (err instanceof Missing) return [];
    throw err;
  });
  return new Map(found.map((m) => [String(m.ratingKey), m]));
}

const search = async (c: Connection, text: string) => (await get(c, `/hubs/search?${new URLSearchParams({ query: text, limit: "10" })}`)).MediaContainer.Hub ?? [];

/** How long a film was that Plex has since deleted. It may be back as another file, and otherwise TMDB may know. */
async function deletedFilmLength(c: Connection, film: Metadata): Promise<number | null> {
  const year = (m: Metadata) => m.originallyAvailableAt?.slice(0, 4);
  const again = (await search(c, film.title).catch(() => [])).filter((h) => h.type === "movie").flatMap((h) => h.Metadata ?? [])
    .find((m) => m.duration && m.title.toLowerCase() === film.title.toLowerCase() && (!year(film) || !year(m) || year(film) === year(m)));
  const seconds = again ? again.duration! / 1000 : await filmSeconds(film.title, film.originallyAvailableAt).catch(() => null);
  return seconds && seconds * 1000;
}

const HISTORY_PAGE = 100;
/** Plex's history names the show by path, not by key. */
const keyIn = (path: string | undefined) => /\/library\/metadata\/(\d+)/.exec(path ?? "")?.[1];

const isAccount = (c: Connection, m: Metadata) => {
  const wanted = str(c.config, "account");
  // A server nobody has signed in to reports no user at all.
  return !wanted || !m.User?.title || m.User.title === wanted || String(m.User.id) === wanted;
};

const numeric = (id: string) => {
  if (!/^\d+$/.test(id)) throw new Error("That is not in this Plex library.");
  return id;
};

const libraryItem = (m: Metadata): LibraryItem => ({
  id: String(m.ratingKey), kind: m.type === "show" ? "show" : "video", title: titleOf(m), series: m.grandparentTitle ?? null, season: m.parentTitle ?? null, show: m.grandparentRatingKey ? String(m.grandparentRatingKey) : null,
  seconds: m.duration ? m.duration / 1000 : null, position: (m.viewOffset ?? 0) / 1000, watched: (m.viewCount ?? 0) > 0, special: m.parentIndex === 0,
});

const NEWEST = 40;
const MOST_BEGUN = 60;
const showItem = (episode: Metadata): LibraryItem => ({ id: String(episode.grandparentRatingKey), kind: "show", title: episode.grandparentTitle ?? episode.title, series: null, season: null, show: null, seconds: null, position: 0, watched: false });

const observed = (item: Metadata, show: Metadata | undefined) => ({
  category: "watching" as const, title: titleOf(item), series: item.grandparentTitle ?? null, library: item.librarySectionTitle ?? null, url: null,
  tracks: streams(item).filter((x) => x.streamType === 2).map(trackOf),
  originalLanguage: originalLanguageOf(show ?? item, item), subtitleLanguage: null, mediaRef: { plex: String(item.ratingKey) },
});

/** A video file on the server, read in pieces. */
const remoteFile = (c: Connection, path: string): RemoteFile => {
  const options = (range: string) => ({ allowPrivate: c.allow_private, headers: { ...headers(c), Range: range } });
  return {
    async read(start, length) {
      const reply = await requestBytes(address(c, path), { ...options(`bytes=${start}-${start + length - 1}`), maxBytes: length });
      if (reply.status !== 206) throw new Error(`Plex answered with status ${reply.status}.`);
      return reply.bytes;
    },
    async stream(start) {
      const reply = await openStream(address(c, path), { ...options(`bytes=${start}-`), timeoutMs: 15 * 60_000 });
      if (reply.status !== 206) throw new Error(`Plex answered with status ${reply.status}.`);
      return reply.body as AsyncIterable<Buffer>;
    },
  };
};

/** Whether a change is about the person somebody chose. The token belongs to the server's owner, so for anybody else it would be about the wrong one. Null when Plex does not name its owner. */
async function isOwners(c: Connection): Promise<boolean | null> {
  const wanted = str(c.config, "account");
  const owner = (await get(c, "/accounts")).MediaContainer.Account?.find((a) => a.id === 1)?.name;
  return !wanted || (owner ? wanted === owner : null);
}

/** Tells Plex where a video is, which also moves the place other apps resume from. */
const tellPlace = (c: Connection, id: string, { session, state, position, seconds }: Playback) => requestBytes(
  address(c, `/:/timeline?${new URLSearchParams({ ratingKey: numeric(id), key: `/library/metadata/${id}`, state, time: String(Math.round(position * 1000)), duration: String(Math.round(seconds * 1000)), hasMDE: "1" })}`),
  { allowPrivate: c.allow_private, headers: { ...headers(c), "X-Plex-Session-Identifier": session } },
);

/** From here on Plex takes a video for watched, unless its owner chose another share there. */
const PLAYED_FROM = 0.9;
/** Videos whose end is looked after right now. Two reports can come at once as somebody leaves, and each mark is a viewing of its own. */
const ending = new Set<string>();
/**
 * Marks a video that was watched to its end without Plex taking notice. Plex
 * counts one when a stream passes the point above. A stream that was only
 * opened after it, such as after a lost connection, with another quality, or on
 * the next day, passes nothing. Plex then ignores all it says and keeps the
 * place from before, so the last minutes seem to be left over for good. A place
 * from long before the end stays, since somebody may have opened a single line.
 */
async function countEnd(c: Connection, id: string, { position, seconds }: Playback): Promise<void> {
  const name = `${c.id}:${id}`;
  if (position < seconds * PLAYED_FROM || ending.has(name)) return;
  ending.add(name);
  try {
    const left = ((await oneItem(c, id))?.viewOffset ?? 0) / 1000;
    if (left >= seconds * WATCHED_FROM && left < position - 1) await library.mark(c, id, true);
  } finally {
    ending.delete(name);
  }
}

const library: Library = {
  headers,
  streamable: /^\/video\/:\/transcode\/universal\/session\/[\w-]+\/[\w-]+\/[\w-]+(\.\w+)*$/,
  pictures: (id, kind, width) => (kind === "show" ? ["art", "thumb"] : ["thumb", "art"]).map((what) => `/photo/:/transcode?${new URLSearchParams({ url: `/library/metadata/${numeric(id)}/${what}/1`, width: String(width), height: String((width * 9) / 16), minSize: "1" })}`),

  async shelf(c) {
    const items = ((await get(c, "/library/onDeck")).MediaContainer.Metadata ?? []).slice(0, MOST_BEGUN);
    // This list leaves out the audio tracks.
    const whole = await loadAll(c, items.flatMap((m) => [m.ratingKey, m.grandparentRatingKey].filter((k) => k !== undefined).map(String)));
    return items.map((m) => ({ item: libraryItem(m), observed: observed(whole.get(String(m.ratingKey)) ?? m, whole.get(String(m.grandparentRatingKey))) }));
  },
  async search(c, text) {
    return (await search(c, text)).filter((h) => ["show", "movie", "episode"].includes(h.type)).flatMap((h) => h.Metadata ?? []).map(libraryItem);
  },
  async newest(c) {
    const parts = ((await get(c, "/library/sections")).MediaContainer.Directory ?? []).filter((d) => d.type === "movie" || d.type === "show");
    const added = (await Promise.all(parts.map(async (part) => {
      const query = new URLSearchParams({ type: part.type === "show" ? "4" : "1", sort: "addedAt:desc", "X-Plex-Container-Start": "0", "X-Plex-Container-Size": "80" });
      return (await get(c, `/library/sections/${numeric(String(part.key))}/all?${query}`)).MediaContainer.Metadata ?? [];
    }))).flat().filter((m) => !m.viewCount).sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
    const groups = asShows(added, (m) => m.grandparentRatingKey).slice(0, NEWEST);
    // These lists leave out the audio tracks.
    const whole = await loadAll(c, groups.flatMap(([m]) => [String(m!.ratingKey), m!.grandparentRatingKey && String(m!.grandparentRatingKey)].filter((k) => k !== undefined)));
    return groups.map((group) => {
      const m = group[0]!, about = whole.get(String(m.ratingKey)) ?? m, show = whole.get(String(m.grandparentRatingKey));
      return { item: group.length > 1 ? showItem(m) : libraryItem(m), count: group.length, observed: { ...observed(about, show), library: about.librarySectionTitle ?? null } };
    });
  },
  async episodes(c, showId) {
    return ((await get(c, `/library/metadata/${numeric(showId)}/allLeaves`)).MediaContainer.Metadata ?? []).map(libraryItem);
  },
  async playlists(c) {
    return ((await get(c, "/playlists?playlistType=video")).MediaContainer.Metadata ?? []).map((m) => ({ id: String(m.ratingKey), title: m.title, count: m.leafCount ?? 0 }));
  },
  async playlist(c, id) {
    return ((await get(c, `/playlists/${numeric(id)}/items`)).MediaContainer.Metadata ?? []).filter((m) => PLAYABLE.includes(m.type)).map(libraryItem);
  },
  async video(c, id) {
    const item = (await get(c, `/library/metadata/${numeric(id)}?includeChapters=1&includeMarkers=1`)).MediaContainer.Metadata?.[0];
    if (!item) throw new Error("Plex does not have that anymore.");
    const [show, siblings] = await Promise.all([
      item.grandparentRatingKey ? get(c, `/library/metadata/${numeric(String(item.grandparentRatingKey))}`).then((r) => r.MediaContainer.Metadata?.[0], () => undefined) : undefined,
      item.parentRatingKey ? get(c, `/library/metadata/${numeric(String(item.parentRatingKey))}/children`).then((r) => r.MediaContainer.Metadata ?? [], () => []) : [],
    ]);
    // An episode has ids of its own, which are not those of its show.
    const whole = item.type === "episode" ? show : item;
    const at = siblings.findIndex((m) => String(m.ratingKey) === id), previous = siblings[at - 1], next = at >= 0 && siblings[at + 1];
    return {
      item: libraryItem(item), observed: observed(item, show), about: { names: [item.grandparentTitle ?? item.title, (show ?? item).originalTitle].filter((n) => n !== undefined), season: item.parentIndex ?? null, episode: item.type === "episode" ? (item.index ?? null) : null, aired: item.originallyAvailableAt ?? null, ids: { imdb: idOn("imdb", whole), tmdb: idOn("tmdb", whole) } }, picture: pictureIn(item), chapters: chaptersFrom(item), playedAt: item.lastViewedAt ? item.lastViewedAt * 1000 : null, previous: previous ? libraryItem(previous) : null, next: next ? libraryItem(next) : null,
      audio: streams(item).filter((x) => x.streamType === 2).map((x) => ({ id: String(x.id), label: x.title || x.displayTitle || "Audio" })),
    };
  },
  async play(c, id, { audio, session, hevc, exact, quality }) {
    const item = (await get(c, `/library/metadata/${numeric(id)}`)).MediaContainer.Metadata?.[0];
    const part = partOf(item);
    // Plex has no way to ask for a track just once. It remembers the choice, as it does in its own apps.
    if (audio && part && streams(item).some((x) => x.streamType === 2 && String(x.id) === audio && !x.selected))
      await requestBytes(address(c, `/library/parts/${part.id}?audioStreamID=${numeric(audio)}&allParts=1`), { allowPrivate: c.allow_private, headers: headers(c), method: "PUT" });
    // Everything else goes in the older container, which every browser plays without fuss.
    const picture = pictureIn(item), limits = limitsFor(quality, picture, exact);
    const codecs = hevc && !exact && !limits && streams(item).some((x) => x.streamType === 1 && x.codec === "hevc") ? "container=mp4&videoCodec=h264,hevc" : "container=mpegts&videoCodec=h264";
    // Video copied as it is can only be cut where the file has a keyframe, so a piece Plex starts after a jump begins
    // up to ten seconds before its place in the playlist. Converted video gets a keyframe at the start of every piece,
    // at about the bitrate it had. Plex's seek straight to a keyframe would undo that.
    const rate = limits?.rate ?? picture.converted;
    const converted = exact || limits ? { directStream: "0", fastSeek: "0", ...(rate ? { maxVideoBitrate: String(rate) } : {}), ...(limits ? { videoResolution: `${limits.width}x${limits.height}` } : {}) } : {};
    const query = new URLSearchParams({
      path: `/library/metadata/${id}`, mediaIndex: placeOf(mediaOf(item), item?.Media), partIndex: placeOf(part, mediaOf(item)?.Part), protocol: "hls", fastSeek: "1", directPlay: "0", directStream: "1", directStreamAudio: "1", subtitles: "none", videoQuality: "100", ...converted,
      session, "X-Plex-Session-Identifier": session, "X-Plex-Client-Profile-Extra": `add-transcode-target(type=videoProfile&context=streaming&protocol=hls&${codecs}&audioCodec=aac&replace=true)`,
    });
    // Newer servers refuse a stream nobody asked about first. The answer also says why, when there can be none.
    const { MediaContainer: decision } = await get(c, `/video/:/transcode/universal/decision?${query}`);
    if ((decision.generalDecisionCode ?? 0) >= 2000) throw new Error(`Plex cannot play this: ${decision.generalDecisionText ?? "it gave no reason"}`);
    return `/video/:/transcode/universal/start.m3u8?${query}`;
  },
  async report(c, id, playback) {
    const { session, state, position, seconds } = playback;
    const owners = position > 0 && seconds > 0 ? await isOwners(c) : false;
    const told = owners !== false && (await tellPlace(c, id, playback)).status === 200;
    await requestBytes(address(c, `/video/:/transcode/universal/${state === "stopped" ? "stop" : "ping"}?session=${encodeURIComponent(session)}`), { allowPrivate: c.allow_private, headers: { ...headers(c), "X-Plex-Session-Identifier": session } });
    if (told && owners) await countEnd(c, id, playback);
  },
  changes: async (c) => ((await isOwners(c)) ? { person: "owner", connection: c } : null),
  mark: (c, id, watched) => change(c, "PUT", `/:/${watched ? "scrobble" : "unscrobble"}?${new URLSearchParams({ identifier: "com.plexapp.plugins.library", key: numeric(id) })}`),
  async leaveAt(c, id, { position, seconds }) {
    const { status } = await tellPlace(c, id, { session: `zuke-${id}`, state: "stopped", position, seconds });
    if (status !== 200) throw new Error(`Plex answered with status ${status}.`);
  },
  hide: (c, id) => change(c, "PUT", `/actions/removeFromContinueWatching?ratingKey=${numeric(id)}`),
  async file(c, id, audio) {
    const item = (await get(c, `/library/metadata/${numeric(id)}`)).MediaContainer.Metadata?.[0];
    const part = partOf(item);
    if (!part) throw new Error("Plex does not have that anymore.");
    const sound = streams(item).filter((x) => x.streamType === 2);
    const track = sound.findIndex((x) => String(x.id) === audio);
    return { path: part.key, track: Math.max(0, track >= 0 ? track : sound.findIndex((x) => x.selected)) };
  },
  async subtitles(c, id, language) {
    const item = (await get(c, `/library/metadata/${numeric(id)}`)).MediaContainer.Metadata?.[0];
    const spoken = (track: Parameters<typeof trackLanguage>[0]) => language === null || trackLanguage(track) === language;
    const beside = streams(item)
      // Fitted by Zuke before, so there is nothing to learn from them about the timing of the video.
      .filter((x) => x.streamType === 3 && x.key && !(language === null && isOurs(x)) && spoken(trackOf(x)) && !/pgs|vobsub|dvd|dvb/i.test(x.codec ?? ""))
      .sort((a, b) => Number(isOurs(a)) - Number(isOurs(b)) || wholeFirst(a, b))[0];
    if (beside) return readSubtitles(decodeSubtitles((await requestBytes(address(c, beside.key!), { allowPrivate: c.allow_private, headers: headers(c) })).bytes, trackLanguage(trackOf(beside))));
    const part = partOf(item);
    if (!part || !/mkv|matroska|webm/i.test(part.container ?? part.key)) return null;
    return matroskaSubtitles(remoteFile(c, part.key), (tracks) => tracks.filter((t) => spoken({ title: t.name, language: t.language })).sort((a, b) => wholeFirst({ title: a.name, forced: a.forced }, { title: b.name, forced: b.forced }))[0]);
  },
  async addSubtitles(c, id, { language, srt, instead }) {
    const before = await oneItem(c, id), chosen = streams(before).find((x) => x.streamType === 3 && x.selected);
    if (instead) await library.removeSubtitles!(c, id, instead);
    // Without an ending on its name, Plex answers with an error.
    await change(c, "POST", `/library/metadata/${numeric(id)}/subtitles?${new URLSearchParams({ title: `${OURS}.srt`, format: "srt", language })}`, Buffer.from(srt));
    const after = await oneItem(c, id), old = streams(before).map((x) => String(x.id)).filter((x) => x !== instead);
    const added = streams(after).find((x) => isOurs(x) && !old.includes(String(x.id)));
    if (!added) throw new Error("Plex did not keep the subtitles.");
    // Plex shows what was added last. Whoever chose others keeps those.
    if (chosen && String(chosen.id) !== instead) await change(c, "PUT", `/library/parts/${partOf(after)!.id}?subtitleStreamID=${numeric(String(chosen.id))}&allParts=1`);
    return String(added.id);
  },
  async removeSubtitles(c, id, added) {
    // Asked first, because Plex could have given the id to something else by now.
    if (streams(await oneItem(c, id)).some((x) => isOurs(x) && String(x.id) === added)) await change(c, "DELETE", `/library/streams/${numeric(added)}`);
  },
};

export const plex: Source = {
  intervalSeconds: 15,
  library,

  async test(c) {
    const [accounts, sections] = await Promise.all([get(c, "/accounts"), get(c, "/library/sections")]);
    const libraries = (sections.MediaContainer.Directory ?? []).filter((d) => d.type !== "photo").map((d) => d.title);
    return {
      message: `Connected. Found ${libraries.length} ${libraries.length === 1 ? "library" : "libraries"}.`,
      accounts: (accounts.MediaContainer.Account ?? []).filter((a) => a.name).map((a) => ({ id: a.name, name: a.name })),
      libraries,
    };
  },

  server: async (c) => (await get(c, "/identity")).MediaContainer.machineIdentifier,

  async poll(c) {
    const sessions = (await get(c, "/status/sessions")).MediaContainer.Metadata ?? [];
    const playing: Playing[] = [];
    for (const s of sessions) {
      if (!["episode", "movie", "track", "clip"].includes(s.type) || !isAccount(c, s)) continue;
      // Zuke's own player reports its time itself.
      if (s.Player?.machineIdentifier === PLAYER) continue;
      const { item, show } = await describe(c, s);
      const live = streams(s);
      const audio = live.find((x) => x.streamType === 2 && x.selected) ?? live.find((x) => x.streamType === 2);
      const subtitle = live.find((x) => x.streamType === 3 && x.selected);
      // While transcoding, the session lists only the chosen tracks. The full
      // list, needed to recognize a dub, comes from the library.
      const all = streams(item).filter((x) => x.streamType === 2);
      const same = (x: Stream) => String(x.id) === String(audio?.id);
      const list = all.some(same) ? all.map((x) => ({ ...x, selected: same(x) })) : audio ? [{ ...audio, selected: true }, ...all.map((x) => ({ ...x, selected: false }))] : all;
      const parent = show ?? item;
      playing.push({
        key: [s.Player?.machineIdentifier ?? s.sessionKey, s.ratingKey, audio?.id ?? "", subtitle?.id ?? ""].join("/"),
        playing: s.Player?.state !== "paused",
        item: {
          category: s.type === "track" ? "listening" : "watching",
          title: titleOf(s),
          series: s.grandparentTitle ?? null,
          library: s.librarySectionTitle ?? null,
          url: null,
          tracks: list.map(trackOf),
          originalLanguage: originalLanguageOf(parent, s),
          subtitleLanguage: subtitle ? trackLanguage(trackOf(subtitle)) : "none",
          mediaRef: { plex: s.ratingKey },
        },
      });
    }
    // For links that open an item in Plex's own app, which finds the server by this id.
    const machine = c.state.machine ? undefined : await get(c, "/identity").then((r) => r.MediaContainer.machineIdentifier, () => undefined);
    return { playing, ...(machine && { state: { machine } }) };
  },

  /**
   * Plex notes what was finished and when, but not for how long or in which
   * language. So each one counts at full length, and the audio track is the one
   * Plex would play now, which it remembers from last time.
   */
  async history(c, context, { since, before, cursor }) {
    const start = typeof cursor === "number" ? cursor : 0;
    const wanted = str(c.config, "account");
    const account = (await get(c, "/accounts")).MediaContainer.Account?.find((a) => a.name === wanted || String(a.id) === wanted);
    if (wanted && !account) throw new Error(`Plex has no person named ${wanted}.`);
    const query = new URLSearchParams({ sort: "viewedAt:desc", "viewedAt<": String(Math.floor(before.getTime() / 1000)), "X-Plex-Container-Start": String(start), "X-Plex-Container-Size": String(HISTORY_PAGE) });
    if (since) query.set("viewedAt>", String(Math.floor(since.getTime() / 1000)));
    if (account) query.set("accountID", String(account.id));
    const rows = (await get(c, `/status/sessions/history/all?${query}`)).MediaContainer.Metadata ?? [];

    // Songs carry no language, and years of them would bury the review list.
    const viewed = rows.filter((r) => (r.type === "episode" || r.type === "movie") && r.viewedAt);
    const filmKey = (r: Metadata) => `${r.title} ${r.originallyAvailableAt}`;
    const showKey = (r: Metadata) => r.grandparentRatingKey ?? keyIn(r.grandparentKey);
    const [items, shows] = await Promise.all([loadAll(c, viewed.map((r) => r.ratingKey)), loadAll(c, viewed.map(showKey))]);
    // An episode deleted after watching still counts, at the length of its neighbors. A film has none.
    const typical = new Map([...items.values()].filter((m) => m.duration && m.type === "episode").map((m) => [m.grandparentTitle, m.duration!]));
    const gone = new Map(viewed.filter((r) => r.type === "movie" && !items.get(String(r.ratingKey))?.duration).map((r) => [filmKey(r), r]));
    const lengths = new Map(await Promise.all([...gone].map(async ([key, r]) => [key, await deletedFilmLength(c, r)] as const)));

    const entries: NewEntry[] = [];
    for (const r of viewed) {
      const item = items.get(String(r.ratingKey));
      const film = r.type === "movie";
      const known = item?.duration ?? (film ? lengths.get(filmKey(r)) : typical.get(r.grandparentTitle));
      if (!known && !film) continue;
      // A film nobody knows the length of is kept without any time, for its watcher to fill in.
      const milliseconds = known ?? 0;
      const all = streams(item);
      const subtitle = all.find((x) => x.streamType === 3 && x.selected);
      const seconds = milliseconds / 1000;
      // Some servers leave the title out of history. An item deleted since is only described there.
      const named = { ...item, ...r };
      entries.push({
        ...judge(
          {
            category: "watching", title: titleOf(named), series: named.grandparentTitle ?? null, library: item?.librarySectionTitle ?? null, url: null,
            tracks: all.filter((x) => x.streamType === 2).map(trackOf),
            originalLanguage: originalLanguageOf(shows.get(showKey(r) ?? "") ?? item, item),
            subtitleLanguage: subtitle ? trackLanguage(trackOf(subtitle)) : null,
            // Plex leaves the key out of what was deleted. A made-up one would make everything deleted look like one thing, watched over and over.
            mediaRef: r.ratingKey ? { plex: String(r.ratingKey) } : {},
          },
          context,
        ),
        source: "plex", occurred_at: new Date(r.viewedAt! * 1000 - milliseconds), seconds, estimated: true, connection_id: c.id,
        notes: known ? null : "Deleted from Plex, so its length is not known.",
        // Without the connection's id, so removing and adding Plex again cannot double the past.
        external_id: `plex-history:${r.ratingKey}:${r.viewedAt}`,
      });
    }
    return { entries, cursor: rows.length < HISTORY_PAGE ? null : start + HISTORY_PAGE };
  },
};
