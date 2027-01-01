import { randomUUID } from "node:crypto";
import { atOnce } from "./atOnce";
import type { User } from "./auth";
import { one, query, transaction } from "./db";
import { studiedSound, withSound } from "./decide";
import { byHand, insertEntry, InvalidInput, judge, languageContext } from "./entries";
import { addressOf, mediaItem, readItem } from "./items";
import { openLibrary } from "./media";
import { explainError, isAway } from "./net";
import { opening, type Opening } from "./opening";
import { timesOf, watchedOf } from "./playlists";
import { isSaved } from "./saved";
import { sourceLabel } from "./sources/catalog";
import { str, type Connection, type LibraryItem } from "./sources/types";
import { isWatched } from "./upNext";
import { knownVideo, lookupVideo, videoItem } from "./youtube";

/**
 * What somebody does with a video of the library without opening it: marks it
 * as watched or not, takes it off Continue watching, or logs it.
 *
 * A media server knows who watched what, so a mark goes there. Zuke keeps it
 * too, since its playlists and some sections go by its own log, and since
 * YouTube lets no app mark anything. A mark is never time.
 */

/** What is known of something in the library that is held. */
export type About = {
  /** Null for somebody whose marks would land on the owner of the server. */
  watched: boolean | null;
  /** By itself, and not only in a playlist. */
  saved: boolean;
  seconds: number | null;
  /** Where the server says it was left. */
  position: number;
  /** The series of an episode. */
  show: string | null;
  /** How many episodes before this one are not watched. */
  before: number;
  /** Where it opens outside of Zuke. */
  site: Opening["site"];
  /** Whether it can be taken off Continue watching. */
  removable: boolean;
};

/** The episodes before one. Servers list specials along with the rest, and those come before nothing but other specials. */
export function earlierThan<T extends Pick<LibraryItem, "id" | "special">>(episodes: T[], id: string): T[] {
  const at = episodes.findIndex((e) => e.id === id);
  return episodes.slice(0, Math.max(0, at)).filter((e) => Boolean(e.special) === Boolean(episodes[at]!.special));
}

function read(value: unknown) {
  const item = typeof value === "string" ? value : "", parts = readItem(item);
  // A playlist on a server is only ever a part of one of Zuke's.
  if (!parts || addressOf(item) === null) throw new InvalidInput("That is not in the\u00a0library.");
  return { item, ...parts };
}

async function siteOf(userId: string, { kind, connection, id }: { kind: string; connection: string | null; id: string }): Promise<Opening["site"]> {
  if (!connection) return kind === "playlist" ? { name: "YouTube", url: `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}` } : opening({ source: "youtube", url: null, media_ref: { youtube: id }, connection: null }).site;
  const c = await one<{ type: string; url: string | null; machine: string | null }>("SELECT type, config->>'url' AS url, state->>'machine' AS machine FROM connections WHERE id = $1 AND user_id = $2", [connection, userId]);
  return c && opening({ source: c.type, url: null, media_ref: { [c.type]: id }, connection: { id: connection, ...c } }).site;
}

/** `show` and `length` are what the page knows, which spares the server a question, and YouTube. */
export async function aboutHeld(userId: string, name: string, { show, length }: { show: string | null; length: number | null }): Promise<About> {
  const { item, kind, connection: id, id: plain, block } = read(name);
  const [saved, site] = await Promise.all([isSaved(userId, item), siteOf(userId, { kind, connection: id, id: plain })]);
  const held: About = { watched: false, saved, seconds: null, position: 0, show, before: 0, site, removable: false };
  if (!id) {
    if (block) return held;
    // Without asking YouTube, which a finger that only rests on a picture is no reason for.
    const seconds = (await knownVideo(plain))?.answer?.seconds || length;
    return { ...held, seconds, watched: isWatched({ item, seconds }, await watchedOf(userId, [item])) };
  }
  const opened = await openLibrary(userId, id), { library } = opened, whom = await library.changes(opened.connection), theirs = whom !== null, connection = whom?.connection ?? opened.connection;
  if (block) {
    const episodes = kind === "show" ? await library.episodes(connection, plain) : [];
    return { ...held, watched: theirs ? episodes.length > 0 && episodes.every((e) => e.watched) : null };
  }
  let episodes = show ? await library.episodes(connection, show) : [], video = episodes.find((e) => e.id === plain);
  if (!video) {
    video = (await library.video(connection, plain)).item;
    episodes = video.show ? await library.episodes(connection, video.show) : [];
  }
  const { watched, seconds, position } = video;
  return { ...held, watched: theirs ? watched : null, seconds, position, show: video.show, before: theirs ? earlierThan(episodes, plain).filter((e) => !e.watched).length : 0, removable: theirs && Boolean(library.hide) };
}

// ------------------------------------------------------------------- watched or not

type Mark = { watched: boolean; already: number; marked_at: Date };
const marksOf = async (userId: string, items: string[]) => new Map((await query<Mark & { item: string }>("SELECT item, watched, already, marked_at FROM watched_marks WHERE user_id = $1 AND item = ANY($2)", [userId, items])).map((m) => [m.item, m]));

const changed = () => new InvalidInput("The connection was changed in the\u00a0meantime.");

/** Whose marks they are: the server, and the person the connection followed as this began. */
type Where = { userId: string; connection: Connection | null; /** As the server itself knows them. */ person: string };
/** Somebody can choose another person for the connection while a long series is on its way, and then the rest is not for them. The lock has such a change wait for what is written right now, which it then finds and deletes. */
const STILL_THEIRS = (connection: string, account: string) => `(${connection}::uuid IS NULL OR EXISTS (SELECT 1 FROM connections WHERE id = ${connection}::uuid AND COALESCE(config->>'account', '') = ${account} FOR SHARE))`;
const keyOf = ({ connection }: Where) => [connection?.id ?? null, str(connection?.config ?? {}, "account")];

/** Keeps a mark, or takes away what was there. */
async function keepMark(where: Where, item: string, mark: Mark | undefined): Promise<void> {
  if (!mark) return void await query("DELETE FROM watched_marks WHERE user_id = $1 AND item = $2", [where.userId, item]);
  const kept = await query(
    `INSERT INTO watched_marks (user_id, connection_id, item, watched, already, marked_at) SELECT $1, $2::uuid, $4, $5, $6, $7 WHERE ${STILL_THEIRS("$2", "$3")}
     ON CONFLICT (user_id, item) DO UPDATE SET watched = excluded.watched, already = excluded.already, marked_at = excluded.marked_at RETURNING item`,
    [where.userId, ...keyOf(where), item, mark.watched, mark.already, mark.marked_at],
  );
  if (!kept.length) throw changed();
}

/** Ahead of telling a server that dates it like a viewing, and whose history can be read at any moment. Without an answer it may have done it all the same. */
async function tell(where: Where, video: string): Promise<void> {
  const told = await query(`INSERT INTO told_watched (connection_id, person, video) SELECT $1::uuid, $3, $4 WHERE ${STILL_THEIRS("$1", "$2")} ON CONFLICT (connection_id, person, video) DO UPDATE SET told_at = now() RETURNING video`, [...keyOf(where), where.person, video]);
  if (!told.length) throw changed();
}

/** How a video was before it was marked. `watched` is what its server said, and null where that stays as it is. */
type Was = { item: string; id: string; watched: boolean | null; position: number; seconds: number; mark: Mark | undefined };
/**
 * What can still be taken back, for as long as the page offers it and longer.
 * It stays here, since a series can be a thousand episodes, and since nobody
 * has to check then what comes back from a page. `at` is the mark each of them
 * got, and one that has another by now was changed again in the meantime.
 */
type Change = {
  user: string; watched: boolean; connection: string | null;
  /** Whose connection it was, and whom it was about there. */
  whose: string;
  /** Whose episodes they are, when it was about several. */
  show: string | null;
  were: Done[]; until: number;
};
/** `tried` is for one that its server was asked to put back, which it can have done without saying so. */
type Done = Was & { at: number; tried?: true };
const undoable = new Map<string, Change>();
const UNDO_MS = 5 * 60_000;

export type Marked = {
  /** For `undoWatched`. Null when nothing is different now. */
  undo: string | null;
  /** Every video that changed. Whoever keeps a place in one of them forgets it. */
  items: string[];
  /** Null for YouTube. */
  server: string | null;
  /** How many could not be marked, and why the first of them could not. */
  failed: number; why: string | null;
};

/** A series can have a thousand episodes, and each is a request of its own. */
const AT_A_TIME = 6;
/** Does it for each of them, and goes on when one fails. Once a server does not answer at all, the rest are not tried, which would take a wait for each. */
async function each<T>(all: T[], work: (one: T) => Promise<void>): Promise<{ done: T[]; failed: number; why: string | null }> {
  const inTurn = atOnce(AT_A_TIME), done = new Set<T>();
  let why: string | null = null, away = false;
  await Promise.all(all.map((one) => inTurn(async () => {
    if (away) return;
    try { await work(one); done.add(one); } catch (err) { away ||= isAway(err); why ??= explainError(err); }
  })));
  return { done: all.filter((one) => done.has(one)), failed: all.length - done.size, why };
}

const serverName = (c: Connection) => sourceLabel(c.type);
const personOf = (c: Connection) => JSON.stringify([c.config.url, c.config.account]);

/** A server for changing something there, with whom that is about. */
async function openForChanges(userId: string, id: string) {
  const { library, connection } = await openLibrary(userId, id), whom = await library.changes(connection);
  if (!whom) throw new InvalidInput(`Zuke can only do that for the owner of this ${serverName(connection)}\u00a0server.`);
  return { library, ...whom, whose: `${personOf(connection)} ${whom.person}` };
}

/** One change after another for each person, so that taking back a long one never meets a newer mark halfway. */
const turns = new Map<string, ReturnType<typeof atOnce>>();
function inTurn<T>(userId: string, work: () => Promise<T>): Promise<T> {
  const turn = turns.get(userId) ?? atOnce(1);
  turns.set(userId, turn);
  return turn(work);
}

/** Marks a video, a series, or with `earlier` an episode and all before it. */
export async function setWatched(userId: string, input: Record<string, unknown>): Promise<Marked> {
  const { connection: id } = read(input.item);
  // Whoever the connection follows by the time it is this one's turn, it is meant for the person of now.
  const person = id && personOf((await openLibrary(userId, id)).connection);
  return inTurn(userId, () => mark(userId, input, person));
}
async function mark(userId: string, input: Record<string, unknown>, person: string | null): Promise<Marked> {
  const { item, kind, connection: id, id: plain, block } = read(input.item), watched = input.watched === true;
  if (!id && block) throw new InvalidInput("Only a video can be marked as\u00a0watched.");
  const server = id ? await openForChanges(userId, id) : null;
  if (server && personOf(server.connection) !== person) throw changed();
  let show = kind === "show" ? plain : null;
  const found = await (async (): Promise<Omit<Was, "mark">[]> => {
    if (!server) return [{ item, id: plain, watched: null, position: 0, seconds: 0 }];
    const { connection, library } = server, was = (v: LibraryItem) => ({ item: mediaItem(connection.id, v.id), id: v.id, watched: v.watched === watched ? null : v.watched, position: v.position, seconds: v.seconds ?? 0 });
    if (show) return (await library.episodes(connection, show)).map(was);
    const { item: video } = await library.video(connection, plain);
    show = input.earlier === true ? video.show : null;
    return (show ? [...earlierThan(await library.episodes(connection, show), plain), video] : [video]).map(was);
  })();
  const items = found.map((v) => v.item), [marks, times] = await Promise.all([marksOf(userId, items), timesOf(userId, items)]);
  // What is so already, there and here, is left alone.
  const isSo = (v: (typeof found)[number]) => v.watched === null && marks.get(v.item)?.watched === watched && (watched || !times.get(v.item)?.seconds);
  const were = found.filter((v) => !isSo(v)).map((v) => ({ ...v, mark: marks.get(v.item), at: 0 })), where: Where = { userId, connection: server?.connection ?? null, person: server?.person ?? "" };
  const { done, failed, why } = await each(were, async (v) => {
    // Never the time of the mark before, by which Undo tells them apart.
    v.at = Math.max(Date.now(), (v.mark?.marked_at.getTime() ?? 0) + 1);
    await keepMark(where, v.item, { watched, already: watched ? 0 : (times.get(v.item)?.all ?? 0), marked_at: new Date(v.at) });
    if (!server || v.watched === null) return;
    try {
      if (watched && server.library.datesMarks) await tell(where, v.id);
      await server.library.mark(server.connection, v.id, watched);
    } catch (err) {
      await keepMark(where, v.item, v.mark);
      throw err;
    }
  });
  if (failed && !done.length) throw new InvalidInput(why!);
  for (const [key, { until }] of undoable) if (until < Date.now()) undoable.delete(key);
  const undo = done.length ? randomUUID() : null;
  if (undo) undoable.set(undo, { user: userId, connection: id, watched, whose: server?.whose ?? "", show, were: done, until: Date.now() + UNDO_MS });
  return { undo, items: done.map((v) => v.item), server: server && serverName(server.connection), failed, why };
}

/** `items` are as they were, `lost` of them without the place they were left at. Those that played or were marked again `since` stay as they are. */
export type Undone = { items: string[]; lost: number; since: number; failed: number; why: string | null };

/** Puts back what `setWatched` changed, once. How often and when something was last played, a server only knows anew. */
export const undoWatched = (userId: string, undo: unknown) => inTurn(userId, () => takeBack(userId, undo));
async function takeBack(userId: string, undo: unknown): Promise<Undone> {
  const name = String(undo), change = undoable.get(name), nothing: Undone = { items: [], lost: 0, since: 0, failed: 0, why: "That cannot be undone\u00a0anymore." };
  if (!change || change.user !== userId || change.until < Date.now()) return nothing;
  undoable.delete(name);
  const again = (were: Done[]) => { if (were.length) undoable.set(name, { ...change, were }); };
  const { connection: id, show } = change;
  const opened = await (async () => {
    if (!id) return { server: null, now: new Map<string, LibraryItem>() };
    const server = await openForChanges(userId, id), { connection, library } = server;
    const videos = show ? await library.episodes(connection, show) : [(await library.video(connection, change.were[0]!.id)).item];
    return { server, now: new Map(videos.map((v) => [v.id, v])) };
  })().catch((err: unknown) => explainError(err));
  if (typeof opened === "string") { again(change.were); return { ...nothing, failed: change.were.length, why: opened }; }
  const { server, now } = opened;
  if (server && server.whose !== change.whose) return nothing;
  const marks = await marksOf(userId, change.were.map((w) => w.item)), where: Where = { userId, connection: server?.connection ?? null, person: server?.person ?? "" };
  const isAsLeft = (w: Done) => {
    if (marks.get(w.item)?.marked_at.getTime() !== w.at) return false;
    if (w.watched === null) return true;
    const { watched, position } = now.get(w.id) ?? {};
    // A mark leaves no place behind, so where there is one it played since.
    return (watched === change.watched && !position) || (w.tried === true && watched === w.watched && (!position || Math.abs(position - w.position) < 1));
  };
  const were = change.were.filter(isAsLeft);
  let lost = 0;
  const { done, failed, why } = await each(were, async (w) => {
    if (server && w.watched !== null) {
      const { connection, library } = server, { watched } = w;
      if (watched && library.datesMarks) await tell(where, w.id);
      w.tried = true;
      // After a try whose answer got lost only the rest can be missing.
      if (now.get(w.id)!.watched !== watched) await library.mark(connection, w.id, watched);
      if (w.position && w.seconds) await library.leaveAt(connection, w.id, { position: w.position, seconds: w.seconds, watched }).catch(() => { lost++; });
    }
    await keepMark(where, w.item, w.mark);
  });
  // Those a server did not answer for can be tried once more.
  again(were.filter((w) => !done.includes(w)));
  return { items: done.map((w) => w.item), lost, since: change.were.length - were.length, failed, why };
}

// ------------------------------------------------------------- off the list, and into the log

export async function takeOff(userId: string, name: unknown): Promise<void> {
  const { kind, connection: id, id: plain } = read(name);
  const { connection, library } = await openForChanges(userId, kind === "media" && id ? id : "");
  if (!library.hide) throw new InvalidInput(`${serverName(connection)} has no way to take a video off that\u00a0list.`);
  await library.hide(connection, plain);
}

/** `id` is the new entry. Without one, `reason` says why nothing was logged. */
export type Logged = { id: string | null; seconds: number; reason: string | null; /** Its language has to be chosen in Review first. */ waits: boolean };

/** Logs a whole video as of now, for one that was watched where Zuke could not see it. */
export async function logNow(user: Pick<User, "id">, name: unknown): Promise<Logged> {
  const { kind, connection: id, id: plain, block } = read(name);
  if (block) throw new InvalidInput("Only a video can be logged.");
  const seen = await (async () => {
    if (!id) {
      const video = await lookupVideo(plain);
      return video && { observed: videoItem(video), seconds: video.seconds, type: kind };
    }
    const { connection, library } = await openLibrary(user.id, id);
    const { observed, item } = await library.video(connection, plain);
    return { observed, seconds: item.seconds ?? 0, type: connection.type };
  })();
  if (!seen?.seconds) throw new InvalidInput("Nobody says how long that video\u00a0is.");
  const { observed, seconds, type } = seen, context = await languageContext(user.id, id);
  // With the sound somebody learns from, where there are several, as when it plays in Zuke.
  const studied = studiedSound(observed.tracks, context.targets), judged = judge(studied < 0 ? observed : { ...observed, tracks: withSound(observed.tracks, studied) }, context);
  if (judged.status === "skipped") return { id: null, seconds, reason: judged.language_reason ?? null, waits: false };
  const entry = byHand({ ...judged, source: type, occurred_at: new Date(), seconds, connection_id: id });
  return { id: await transaction((db) => insertEntry(db, user.id, entry)), seconds, reason: null, waits: judged.status === "review" };
}
