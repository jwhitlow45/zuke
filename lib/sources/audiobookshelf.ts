import { judge, type NewEntry } from "../entries";
import { languageOfScript } from "../languages";
import { requestJson } from "../net";
import { join, str, type Connection, type PollResult, type Source } from "./types";

/** Audiobookshelf measures listening time itself, so its sessions are copied as they are. */

type Session = {
  id: string;
  libraryItemId?: string;
  episodeId?: string | null;
  mediaType: "book" | "podcast";
  displayTitle?: string;
  mediaMetadata?: { title?: string; author?: string; language?: string | null };
  timeListening?: number;
  startedAt: number;
  updatedAt: number;
};

const get = <T>(c: Connection, path: string) =>
  requestJson<T>(join(str(c.config, "url"), path), { allowPrivate: c.allow_private, headers: { Authorization: `Bearer ${c.secret}` } });

const PAGE = 100;

export const audiobookshelf: Source = {
  intervalSeconds: 300,

  async test(c) {
    const me = await get<{ username: string }>(c, "/api/me");
    return { message: `Connected as ${me.username}. Past listening will be imported too.` };
  },

  async poll(c, context) {
    // A session keeps growing while it is being listened to, so go back an hour
    // past the last one seen and let the newer total replace the older.
    const since = Number(c.state.since ?? 0) - 3600_000;
    let newest = Number(c.state.since ?? 0);
    // When each of the latest sessions last grew. One that has not is left alone, or an entry deleted from History
    // would come back. One never seen is new however old it is, since a phone hands over what it played offline later.
    const known = c.state.seen as Record<string, number> | undefined;
    const seen: Record<string, number> = {};
    const entries: NonNullable<PollResult["entries"]> = [];
    for (let page = 0; page < 500; page++) {
      const { sessions } = await get<{ sessions: Session[] }>(c, `/api/me/listening-sessions?itemsPerPage=${PAGE}&page=${page}`);
      for (const s of sessions) {
        newest = Math.max(newest, s.updatedAt);
        if (page === 0) seen[s.id] = s.updatedAt;
        const read = page === 0 && known ? known[s.id] === s.updatedAt : s.updatedAt < since;
        if (read || (s.timeListening ?? 0) < 30) continue;
        const title = s.displayTitle || s.mediaMetadata?.title || "Untitled";
        const series = s.mediaMetadata?.title ?? null;
        const entry: NewEntry = {
          ...judge(
            {
              category: "listening",
              title,
              series,
              library: null,
              url: null,
              // Few books carry a language, but a title in Japanese script is
              // almost never read aloud in another one.
              tracks: [{ language: s.mediaMetadata?.language || languageOfScript(title), title: null, selected: true }],
              originalLanguage: languageOfScript(title) ?? languageOfScript(series),
              subtitleLanguage: null,
              mediaRef: { audiobookshelf: [s.libraryItemId, s.episodeId].filter(Boolean).join("/") },
            },
            { targets: context.targets, rules: context.rules },
          ),
          source: "audiobookshelf",
          occurred_at: new Date(s.startedAt),
          seconds: s.timeListening ?? 0,
          connection_id: c.id,
          external_id: `audiobookshelf:${c.id}:${s.id}`,
        };
        entries.push({ entry, onDuplicate: "set" });
      }
      const last = sessions.at(-1);
      if (sessions.length < PAGE || !last || last.updatedAt < since) break;
    }
    return { entries, state: { since: newest, seen } };
  },
};
