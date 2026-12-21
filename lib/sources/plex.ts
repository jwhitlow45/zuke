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
  parentIndex?: number;
  index?: number;
  originalTitle?: string;
  librarySectionTitle?: string;
  sessionKey?: string;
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
          tracks: list.map((x) => ({ language: x.languageTag ?? x.languageCode ?? null, title: x.title ?? null, selected: x.selected === true })),
          originalLanguage: guessOriginalLanguage({
            titles: [parent?.originalTitle, s.originalTitle],
            countries: parent?.Country?.map((t) => t.tag),
            genres: parent?.Genre?.map((t) => t.tag),
          }),
          subtitleLanguage: subtitle ? normalizeLanguage(subtitle.languageTag ?? subtitle.languageCode) : "none",
          mediaRef: { plex: s.ratingKey },
        },
      });
    }
    return { playing };
  },
};
