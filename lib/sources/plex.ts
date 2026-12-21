import { judge, type NewEntry } from "../entries";
import type { Playing } from "../live";
import { guessOriginalLanguage, normalizeLanguage } from "../languages";
import { requestJson } from "../net";
import { join, str, type Connection, type Source } from "./types";

/**
 * Plex, by asking the server what is playing.
 *
 * Polling rather than webhooks, because webhooks need a paid Plex Pass and do
 * not say which audio track was chosen.
 */

type Tag = { tag: string };
type Stream = { streamType: number; languageCode?: string; languageTag?: string; title?: string; selected?: boolean; id?: string | number };
type Metadata = {
  ratingKey: string;
  type: string;
  title: string;
  grandparentTitle?: string;
  grandparentRatingKey?: string;
  grandparentKey?: string;
  parentIndex?: number;
  index?: number;
  originalTitle?: string;
  librarySectionTitle?: string;
  sessionKey?: string;
  duration?: number;
  viewedAt?: number;
  Genre?: Tag[];
  Country?: Tag[];
  Media?: { selected?: boolean; Part?: { selected?: boolean; Stream?: Stream[] }[] }[];
  User?: { id?: string; title?: string };
  Player?: { state?: string; machineIdentifier?: string };
};
type Container = { MediaContainer: { Metadata?: Metadata[]; Account?: { id: number; name: string }[]; Directory?: { title: string; type: string }[] } };

const get = (c: Connection, path: string) =>
  requestJson<Container>(join(str(c.config, "url"), path), {
    allowPrivate: c.allow_private,
    headers: { Accept: "application/json", "X-Plex-Token": c.secret, "X-Plex-Client-Identifier": "zuke", "X-Plex-Product": "Zuke" },
  });

const streams = (m: Metadata | undefined): Stream[] => {
  const media = m?.Media?.find((x) => x.selected) ?? m?.Media?.[0];
  return (media?.Part?.find((x) => x.selected) ?? media?.Part?.[0])?.Stream ?? [];
};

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
  if (item) details.set(key, { item, show });
  return { item, show };
}

const episodeTitle = (m: Metadata) =>
  m.type === "episode" && m.parentIndex !== undefined && m.index !== undefined
    ? `S${String(m.parentIndex).padStart(2, "0")}E${String(m.index).padStart(2, "0")} ${m.title}`
    : m.title;

const trackOf = (x: Stream, selected: boolean) => ({ language: x.languageTag ?? x.languageCode ?? null, title: x.title ?? null, selected });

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
  const reply = await get(c, `/library/metadata/${wanted.join(",")}`);
  return new Map((reply.MediaContainer.Metadata ?? []).map((m) => [String(m.ratingKey), m]));
}

const HISTORY_PAGE = 100;
/** Plex's history names the show by path, not by key. */
const keyIn = (path: string | undefined) => /\/library\/metadata\/(\d+)/.exec(path ?? "")?.[1];

const isAccount = (c: Connection, m: Metadata) => {
  const wanted = str(c.config, "account");
  // A server nobody has signed in to reports no user at all.
  return !wanted || !m.User?.title || m.User.title === wanted || String(m.User.id) === wanted;
};

export const plex: Source = {
  intervalSeconds: 15,

  async test(c) {
    const [accounts, sections] = await Promise.all([get(c, "/accounts"), get(c, "/library/sections")]);
    const libraries = (sections.MediaContainer.Directory ?? []).filter((d) => d.type !== "photo").map((d) => d.title);
    return {
      message: `Connected. Found ${libraries.length} ${libraries.length === 1 ? "library" : "libraries"}.`,
      accounts: (accounts.MediaContainer.Account ?? []).filter((a) => a.name).map((a) => ({ id: a.name, name: a.name })),
      libraries,
    };
  },

  async poll(c) {
    const sessions = (await get(c, "/status/sessions")).MediaContainer.Metadata ?? [];
    const playing: Playing[] = [];
    for (const s of sessions) {
      if (!["episode", "movie", "track", "clip"].includes(s.type) || !isAccount(c, s)) continue;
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
          title: episodeTitle(s),
          series: s.grandparentTitle ?? null,
          library: s.librarySectionTitle ?? null,
          url: null,
          tracks: list.map((x) => trackOf(x, x.selected === true)),
          originalLanguage: originalLanguageOf(parent, s),
          subtitleLanguage: subtitle ? normalizeLanguage(subtitle.languageTag ?? subtitle.languageCode) : "none",
          mediaRef: { plex: s.ratingKey },
        },
      });
    }
    return { playing };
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
    const showKey = (r: Metadata) => r.grandparentRatingKey ?? keyIn(r.grandparentKey);
    const [items, shows] = await Promise.all([loadAll(c, viewed.map((r) => r.ratingKey)), loadAll(c, viewed.map(showKey))]);
    // An episode deleted after watching still counts, at the length of its neighbors.
    const typical = new Map([...items.values()].filter((m) => m.duration).map((m) => [m.grandparentTitle, m.duration!]));

    const entries: NewEntry[] = [];
    for (const r of viewed) {
      const item = items.get(String(r.ratingKey));
      const milliseconds = item?.duration ?? typical.get(r.grandparentTitle);
      if (!milliseconds) continue;
      const all = streams(item);
      const subtitle = all.find((x) => x.streamType === 3 && x.selected);
      const seconds = milliseconds / 1000;
      // Some servers leave the title out of history. An item deleted since is only described there.
      const named = { ...item, ...r };
      entries.push({
        ...judge(
          {
            category: "watching", title: episodeTitle(named), series: named.grandparentTitle ?? null, library: item?.librarySectionTitle ?? null, url: null,
            tracks: all.filter((x) => x.streamType === 2).map((x) => trackOf(x, x.selected === true)),
            originalLanguage: originalLanguageOf(shows.get(showKey(r) ?? "") ?? item, item),
            subtitleLanguage: subtitle ? normalizeLanguage(subtitle.languageTag ?? subtitle.languageCode) : null, mediaRef: { plex: String(r.ratingKey) },
          },
          context,
        ),
        source: "plex", occurred_at: new Date(r.viewedAt! * 1000 - milliseconds), seconds, estimated: true, connection_id: c.id,
        // Without the connection's id, so removing and adding Plex again cannot double the past.
        external_id: `plex-history:${r.ratingKey}:${r.viewedAt}`,
      });
    }
    return { entries, cursor: rows.length < HISTORY_PAGE ? null : start + HISTORY_PAGE };
  },
};
