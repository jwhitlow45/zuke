import { anki } from "./anki";
import { audiobookshelf } from "./audiobookshelf";
import { jellyfin } from "./jellyfin";
import { jimaku } from "./jimaku";
import { jpdb } from "./jpdb";
import { mochi } from "./mochi";
import { plex } from "./plex";
import { spotify } from "./spotify";
import { subdl } from "./subdl";
import type { Source } from "./types";
import { wanikani } from "./wanikani";
import { youtubePlaylist } from "./youtubePlaylist";
import { youtubeTv } from "./youtubeTv";

export const SOURCES: Record<string, Source> = {
  plex, jellyfin, emby: jellyfin, audiobookshelf, spotify, jimaku, subdl, anki, jpdb, mochi, wanikani, "youtube-playlist": youtubePlaylist, "youtube-tv": youtubeTv,
};
