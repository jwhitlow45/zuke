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
  const key = `${c.id}:${item.Id}`;
  const known = details.get(key);
  if (known) return known;
  const user = encodeURIComponent(userId);
  const [show, ancestors] = await Promise.all([
    get<Item>(c, `/Users/${user}/Items/${encodeURIComponent(item.SeriesId ?? item.Id)}`).catch(() => undefined),
    get<{ Type: string; Name: string }[]>(c, `/Items/${encodeURIComponent(item.Id)}/Ancestors?userId=${user}`).catch(() => []),
  ]);
  const found = { show, library: ancestors.find((a) => a.Type === "CollectionFolder")?.Name ?? null };
  if (details.size > 200) details.clear();
  if (show) details.set(key, found);
  return found;
}

const pad = (n: number) => String(n).padStart(2, "0");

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
      const all = item.MediaStreams ?? [];
      const audio = all.filter((x) => x.Type === "Audio");
      const chosen = s.PlayState?.AudioStreamIndex ?? null;
      const subtitleIndex = s.PlayState?.SubtitleStreamIndex ?? null;
      const subtitle = all.find((x) => x.Type === "Subtitle" && x.Index === subtitleIndex);
      const isAudio = item.Type === "Audio" || item.Type === "AudioBook";
      const numbered = item.Type === "Episode" && item.ParentIndexNumber != null && item.IndexNumber != null;
      playing.push({
        key: [s.DeviceId ?? s.Id, item.Id, chosen ?? "", subtitleIndex ?? ""].join("/"),
        playing: !s.PlayState?.IsPaused,
        item: {
          category: isAudio ? "listening" : "watching",
          title: numbered ? `S${pad(item.ParentIndexNumber!)}E${pad(item.IndexNumber!)} ${item.Name}` : item.Name,
          series: item.SeriesName ?? item.Album ?? null,
          library,
          url: null,
          tracks: audio.map((x) => ({ language: x.Language ?? null, title: x.Title ?? null, selected: x.Index === chosen })),
          originalLanguage: guessOriginalLanguage({
            language: show?.OriginalLanguage,
            titles: [show?.OriginalTitle],
            countries: show?.ProductionLocations,
            genres: show?.Genres,
          }),
          // Not every client reports a subtitle choice, so absent means unknown and -1 means off.
          subtitleLanguage: subtitle ? normalizeLanguage(subtitle.Language) : subtitleIndex === -1 ? "none" : null,
          mediaRef: { [c.type]: item.Id },
        },
      });
    }
    return { playing };
  },
};
