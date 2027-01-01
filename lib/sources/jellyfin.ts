import { judge, type NewEntry, type Observed } from "../entries";
import { chaptersIn, type Marked } from "../chapters";
import type { Playing } from "../live";
import { guessOriginalLanguage, trackLanguage } from "../languages";
import { explainError, requestBytes, requestJson } from "../net";
import { limitsFor, pictureOf } from "../quality";
import { decodeSubtitles, readSubtitles } from "../subtitles";
import { asShows, episodeTitle, join, str, wholeFirst, type Connection, type Library, type LibraryItem, type Source } from "./types";

/** Jellyfin and Emby. Emby is the older relative and answers the same questions. */

type Stream = { Index: number; Type: string; Codec?: string; Language?: string; Title?: string; DisplayTitle?: string; IsForced?: boolean; IsExternal?: boolean; IsTextSubtitleStream?: boolean; Width?: number; Height?: number };
type Item = {
  Id: string;
  Name: string;
  Type: string;
  SeriesName?: string;
  SeriesId?: string;
  Album?: string;
  ParentIndexNumber?: number;
  IndexNumber?: number;
  OriginalTitle?: string;
  ProviderIds?: { Imdb?: string; Tmdb?: string };
  PremiereDate?: string;
  OriginalLanguage?: string;
  ProductionLocations?: string[];
  Genres?: string[];
  MediaStreams?: Stream[];
  /** Emby puts what it found by itself among those of the file. */
  Chapters?: { StartPositionTicks?: number; Name?: string; MarkerType?: string }[];
  SeasonName?: string;
  MediaSources?: { Id: string; DefaultAudioStreamIndex?: number; Bitrate?: number }[];
  RunTimeTicks?: number;
  MediaType?: string;
  /** How many videos are in a playlist. */
  ChildCount?: number;
  UserData?: { LastPlayedDate?: string; PlaybackPositionTicks?: number; Played?: boolean };
};
type Session = {
  Id: string;
  UserId?: string;
  UserName?: string;
  DeviceId?: string;
  NowPlayingItem?: Item;
  PlayState?: { IsPaused?: boolean; AudioStreamIndex?: number | null; SubtitleStreamIndex?: number | null };
};

// Emby reads the first header, Jellyfin the second.
const headers = (c: Connection) => ({ Accept: "application/json", "X-Emby-Token": c.secret, Authorization: `MediaBrowser Token="${c.secret}"` });
const address = (c: Connection, path: string) => join(str(c.config, "url"), path);
const get = <T>(c: Connection, path: string) => requestJson<T>(address(c, path), { allowPrivate: c.allow_private, headers: headers(c) });
const send = (c: Connection, method: string, path: string, body?: object) =>
  requestBytes(address(c, path), { allowPrivate: c.allow_private, method, headers: { ...headers(c), "Content-Type": "application/json" }, body: body && JSON.stringify(body) });

async function change(c: Connection, method: string, path: string, body?: object): Promise<void> {
  const { status } = await send(c, method, path, body);
  if (status === 401 || status === 403) throw new Error("The server refused the key.");
  if (status === 404) throw new Error("The server does not have that anymore.");
  if (status < 200 || status >= 300) throw new Error(`The server answered with status ${status}.`);
}

const details = new Map<string, { show?: Item; library: string | null }>();

async function describe(c: Connection, userId: string, item: Item) {
  // Episodes share their show's details, which matters when reading years of them.
  const key = `${c.id}:${item.SeriesId ?? item.Id}`;
  const known = details.get(key);
  if (known) return known;
  const user = encodeURIComponent(userId);
  const [show, ancestors] = await Promise.all([
    get<Item>(c, `/Users/${user}/Items/${encodeURIComponent(item.SeriesId ?? item.Id)}`).catch(() => undefined),
    get<{ Type: string; Name: string }[]>(c, `/Items/${encodeURIComponent(item.SeriesId ?? item.Id)}/Ancestors?userId=${user}`).catch(() => undefined),
  ]);
  const found = { show, library: ancestors?.find((a) => a.Type === "CollectionFolder")?.Name ?? null };
  if (details.size > 200) details.clear();
  // Only a whole answer is kept, or one failure would keep the library's rule from applying until a restart.
  if (show && ancestors) details.set(key, found);
  return found;
}

const titleOf = (i: Item) => (i.Type === "Episode" && i.ParentIndexNumber != null && i.IndexNumber != null ? episodeTitle(i.ParentIndexNumber, i.IndexNumber, i.Name) : i.Name);
const trackOf = (x: Stream) => ({ language: x.Language ?? null, title: x.Title ?? null });

function observed(c: Connection, item: Item, show: Item | undefined, library: string | null, audioIndex: number | null): Observed {
  return {
    category: item.Type === "Audio" || item.Type === "AudioBook" ? "listening" : "watching",
    title: titleOf(item),
    series: item.SeriesName ?? item.Album ?? null,
    library,
    url: null,
    tracks: (item.MediaStreams ?? []).filter((x) => x.Type === "Audio").map((x) => ({ ...trackOf(x), selected: x.Index === audioIndex })),
    originalLanguage: guessOriginalLanguage({ language: show?.OriginalLanguage, titles: [show?.OriginalTitle], countries: show?.ProductionLocations, genres: show?.Genres }),
    subtitleLanguage: null,
    mediaRef: { [c.type]: item.Id },
  };
}

/** A name can go to somebody else there, and an import and the library are asked for by two programs, so neither hears of what the other found. */
const KNOWN_MS = 10 * 60_000;
const users = new Map<string, { id: string; until: number }>();
const personOf = (c: Connection) => JSON.stringify([c.id, c.config.url, c.config.account]);
/** Connections that stay with one person, as `changes` hands them out. A name that goes to somebody else meanwhile would otherwise have a change read from one and written to the other. */
const meant = new WeakMap<Connection, string>();

async function findUser(c: Connection): Promise<string> {
  const wanted = str(c.config, "account");
  const user = (await get<{ Id: string; Name: string }[]>(c, "/Users")).find((u) => u.Name === wanted);
  if (!user) throw new Error(`There is no person named ${wanted || "that"} on the server.`);
  users.set(personOf(c), { id: user.Id, until: Date.now() + KNOWN_MS });
  return user.Id;
}
async function userId(c: Connection): Promise<string> {
  const known = users.get(personOf(c));
  return meant.get(c) ?? (known && known.until > Date.now() ? known.id : findUser(c));
}

const safe = (id: string) => {
  if (!/^[\w-]+$/.test(id)) throw new Error("That is not in this library.");
  return id;
};
/** A name per stream, because Emby stops everything a device is playing and not just the one asked for. */
const deviceOf = (session: string) => `zuke-${session.slice(0, 16)}`;
const pictureIn = ({ MediaStreams, MediaSources }: Item) => {
  const video = MediaStreams?.find((x) => x.Type === "Video"), rate = MediaSources?.[0]?.Bitrate;
  return pictureOf(video?.Width, video?.Height, rate && rate / 1000);
};
const TICKS = 1e7;
/** What the sound of a converted video takes, in bit/s. */
const SOUND_RATE = 192_000;
const FIELDS = "MediaStreams,MediaSources,OriginalTitle,ProductionLocations,Genres";
type Page = { Items: Item[] };
const PLAYABLE = ["Episode", "Movie", "Video", "MusicVideo"];

const libraryItem = (i: Item): LibraryItem => ({
  id: i.Id, kind: i.Type === "Series" ? "show" : "video", series: i.SeriesName ?? null, season: i.SeasonName ?? null, show: i.SeriesId ?? null,
  title: titleOf(i),
  seconds: i.RunTimeTicks ? i.RunTimeTicks / TICKS : null, position: (i.UserData?.PlaybackPositionTicks ?? 0) / TICKS, watched: i.UserData?.Played ?? false, special: i.ParentIndexNumber === 0,
});

const NEWEST = 40;
const MOST_BEGUN = 30;
const chaptersFrom = ({ Chapters = [], RunTimeTicks }: Item) => {
  const all = Chapters.map(({ StartPositionTicks = 0, Name, MarkerType = "Chapter" }) => ({ title: Name, start: StartPositionTicks / TICKS, type: MarkerType }));
  const at = (type: string) => all.find((x) => x.type === type)?.start;
  const marked = [{ kind: "intro", start: at("IntroStart"), end: at("IntroEnd") }, { kind: "credits", start: at("CreditsStart") }].filter((m): m is Marked => m.start !== undefined);
  return chaptersIn(all.filter((x) => x.type === "Chapter"), marked, RunTimeTicks ? RunTimeTicks / TICKS : null);
};
const showItem = (episode: Item): LibraryItem => ({ id: episode.SeriesId!, kind: "show", title: episode.SeriesName ?? episode.Name, series: null, season: null, show: null, seconds: null, position: 0, watched: false });

const library: Library = {
  headers,
  datesMarks: true,
  streamable: /^\/(emby\/)?videos\/[\w-]+\/(main\.m3u8|(hls\w*\/)?[\w-]+\/[\w-]+(\.\w+)+|hls\w*\/[\w-]+(\.\w+)+)$/i,
  pictures: (id, kind, width) => (kind === "show" ? ["Backdrop", "Thumb", "Primary"] : ["Primary", "Thumb", "Backdrop"]).map((what) => `/Items/${safe(id)}/Images/${what}?maxWidth=${width}&quality=85`),

  async shelf(c) {
    const user = await userId(c);
    const [resume, next] = await Promise.all([
      get<Page>(c, `/Users/${user}/Items/Resume?Limit=${MOST_BEGUN}&MediaTypes=Video&Recursive=true&Fields=${FIELDS}`),
      get<Page>(c, `/Shows/NextUp?UserId=${user}&Limit=${MOST_BEGUN}&Fields=${FIELDS}`).catch(() => ({ Items: [] })),
    ]);
    const items = [...new Map([...resume.Items, ...next.Items].map((i) => [i.Id, i])).values()];
    return Promise.all(items.map(async (item) => {
      const { show, library } = await describe(c, user, item);
      return { item: libraryItem(item), observed: observed(c, item, show, library, null) };
    }));
  },
  async search(c, text) {
    const query = new URLSearchParams({ SearchTerm: text, IncludeItemTypes: "Series,Movie,Episode", Recursive: "true", Limit: "15" });
    return (await get<Page>(c, `/Users/${await userId(c)}/Items?${query}`)).Items.map(libraryItem).sort((a, b) => Number(b.kind === "show") - Number(a.kind === "show"));
  },
  async newest(c) {
    const query = new URLSearchParams({ IncludeItemTypes: "Movie,Episode", Recursive: "true", Filters: "IsUnplayed", SortBy: "DateCreated", SortOrder: "Descending", Limit: "120", Fields: "MediaStreams,OriginalTitle,ProductionLocations,Genres" });
    const added = (await get<Page>(c, `/Users/${await userId(c)}/Items?${query}`)).Items;
    return asShows(added, (i) => i.SeriesId).slice(0, NEWEST).map((group) => ({ item: group.length > 1 ? showItem(group[0]!) : libraryItem(group[0]!), count: group.length, observed: observed(c, group[0]!, undefined, null, null) }));
  },
  async episodes(c, showId) {
    return (await get<Page>(c, `/Shows/${safe(showId)}/Episodes?UserId=${await userId(c)}`)).Items.map(libraryItem);
  },
  async playlists(c) {
    const query = new URLSearchParams({ IncludeItemTypes: "Playlist", Recursive: "true", Fields: "ChildCount", SortBy: "SortName" });
    // Emby leaves the kind out, and one with music in it turns up empty here.
    return (await get<Page>(c, `/Users/${await userId(c)}/Items?${query}`)).Items.filter((i) => i.MediaType !== "Audio" && i.ChildCount !== 0).map((i) => ({ id: i.Id, title: i.Name, count: i.ChildCount ?? 0 }));
  },
  async playlist(c, id) {
    return (await get<Page>(c, `/Playlists/${safe(id)}/Items?UserId=${await userId(c)}`)).Items.filter((i) => PLAYABLE.includes(i.Type)).map(libraryItem);
  },
  async video(c, id) {
    const user = await userId(c);
    const item = await get<Item>(c, `/Users/${user}/Items/${safe(id)}`);
    const [{ show, library: name }, siblings] = await Promise.all([
      describe(c, user, item),
      item.SeriesId ? get<Page>(c, `/Shows/${safe(item.SeriesId)}/Episodes?UserId=${user}&AdjacentTo=${id}`).then((r) => r.Items, () => []) : [],
    ]);
    // An episode has ids of its own, which are not those of its show.
    const whole = item.Type === "Episode" ? show : item;
    const at = siblings.findIndex((i) => i.Id === id);
    const sound = (item.MediaStreams ?? []).filter((x) => x.Type === "Audio");
    const played = Date.parse(item.UserData?.LastPlayedDate ?? "");
    return {
      item: libraryItem(item), about: { names: [item.SeriesName ?? item.Name, (show ?? item).OriginalTitle].filter((n) => n !== undefined && n !== null), season: item.ParentIndexNumber ?? null, episode: item.Type === "Episode" ? (item.IndexNumber ?? null) : null, aired: item.PremiereDate?.slice(0, 10) ?? null, ids: { imdb: whole?.ProviderIds?.Imdb, tmdb: whole?.ProviderIds?.Tmdb } }, observed: observed(c, item, show, name, item.MediaSources?.[0]?.DefaultAudioStreamIndex ?? sound[0]?.Index ?? null), picture: pictureIn(item), chapters: chaptersFrom(item), playedAt: Number.isNaN(played) ? null : played,
      previous: siblings[at - 1] ? libraryItem(siblings[at - 1]!) : null, next: at >= 0 && siblings[at + 1] ? libraryItem(siblings[at + 1]!) : null, audio: sound.map((x) => ({ id: String(x.Index), label: x.DisplayTitle || x.Title || "Audio" })),
    };
  },
  async play(c, id, { audio, session, hevc, exact, quality }) {
    const item = await get<Item>(c, `/Users/${await userId(c)}/Items/${safe(id)}`);
    // Everything else goes in the older container, which every browser plays without fuss.
    const limits = limitsFor(quality, pictureIn(item), exact);
    const keep = hevc && !exact && !limits && (item.MediaStreams ?? []).some((x) => x.Type === "Video" && x.Codec === "hevc");
    // Copied video can only be cut at the file's keyframes, so after a jump both servers start a piece up to a
    // keyframe gap before its place in the playlist. Converted video starts on time. Emby still copies audio from
    // that earlier keyframe, so the audio is converted too.
    const converted: Record<string, string> = exact || limits ? { AllowVideoStreamCopy: "false", AllowAudioStreamCopy: "false" } : {};
    const size: Record<string, string> = limits ? { MaxWidth: String(limits.width), MaxHeight: String(limits.height) } : {};
    return `/Videos/${id}/master.m3u8?${new URLSearchParams({
      MediaSourceId: item.MediaSources?.[0]?.Id ?? id, PlaySessionId: session, DeviceId: deviceOf(session), VideoCodec: keep ? "h264,hevc" : "h264", AudioCodec: "aac", ...(audio ? { AudioStreamIndex: audio } : {}),
      SegmentContainer: keep ? "mp4" : "ts", TranscodingMaxAudioChannels: "2", VideoBitrate: String(limits ? limits.rate * 1000 - SOUND_RATE : 20_000_000), AudioBitrate: String(SOUND_RATE), MinSegments: "1", BreakOnNonKeyFrames: "true", ...converted, ...size,
    })}`;
  },
  async report(c, id, { session, state, position, seconds }) {
    const user = await userId(c);
    const finished = seconds > 0 && position > seconds * 0.92;
    // An API key belongs to nobody, so the usual progress calls would be lost. This writes to the person directly.
    if (position > 0 && seconds > 0) await send(c, "POST", `/Users/${user}/Items/${safe(id)}/UserData`, { PlaybackPositionTicks: finished ? 0 : Math.round(position * TICKS), Played: finished, LastPlayedDate: new Date().toISOString() });
    if (state === "stopped") await send(c, "DELETE", `/Videos/ActiveEncodings?deviceId=${deviceOf(session)}&playSessionId=${encodeURIComponent(session)}`);
    else await send(c, "POST", `/Sessions/Playing/Ping?playSessionId=${encodeURIComponent(session)}`);
  },
  // Found anew, since a name can have gone to somebody else there.
  async changes(c) {
    const person = await findUser(c), connection = { ...c };
    meant.set(connection, person);
    return { person, connection };
  },
  mark: async (c, id, watched) => change(c, watched ? "POST" : "DELETE", `/Users/${await userId(c)}/PlayedItems/${safe(id)}`),
  async leaveAt(c, id, { position, watched }) {
    const user = await userId(c);
    // Without a day it would come last among what somebody is in the middle of.
    await change(c, "POST", `/Users/${user}/Items/${safe(id)}/UserData`, { PlaybackPositionTicks: Math.round(position * TICKS), Played: watched, LastPlayedDate: new Date().toISOString() });
  },
  async file(c, id, audio) {
    const item = await get<Item>(c, `/Users/${await userId(c)}/Items/${safe(id)}`);
    const source = item.MediaSources?.[0];
    // Sound kept in a file of its own is not in the video's.
    const sound = (item.MediaStreams ?? []).filter((x) => x.Type === "Audio" && !x.IsExternal);
    const track = sound.findIndex((x) => String(x.Index) === audio);
    return { path: `/Videos/${id}/stream?${new URLSearchParams({ static: "true", mediaSourceId: source?.Id ?? id })}`, track: Math.max(0, track >= 0 ? track : sound.findIndex((x) => x.Index === source?.DefaultAudioStreamIndex)) };
  },
  async subtitles(c, id, language) {
    const item = await get<Item>(c, `/Users/${await userId(c)}/Items/${safe(id)}`);
    const found = (item.MediaStreams ?? [])
      .filter((x) => x.Type === "Subtitle" && x.IsTextSubtitleStream && (language === null || trackLanguage(trackOf(x)) === language))
      .sort((a, b) => wholeFirst({ title: a.Title, forced: a.IsForced }, { title: b.Title, forced: b.IsForced }))[0];
    if (!found) return null;
    // The server takes it out of the video the first time, which can take a minute.
    const reply = await requestBytes(address(c, `/Videos/${id}/${safe(item.MediaSources?.[0]?.Id ?? id)}/Subtitles/${found.Index}/Stream.srt`), { allowPrivate: c.allow_private, headers: headers(c), timeoutMs: 180_000 });
    if (reply.status !== 200) throw new Error(`The server answered with status ${reply.status}.`);
    return readSubtitles(decodeSubtitles(reply.bytes, trackLanguage(trackOf(found))));
  },
};

const HISTORY_PAGE = 50;

export const jellyfin: Source = {
  intervalSeconds: 15,
  library,

  async test(c) {
    const [users, folders] = await Promise.all([
      get<{ Id: string; Name: string }[]>(c, "/Users"),
      get<{ Name: string }[]>(c, "/Library/VirtualFolders"),
    ]);
    return {
      message: `Connected. Found ${folders.length} ${folders.length === 1 ? "library" : "libraries"}.`,
      accounts: users.map((u) => ({ id: u.Name, name: u.Name })),
      libraries: folders.map((f) => f.Name),
    };
  },

  server: async (c) => (await get<{ Id?: string }>(c, "/System/Info/Public")).Id,

  async poll(c) {
    const wanted = str(c.config, "account");
    const playing: Playing[] = [];
    for (const s of await get<Session[]>(c, "/Sessions")) {
      const item = s.NowPlayingItem;
      if (!item || !s.UserId || (wanted && s.UserName !== wanted)) continue;
      const { show, library } = await describe(c, s.UserId, item);
      const chosen = s.PlayState?.AudioStreamIndex ?? null;
      const subtitleIndex = s.PlayState?.SubtitleStreamIndex ?? null;
      const subtitle = item.MediaStreams?.find((x) => x.Type === "Subtitle" && x.Index === subtitleIndex);
      playing.push({
        key: [s.DeviceId ?? s.Id, item.Id, chosen ?? "", subtitleIndex ?? ""].join("/"),
        playing: !s.PlayState?.IsPaused,
        item: {
          ...observed(c, item, show, library, chosen),
          // Not every client reports a subtitle choice, so absent means unknown and -1 means off.
          subtitleLanguage: subtitle ? trackLanguage(trackOf(subtitle)) : subtitleIndex === -1 ? "none" : null,
        },
      });
    }
    return { playing };
  },

  /** Only the latest viewing of each item is dated, so something watched twice counts once. */
  async history(c, context, { since, before, cursor }) {
    const start = typeof cursor === "number" ? cursor : 0;
    const user = await findUser(c);
    const query = new URLSearchParams({
      Recursive: "true", IncludeItemTypes: "Episode,Movie", Filters: "IsPlayed", SortBy: "DatePlayed", SortOrder: "Descending", StartIndex: String(start), Limit: String(HISTORY_PAGE),
      // Emby gives the date watched only when asked. Jellyfin ignores the name.
      Fields: "MediaStreams,MediaSources,OriginalTitle,ProductionLocations,Genres,UserDataLastPlayedDate",
    });
    const { Items: items } = await get<{ Items: Item[] }>(c, `/Users/${encodeURIComponent(user)}/Items?${query}`);

    const entries: NewEntry[] = [];
    let reachedStart = false;
    for (const item of items) {
      const seconds = (item.RunTimeTicks ?? 0) / 1e7;
      const finished = new Date(item.UserData?.LastPlayedDate ?? "");
      // Marked as watched by hand, without a date.
      if (Number.isNaN(finished.getTime()) || seconds < 1 || finished >= before) continue;
      if (since && finished < since) { reachedStart = true; break; }
      const { show, library } = await describe(c, user, item);
      entries.push({
        ...judge(observed(c, item, show, library, item.MediaSources?.[0]?.DefaultAudioStreamIndex ?? null), context),
        source: c.type, occurred_at: new Date(finished.getTime() - seconds * 1000), seconds, estimated: true, connection_id: c.id,
        external_id: `${c.type}-history:${item.Id}:${finished.getTime()}`,
      });
    }
    return { entries, cursor: reachedStart || items.length < HISTORY_PAGE ? null : start + HISTORY_PAGE, person: user };
  },
};

/** Viewings that Emby was told about already, with the video of each. */
const shown = new Map<string, string>();
const hide = async (c: Connection, id: string, hidden: boolean) => change(c, "POST", `/Users/${await userId(c)}/Items/${safe(id)}/HideFromResume?Hide=${hidden}`);

/** Jellyfin grew out of it, and the two still answer alike. Only this one can hide a video from what somebody is in the middle of. */
export const emby: Source = {
  ...jellyfin,
  library: {
    ...library,
    async hide(c, id) {
      await hide(c, id, true);
      for (const [session, video] of shown) if (video === id) shown.delete(session);
    },
    async report(c, id, playback) {
      await library.report(c, id, playback);
      if (!playback.position || shown.has(playback.session)) return;
      // One that was hidden stays so there, however much of it is watched afterwards.
      await hide(c, id, false).catch((err: unknown) => console.warn(`Emby: ${explainError(err)}`));
      if (shown.size > 200) shown.clear();
      shown.set(playback.session, id);
    },
  },
};
