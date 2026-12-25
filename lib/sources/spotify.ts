import { one } from "../db";
import { judge, type Observed } from "../entries";
import { languageOfCountry, languageOfScript, normalizeLanguage } from "../languages";
import { pickRule, type Rule } from "../decide";
import { MIN_SECONDS, type Playing } from "../live";
import { request, requestJson, type Reply } from "../net";
import { SPOTIFY_MUSIC, SPOTIFY_PODCASTS } from "../places";
import { str, type Connection, type Heard, type Source } from "./types";

/**
 * Spotify, by asking the account what is playing on any of its devices.
 *
 * Spotify says which language a podcast is in, but never a song. Songs are
 * counted only when asked for, and only when their title or artist is written
 * in a script that settles the language, or a rule names the artist's language.
 * Otherwise the country in the song's ISRC, where its label registered it, is
 * taken as a guess that waits in Review.
 *
 * Every few minutes the list of recently played songs is read as well, for songs
 * the live check missed, such as ones played offline.
 */

export const SPOTIFY_SONGS = "Songs on Spotify";
/** Going to a moment of a song. Connections from before Zuke asked for it work on without. */
const MAY_JUMP = "user-modify-playback-state";
export const SPOTIFY_SCOPE = `user-read-currently-playing user-read-playback-state user-read-recently-played ${MAY_JUMP}`;
const ACCOUNTS = "https://accounts.spotify.com";

/** Both parts are needed for every refresh, so they are encrypted together as the connection's secret. */
type Credentials = { clientSecret: string; refreshToken: string };

type Tokens = { access_token: string; expires_in: number; refresh_token?: string; scope?: string };

/** What went wrong, for a page that follows along to know whether waiting helps. */
export class SpotifyTrouble extends Error {
  constructor(message: string, readonly kind: "sign-in" | "refused" | "busy", readonly seconds = 0) { super(message); }
}

async function tokens(clientId: string, clientSecret: string, body: Record<string, string>): Promise<Tokens> {
  const reply = await request(`${ACCOUNTS}/api/token`, {
    allowPrivate: false, method: "POST", body: new URLSearchParams(body).toString(),
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}` },
  });
  const data = JSON.parse(reply.text || "{}") as Partial<Tokens> & { error?: string };
  if (data.error === "invalid_client") throw new Error("Spotify does not recognize that Client ID and Client secret.");
  // Spotify ends every sign in after six months, whatever is done here.
  if (data.error === "invalid_grant") throw new SpotifyTrouble("Spotify needs a new sign-in. Choose Change, then Continue to Spotify.", "sign-in");
  if (!data.access_token) throw new Error(`Spotify answered with status ${reply.status}.`);
  return data as Tokens;
}

/** Trades the code Spotify sends back after signing in for lasting access. */
export async function finishSpotify(clientId: string, clientSecret: string, code: string, redirect: string): Promise<{ secret: string; account: string }> {
  const t = await tokens(clientId, clientSecret, { grant_type: "authorization_code", code, redirect_uri: redirect });
  if (!t.refresh_token) throw new Error("Spotify did not grant lasting access.");
  const me = await requestJson<{ display_name?: string; id: string }>("https://api.spotify.com/v1/me", { allowPrivate: false, headers: { Authorization: `Bearer ${t.access_token}` } });
  return { secret: JSON.stringify({ clientSecret, refreshToken: t.refresh_token } satisfies Credentials), account: me.display_name || me.id };
}

export const spotifyAuthorizeUrl = (clientId: string, redirect: string, state: string) =>
  `${ACCOUNTS}/authorize?${new URLSearchParams({ client_id: clientId, response_type: "code", redirect_uri: redirect, scope: SPOTIFY_SCOPE, state })}`;

/** `from` holds the refresh tokens it is good for: the one it came from, and any Spotify handed back in its place. */
const access = new Map<string, { token: string; until: number; from: string[]; scope: string }>();

type Access = { token: string; secret?: string; scope: string };

async function accessToken(c: Connection): Promise<Access> {
  const saved = JSON.parse(c.secret) as Credentials;
  const last = access.get(c.id);
  // A new sign-in can grant more, such as the recently played list, so a token from before it is not reused.
  const known = last?.from.includes(saved.refreshToken) ? last : undefined;
  // One that came with a look that then failed was never stored. The one it replaced may be good for nothing, so it is handed back until it is.
  const newest = known?.from.at(-1) ?? saved.refreshToken;
  const toStore = (refreshToken: string) => (refreshToken === saved.refreshToken ? undefined : JSON.stringify({ ...saved, refreshToken } satisfies Credentials));
  if (known && known.until > Date.now()) return { token: known.token, secret: toStore(newest), scope: known.scope };
  const t = await tokens(str(c.config, "clientId"), saved.clientSecret, { grant_type: "refresh_token", refresh_token: newest });
  const next = t.refresh_token ?? newest, scope = t.scope ?? "";
  access.set(c.id, { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000, from: [...new Set([saved.refreshToken, newest, next])], scope });
  return { token: t.access_token, secret: toStore(next), scope };
}

export type Track = { type: "track"; id: string | null; name: string; duration_ms?: number; artists: { id: string | null; name: string }[]; album: { name: string; images?: { url: string; width?: number | null }[] }; external_ids?: { isrc?: string }; external_urls?: { spotify?: string } };
type Episode = { type: "episode"; id: string; name: string; languages?: string[]; language?: string; show: { id: string; name: string; languages?: string[] }; external_urls?: { spotify?: string } };
type NowPlaying = { is_playing: boolean; progress_ms?: number | null; item: Track | Episode | null };

const regions = new Intl.DisplayNames(["en"], { type: "region" });

/**
 * The language a song is in. A guess says the country it came from, and is
 * only made for a language being learned, since asking about every other song
 * would be worse than leaving it out. Many labels release songs in English, so
 * a guess is never counted without an answer.
 */
export function songLanguage(track: Pick<Track, "name" | "artists" | "album" | "external_ids">, rules: Rule[], targets: string[]): { language: string; guessedFrom?: string } | null {
  const artist = track.artists[0]?.name ?? null;
  const rule = pickRule(rules, artist, null);
  if (rule?.action === "skip") return null;
  const written = languageOfScript(track.name) ?? languageOfScript(artist) ?? languageOfScript(track.album.name) ?? normalizeLanguage(rule?.language);
  if (written) return { language: written };
  const country = track.external_ids?.isrc?.slice(0, 2).toUpperCase() ?? "";
  const label = /^[A-Z]{2}$/.test(country) ? languageOfCountry(country) : null;
  return label && targets.includes(label) ? { language: label, guessedFrom: regions.of(country) ?? country } : null;
}

type SongTrack = Pick<Track, "id" | "name" | "artists" | "album" | "external_ids" | "external_urls">;
type Found = NonNullable<ReturnType<typeof songLanguage>>;

/** The song to offer on the Library page while it plays. One that is known to be in a language nobody here learns is left out. */
function worthFollowing(track: Track, rules: Rule[], targets: string[]): Song | null {
  if (pickRule(rules, track.artists[0]?.name ?? null, null)?.action === "skip") return null;
  const language = songLanguage(track, rules, targets)?.language ?? languageOfCountry(track.external_ids?.isrc?.slice(0, 2) ?? "");
  return language && !targets.includes(language) ? null : songOf(track);
}

/** One song, named by its first artist, since that is who an answer in Review is remembered for. */
function songItem(track: SongTrack, found: Found): Observed {
  return {
    category: "listening", library: SPOTIFY_MUSIC, title: track.name, series: track.artists[0]?.name || "Unknown artist",
    url: track.external_urls?.spotify ?? null, mediaRef: track.id ? { spotify: track.id } : {}, subtitleLanguage: null,
    // A guess is never counted without an answer.
    tracks: [{ language: found.guessedFrom ? null : found.language, title: null, selected: true }],
    originalLanguage: found.guessedFrom ? found.language : null,
    reviewReason: found.guessedFrom && `Guessed from the label, which is in ${found.guessedFrom}.`,
  };
}

// ----------------------------------------------------------- following a song

/** A song as pages show it. */
export type Song = { id: string; title: string; artist: string; seconds: number; cover: string | null };

/** Null for a file from somebody's own disk, which Spotify has no name for. */
export function songOf(track: Track): Song | null {
  // The smallest picture that is still sharp at the size of a line of text.
  const cover = (track.album.images ?? []).filter((i) => i.url.startsWith("https://i.scdn.co/")).sort((a, b) => (a.width ?? 0) - (b.width ?? 0)).find((i) => (i.width ?? 0) >= 150)?.url ?? null;
  return track.id ? { id: track.id, title: track.name, artist: track.artists.map((a) => a.name).join(", "), seconds: (track.duration_ms ?? 0) / 1000, cover } : null;
}

function refusal(status: number, retryAfter?: string): Error {
  if (status === 403) return new SpotifyTrouble("Spotify refused. The owner of the Spotify app needs Premium, and your account must be on its user list.", "refused");
  if (status === 429) return new SpotifyTrouble("Spotify says too many requests. It will be tried again later.", "busy", Number(retryAfter) || 30);
  return new Error(`Spotify answered with status ${status}.`);
}

/** `secret` is there when it has to be stored in place of the old one. */
async function ask(c: Connection, path: string, method = "GET"): Promise<Access & { reply: Reply }> {
  const attempt = async () => {
    const given = await accessToken(c);
    return { ...given, reply: await request(`https://api.spotify.com/v1/${path}`, { allowPrivate: false, method, headers: { Authorization: `Bearer ${given.token}` } }) };
  };
  const first = await attempt();
  if (first.reply.status !== 401) return first;
  // Taken back before its time was up, such as after a new sign-in elsewhere.
  access.get(c.id)!.until = 0;
  return attempt();
}

/** What the account plays this moment, and how far it is, in seconds. */
export async function playingNow(c: Connection): Promise<{ track: Track | null; playing: boolean; position: number; jumps: boolean; secret?: string }> {
  const asked = Date.now();
  const { reply, secret, scope } = await ask(c, "me/player/currently-playing?additional_types=track,episode");
  if (reply.status !== 200 && reply.status !== 204) throw refusal(reply.status, reply.headers["retry-after"]);
  const now = reply.status === 200 && reply.text ? (JSON.parse(reply.text) as NowPlaying) : null;
  const track = now?.item?.type === "track" ? now.item : null, playing = Boolean(track && now!.is_playing);
  // The song went on while the answer was on its way.
  return { track, playing, position: (now?.progress_ms ?? 0) / 1000 + (playing ? (Date.now() - asked) / 2000 : 0), jumps: scope.split(" ").includes(MAY_JUMP), secret };
}

export async function trackById(c: Connection, id: string): Promise<{ track: Track | null; secret?: string }> {
  const { reply, secret } = await ask(c, `tracks/${id}`);
  if (reply.status === 404 || reply.status === 400) return { track: null, secret };
  if (reply.status !== 200) throw refusal(reply.status, reply.headers["retry-after"]);
  return { track: JSON.parse(reply.text) as Track, secret };
}

/** Goes to a moment of the song that plays. */
export async function jumpTo(c: Connection, seconds: number): Promise<{ secret?: string }> {
  const { reply, secret } = await ask(c, `me/player/seek?position_ms=${Math.round(seconds * 1000)}`, "PUT");
  if (reply.status === 403) throw new Error("Spotify allows that only with Premium.");
  if (reply.status === 404) throw new Error("Spotify is not open anywhere.");
  if (reply.status >= 400) throw refusal(reply.status, reply.headers["retry-after"]);
  return { secret };
}

export type Played = { track: Track | null; played_at: string };

/** The live check and the recently played list name a song the same way, so one can tell what the other already heard. */
const songKey = (track: SongTrack) => `track/${track.id ?? track.name}`;

/**
 * Songs from the recently played list that ended after `after` and before
 * `before`, and how far the list has been read. Spotify gives only the time
 * each song ended, so a song counts back from then to the end of the one
 * before it, and never longer than the song.
 */
export function playedSongs(items: Played[], after: number, before: number, connectionId: string, context: { rules: Rule[]; targets: string[] }): { played: Heard[]; until: number } {
  const plays = items.flatMap((i) => (i.track?.type === "track" && Number.isFinite(Date.parse(i.played_at)) ? [{ track: i.track, end: Date.parse(i.played_at) }] : [])).sort((a, b) => a.end - b.end);
  const played: Heard[] = [];
  let until = after;
  plays.forEach(({ track, end }, i) => {
    if (end <= after || end > before) return;
    until = end;
    const found = songLanguage(track, context.rules, context.targets);
    const start = Math.max(end - (track.duration_ms ?? 0), plays[i - 1]?.end ?? -Infinity);
    if (!found || end - start < MIN_SECONDS * 1000) return;
    played.push({
      key: songKey(track),
      entry: {
        ...judge(songItem(track, found), context), category: "listening", title: track.name, source: "spotify",
        occurred_at: new Date(start), seconds: (end - start) / 1000, estimated: true, connection_id: connectionId,
        external_id: `spotify:${connectionId}:played:${songKey(track)}:${end}`,
      },
    });
  });
  return { played, until };
}

/** How often the recently played list is read. Spotify keeps the last 50 songs, a few hours of music. */
const HEARD_EVERY_MS = 5 * 60_000;
/** The live check logs a song a minute or so after it ends, so newer ones wait for the next read. */
const SETTLED_MS = 5 * 60_000;

export const spotify: Source = {
  intervalSeconds: 20,

  async test(c) {
    await accessToken(c);
    return { message: "Connected." };
  },

  async poll(c, { rules, targets }) {
    const { token, secret } = await accessToken(c);
    const reply = await request("https://api.spotify.com/v1/me/player/currently-playing?additional_types=track,episode", { allowPrivate: false, headers: { Authorization: `Bearer ${token}` } });
    if (reply.status === 401) access.get(c.id)!.until = 0;
    // 204 means nothing is playing.
    if (reply.status !== 204 && reply.status !== 200) throw refusal(reply.status);
    const now = reply.status === 200 && reply.text ? (JSON.parse(reply.text) as NowPlaying) : null;
    const counting = str(c.config, "songs") === "count";
    const heard = counting ? await recentlyPlayed(c, token, { rules, targets }) : {};
    const state = { ...heard.state, song: now?.is_playing && now.item?.type === "track" ? worthFollowing(now.item, rules, targets) : null };
    if (!now?.item) return { playing: [], secret, ...heard, state };

    const item = now.item;
    const common = { category: "listening" as const, originalLanguage: null, subtitleLanguage: null, url: item.external_urls?.spotify ?? null };
    let playing: Playing | null = null;
    if (item.type === "episode") {
      const language = item.languages?.[0] ?? item.language ?? item.show.languages?.[0] ?? null;
      playing = {
        key: `episode/${item.id}`, playing: now.is_playing,
        item: { ...common, library: SPOTIFY_PODCASTS, title: item.name, series: item.show.name, tracks: [{ language, title: null, selected: true }], originalLanguage: languageOfScript(item.name) ?? languageOfScript(item.show.name), mediaRef: { spotify: item.id } },
      };
    } else if (counting) {
      // A song in no known language is left out quietly, since asking about every one would be worse.
      const found = songLanguage(item, rules, targets);
      if (found) playing = { key: songKey(item), playing: now.is_playing, item: songItem(item, found) };
    }
    return { playing: playing ? [playing] : [], secret, ...heard, state };
  },
};

async function recentlyPlayed(c: Connection, token: string, context: { rules: Rule[]; targets: string[] }): Promise<{ played?: Heard[]; state?: Record<string, unknown> }> {
  if (Date.now() - Number(c.state.heardAt ?? 0) < HEARD_EVERY_MS) return {};
  const reply = await request("https://api.spotify.com/v1/me/player/recently-played?limit=50", { allowPrivate: false, headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  // A sign-in from before Zuke asked to read this list is refused, and the live check goes on without it. The same when it cannot be reached.
  if (reply?.status !== 200) return { state: { heardAt: Date.now() } };
  const after = Number(c.state.heardUntil ?? c.created_at?.getTime() ?? Date.now());
  // A song on repeat, or the last one of the day while it shows as paused, is in the list before the live check has logged it.
  // Only then can the two be compared, so the list is read up to where the live check is still counting.
  const counting = await one<{ since: Date | null }>("SELECT min(started_at) AS since FROM live_sessions WHERE connection_id = $1", [c.id]);
  const before = Math.min(Date.now() - SETTLED_MS, counting?.since?.getTime() ?? Infinity);
  const { played, until } = playedSongs((JSON.parse(reply.text) as { items: Played[] }).items ?? [], after, before, c.id, context);
  return { played, state: { heardAt: Date.now(), heardUntil: until } };
}
