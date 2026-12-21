import { judge, type NewEntry, type Observed } from "../entries";
import type { Playing } from "../live";
import { guessOriginalLanguage, normalizeLanguage } from "../languages";
import { requestJson } from "../net";
import { join, str, type Connection, type Source } from "./types";

/** Jellyfin and Emby. Emby is the older relative and answers the same questions. */

type Stream = { Index: number; Type: string; Language?: string; Title?: string };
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
  OriginalLanguage?: string;
  ProductionLocations?: string[];
  Genres?: string[];
  MediaStreams?: Stream[];
  MediaSources?: { DefaultAudioStreamIndex?: number }[];
  RunTimeTicks?: number;
  UserData?: { LastPlayedDate?: string };
};
type Session = {
  Id: string;
  UserId?: string;
  UserName?: string;
  DeviceId?: string;
  NowPlayingItem?: Item;
  PlayState?: { IsPaused?: boolean; AudioStreamIndex?: number | null; SubtitleStreamIndex?: number | null };
};

const get = <T>(c: Connection, path: string) =>
  requestJson<T>(join(str(c.config, "url"), path), {
    allowPrivate: c.allow_private,
    // Emby reads the first header, Jellyfin the second.
    headers: { Accept: "application/json", "X-Emby-Token": c.secret, Authorization: `MediaBrowser Token="${c.secret}"` },
  });

const details = new Map<string, { show?: Item; library: string | null }>();

async function describe(c: Connection, userId: string, item: Item) {
  // Episodes share their show's details, which matters when reading years of them.
  const key = `${c.id}:${item.SeriesId ?? item.Id}`;
  const known = details.get(key);
  if (known) return known;
  const user = encodeURIComponent(userId);
  const [show, ancestors] = await Promise.all([
    get<Item>(c, `/Users/${user}/Items/${encodeURIComponent(item.SeriesId ?? item.Id)}`).catch(() => undefined),
    get<{ Type: string; Name: string }[]>(c, `/Items/${encodeURIComponent(item.SeriesId ?? item.Id)}/Ancestors?userId=${user}`).catch(() => []),
  ]);
  const found = { show, library: ancestors.find((a) => a.Type === "CollectionFolder")?.Name ?? null };
  if (details.size > 200) details.clear();
  if (show) details.set(key, found);
  return found;
}

const pad = (n: number) => String(n).padStart(2, "0");

function observed(c: Connection, item: Item, show: Item | undefined, library: string | null, audioIndex: number | null): Observed {
  const numbered = item.Type === "Episode" && item.ParentIndexNumber != null && item.IndexNumber != null;
  return {
    category: item.Type === "Audio" || item.Type === "AudioBook" ? "listening" : "watching",
    title: numbered ? `S${pad(item.ParentIndexNumber!)}E${pad(item.IndexNumber!)} ${item.Name}` : item.Name,
    series: item.SeriesName ?? item.Album ?? null,
    library,
    url: null,
    tracks: (item.MediaStreams ?? []).filter((x) => x.Type === "Audio").map((x) => ({ language: x.Language ?? null, title: x.Title ?? null, selected: x.Index === audioIndex })),
    originalLanguage: guessOriginalLanguage({ language: show?.OriginalLanguage, titles: [show?.OriginalTitle], countries: show?.ProductionLocations, genres: show?.Genres }),
    subtitleLanguage: null,
    mediaRef: { [c.type]: item.Id },
  };
}

const HISTORY_PAGE = 50;

export const jellyfin: Source = {
  intervalSeconds: 15,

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
          subtitleLanguage: subtitle ? normalizeLanguage(subtitle.Language) : subtitleIndex === -1 ? "none" : null,
        },
      });
    }
    return { playing };
  },

  /** Only the latest viewing of each item is dated, so something watched twice counts once. */
  async history(c, context, { since, before, cursor }) {
    const start = typeof cursor === "number" ? cursor : 0;
    const wanted = str(c.config, "account");
    const user = (await get<{ Id: string; Name: string }[]>(c, "/Users")).find((u) => u.Name === wanted);
    if (!user) throw new Error(`There is no person named ${wanted || "that"} on the server.`);
    const query = new URLSearchParams({
      Recursive: "true", IncludeItemTypes: "Episode,Movie", Filters: "IsPlayed", SortBy: "DatePlayed", SortOrder: "Descending", StartIndex: String(start), Limit: String(HISTORY_PAGE),
      // Emby gives the date watched only when asked. Jellyfin ignores the name.
      Fields: "MediaStreams,MediaSources,OriginalTitle,ProductionLocations,Genres,UserDataLastPlayedDate",
    });
    const { Items: items } = await get<{ Items: Item[] }>(c, `/Users/${encodeURIComponent(user.Id)}/Items?${query}`);

    const entries: NewEntry[] = [];
    let reachedStart = false;
    for (const item of items) {
      const seconds = (item.RunTimeTicks ?? 0) / 1e7;
      const finished = new Date(item.UserData?.LastPlayedDate ?? "");
      // Marked as watched by hand, without a date.
      if (Number.isNaN(finished.getTime()) || seconds < 1 || finished >= before) continue;
      if (since && finished < since) { reachedStart = true; break; }
      const { show, library } = await describe(c, user.Id, item);
      entries.push({
        ...judge(observed(c, item, show, library, item.MediaSources?.[0]?.DefaultAudioStreamIndex ?? null), context),
        source: c.type, occurred_at: new Date(finished.getTime() - seconds * 1000), seconds, estimated: true, connection_id: c.id,
        external_id: `${c.type}-history:${item.Id}:${finished.getTime()}`,
      });
    }
    return { entries, cursor: reachedStart || items.length < HISTORY_PAGE ? null : start + HISTORY_PAGE };
  },
};
