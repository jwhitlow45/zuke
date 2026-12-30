import type { User } from "./auth";
import type { ListVideo } from "./blocks";
import { listBooks, type BookTile } from "./books";
import { one, query } from "./db";
import { InvalidInput } from "./entries";
import { plural } from "./format";
import { languageName } from "./languages";
import { LIBRARY_TYPES, listLibraries } from "./media";
import { SPOTIFY_MUSIC } from "./places";
import { keptPlaylist, type OpenPlaylist } from "./playlists";
import { savedOf, type Saved } from "./saved";
import { readSections, USUAL, type Section, type SectionId } from "./sections";
import { songPlaying, type Song } from "./songs";
import { studyRefs, type StudyRef } from "./study";
import { shares } from "./vocabulary";
import { keyOf } from "./wanted";

/** What is on the Library page. Only what somebody has on theirs is looked up. */

export type LastWord = { id: string; language: string; word: string; reading: string | null; meaning: string };
export type LastSong = { id: string; title: string; artist: string | null };
export type LibraryPage = {
  /** What is on it, from top to bottom. */
  order: SectionId[];
  /** Everything that could be on it. */
  sections: Section<SectionId>[];
  song: Song | null; saved: Saved; books: BookTile[]; words: number; /** The apps with flashcards to study here. */ cards: StudyRef[]; libraries: { id: string; name: string }[];
  recent: ListVideo[]; again: ListVideo[]; surprise: ListVideo[]; newWords: LastWord[]; songs: LastSong[]; lists: OpenPlaylist[];
};

const MOST = 12;

/** Every video somebody keeps, by itself or in a playlist, as `item`, `title`, `by`, and `seconds`. */
const KEPT = `
  SELECT DISTINCT ON (item) item, title, by, seconds FROM (
    SELECT item, title, series AS by, seconds FROM saved WHERE user_id = $1 AND item ~ '^(youtube|media):'
    UNION ALL SELECT 'youtube:' || (v->>'id'), v->>'title', v->>'channel', round((v->>'seconds')::numeric)::int FROM saved, jsonb_array_elements(videos) v WHERE user_id = $1 AND jsonb_typeof(videos) = 'array'
    UNION ALL SELECT i.item, i.title, i.series, i.seconds FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id WHERE p.user_id = $1 AND i.item ~ '^(youtube|media):'
    UNION ALL SELECT v->>'item', v->>'title', v->>'by', round((v->>'seconds')::numeric)::int FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id, jsonb_array_elements(i.videos) v WHERE p.user_id = $1 AND jsonb_typeof(i.videos) = 'array'
  ) everywhere ORDER BY item, seconds NULLS LAST`;

/** Every video somebody watched, with how much of it and when last. */
const WATCHED = `
  SELECT item, (array_agg(title ORDER BY occurred_at DESC))[1] AS title, (array_agg(series ORDER BY occurred_at DESC))[1] AS by, sum(seconds)::int AS watched, max(occurred_at) AS at FROM (
    SELECT CASE WHEN e.media_ref ? 'youtube' THEN 'youtube:' || (e.media_ref->>'youtube') ELSE 'media:' || c.id || ':' || (e.media_ref->>c.type) END AS item, e.title, e.series, e.seconds, e.occurred_at
    FROM entries e LEFT JOIN connections c ON c.id = e.connection_id AND c.enabled AND c.type IN (${LIBRARY_TYPES.map((t) => `'${t}'`).join(", ")}) WHERE e.user_id = $1 AND e.status = 'logged' AND e.category = 'watching'
  ) times WHERE item IS NOT NULL GROUP BY item`;

/** Whether most of it was watched. A length nobody noted down is known from where the last line of its transcript ends. */
const FINISHED = "w.watched >= 0.8 * COALESCE(k.seconds, (SELECT max((t.lines->-1->>'end')::numeric) FROM transcripts t WHERE starts_with(t.media_key, w.item || ':')))";

const recentVideos = (userId: string) => query<ListVideo>(`SELECT item, title, by, NULL::int AS seconds FROM (${WATCHED}) w WHERE starts_with(item, 'youtube:') ORDER BY at DESC LIMIT ${MOST}`, [userId]);

/** For a menu that leads back to them. */
export const lastWatched = (userId: string, most: number) => query<{ item: string; title: string; by: string | null }>(`SELECT item, title, by FROM (${WATCHED}) w ORDER BY at DESC LIMIT $2`, [userId, most]);

/** Long enough ago to have forgotten some of it. Only the latest are looked through, which takes their transcripts. */
const watchAgain = (userId: string) => query<ListVideo>(
  `WITH kept AS (${KEPT}), w AS (SELECT * FROM (${WATCHED}) all_of_them WHERE at < now() - interval '1 month' AND watched >= 60 ORDER BY at DESC LIMIT 80)
   SELECT w.item, w.title, w.by, k.seconds FROM w LEFT JOIN kept k USING (item) WHERE ${FINISHED} ORDER BY w.at DESC LIMIT ${MOST}`, [userId],
);

/** Enough of them to tap through. */
const anyKept = (userId: string) => query<ListVideo>(`SELECT * FROM (${KEPT}) k ORDER BY random() LIMIT 30`, [userId]);

const lastWords = (userId: string) => query<LastWord>(`SELECT id, language, word, reading, meaning FROM saved_words WHERE user_id = $1 ORDER BY created_at DESC, id LIMIT ${MOST}`, [userId]);

/** Without those nobody has shared the words of. */
const lastSongs = (userId: string) => query<LastSong>(
  `SELECT id, title, artist FROM (
     SELECT DISTINCT ON (media_ref->>'spotify') media_ref->>'spotify' AS id, title, series AS artist, occurred_at FROM entries e
     WHERE user_id = $1 AND status = 'logged' AND media_ref ? 'spotify' AND library = $2 AND NOT EXISTS (SELECT 1 FROM missing_lyrics m WHERE m.media_key = 'spotify:' || (e.media_ref->>'spotify') || ':' || e.language)
     ORDER BY media_ref->>'spotify', occurred_at DESC
   ) s ORDER BY occurred_at DESC LIMIT ${MOST}`, [userId, SPOTIFY_MUSIC],
);

/** What somebody keeps or has begun, the ones they know the most words of first. Those they have watched already are left out. */
export async function easiest(user: Pick<User, "id" | "languages">): Promise<(ListVideo & { known: number })[]> {
  if (!user.languages.some((l) => l.language === "ja")) return [];
  const rows = await query<ListVideo & { finished: boolean | null }>(
    `WITH kept AS (${KEPT}), w AS (${WATCHED}), recent AS (SELECT * FROM w ORDER BY at DESC LIMIT 100)
     SELECT item, COALESCE(k.title, w.title) AS title, COALESCE(k.by, w.by) AS by, k.seconds, CASE WHEN w.item IS NOT NULL THEN ${FINISHED} END AS finished
     FROM kept k FULL JOIN w USING (item) WHERE k.item IS NOT NULL OR item IN (SELECT item FROM recent)`, [user.id],
  );
  // One that was begun, and has no length anybody knows, may well be over.
  const open = rows.filter((r) => r.finished !== true);
  const known = await shares(user.id, open.map((r) => keyOf(r.item, "ja")), open.map((r) => r.item));
  return open.filter((r) => known.has(r.item)).sort((a, b) => known.get(b.item)! - known.get(a.item)!).slice(0, MOST).map(({ item, title, by, seconds }) => ({ item, title, by, seconds, known: known.get(item)! }));
}

const both = (names: string[]) => new Intl.ListFormat("en").format(names);

export async function libraryPage(user: User): Promise<LibraryPage> {
  const [chosen, libraries, cards, saved, spotify, words] = await Promise.all([
    one<{ library_sections: unknown }>("SELECT library_sections FROM users WHERE id = $1", [user.id]), listLibraries(user.id), studyRefs(user.id), savedOf(user.id),
    one("SELECT 1 FROM connections WHERE user_id = $1 AND enabled AND type = 'spotify'", [user.id]), one<{ n: number }>("SELECT count(*)::int AS n FROM saved_words WHERE user_id = $1", [user.id]),
  ]);
  const order = Array.isArray(chosen?.library_sections) ? readSections(chosen.library_sections) : [...USUAL];
  const servers = both(libraries.map((l) => l.name)), languages = both(user.languages.map((l) => languageName(l.language)));
  const lists = [...saved.mine.map((p) => ({ id: p.id, name: p.name, count: p.count })), ...saved.lists.flatMap((l) => (/^playlist:[^:]+$/.test(l.item) ? [{ id: l.item.slice("playlist:".length), name: l.title, count: l.count ?? 0 }] : []))];
  const sections = ([
    libraries.length > 0 && { id: "continue", name: "Continue watching", about: `Begun on ${servers}${languages && ` in ${languages}`}` },
    cards.length > 0 && { id: "flashcards", name: "Flashcards", about: "Decks with cards due" },
    { id: "saved", name: "Saved", about: "Videos, series, and playlists" },
    libraries.length > 0 && { id: "new", name: libraries.length > 1 ? "New" : `New on ${servers}`, about: `Added last${languages && ` in ${languages}`}` },
    { id: "books", name: "Books", about: "Books and manga" },
    { id: "recent", name: libraries.length > 0 ? "From YouTube" : "Watched recently", about: libraries.length > 0 ? "Watched last" : "From YouTube" },
    user.languages.some((l) => l.language === "ja") && { id: "easy", name: "Easiest for you", about: "Most known words first" },
    { id: "words", name: "New words", about: "Saved last" },
    spotify && { id: "songs", name: "Songs", about: "Heard last on Spotify" },
    { id: "again", name: "Watch again", about: "Finished over a month ago" },
    { id: "surprise", name: "Surprise me", about: "One saved video at random" },
    ...lists.map((l) => ({ id: `playlist:${l.id}`, name: l.name, about: plural(l.count, "video") })),
  ] as (Section<SectionId> | false | null)[]).filter((s) => !!s);
  const shows = (id: SectionId) => order.includes(id) && sections.some((s) => s.id === id);
  const only = <T>(id: SectionId, of: (userId: string) => Promise<T[]>) => (shows(id) ? of(user.id) : []);
  const [song, books, recent, again, surprise, newWords, songs, open] = await Promise.all([
    songPlaying(user.id), only("books", listBooks), only("recent", recentVideos), only("again", watchAgain), only("surprise", anyKept), only("words", lastWords), only("songs", lastSongs),
    Promise.all(lists.filter((l) => shows(`playlist:${l.id}`)).map((l) => keptPlaylist(user.id, l.id))),
  ]);
  return { order, sections, song, saved, books, words: words?.n ?? 0, cards, libraries, recent, again, surprise, newWords, songs, lists: open.filter((l) => l !== null) };
}

/** Null puts back what the page starts with. */
export async function setSections(userId: string, input: unknown): Promise<void> {
  if (input !== null && !Array.isArray(input)) throw new InvalidInput("That is not a list of sections.");
  await query("UPDATE users SET library_sections = $2 WHERE id = $1", [userId, input && JSON.stringify(readSections(input))]);
}
