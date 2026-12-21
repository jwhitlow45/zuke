import { anki } from "./anki";
import { audiobookshelf } from "./audiobookshelf";
import { jellyfin } from "./jellyfin";
import { plex } from "./plex";
import type { Source } from "./types";
import { wanikani } from "./wanikani";
import { youtubePlaylist } from "./youtubePlaylist";
import { youtubeTv } from "./youtubeTv";

export const SOURCES: Record<string, Source> = {
  plex, jellyfin, emby: jellyfin, audiobookshelf, anki, wanikani, "youtube-playlist": youtubePlaylist, "youtube-tv": youtubeTv,
};
