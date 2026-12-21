import { languageOfScript, normalizeLanguage } from "../languages";
import { pickRule } from "../decide";
import type { Playing } from "../live";
import { request, requestJson } from "../net";
import { str, type Connection, type Source } from "./types";

/**
 * Spotify, by asking the account what is playing on any of its devices.
 *
 * Spotify says which language a podcast is in, but never a song. Songs are
 * counted only when asked for, and only when their title or artist is written
 * in a script that settles the language.
 */

export const SPOTIFY_SONGS = "Songs on Spotify";
/** Kept as the library, so that the stats can tell the two apart. */
export const SPOTIFY_MUSIC = "Spotify music";
export const SPOTIFY_PODCASTS = "Spotify podcasts";
export const SPOTIFY_SCOPE = "user-read-currently-playing user-read-playback-state";
const ACCOUNTS = "https://accounts.spotify.com";

/** Both parts are needed for every refresh, so they are encrypted together as the connection's secret. */
type Credentials = { clientSecret: string; refreshToken: string };

type Tokens = { access_token: string; expires_in: number; refresh_token?: string };

async function tokens(clientId: string, clientSecret: string, body: Record<string, string>): Promise<Tokens> {
  const reply = await request(`${ACCOUNTS}/api/token`, {
    allowPrivate: false, method: "POST", body: new URLSearchParams(body).toString(),
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}` },
  });
  const data = JSON.parse(reply.text || "{}") as Partial<Tokens> & { error?: string };
  if (data.error === "invalid_client") throw new Error("Spotify does not recognize that Client ID and Client secret.");
  // Spotify ends every sign in after six months, whatever is done here.
  if (data.error === "invalid_grant") throw new Error("Spotify needs you to sign in again. Choose Change, then Continue to Spotify.");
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

const access = new Map<string, { token: string; until: number }>();

async function accessToken(c: Connection): Promise<{ token: string; secret?: string }> {
  const known = access.get(c.id);
  if (known && known.until > Date.now()) return { token: known.token };
  const saved = JSON.parse(c.secret) as Credentials;
  const t = await tokens(str(c.config, "clientId"), saved.clientSecret, { grant_type: "refresh_token", refresh_token: saved.refreshToken });
  access.set(c.id, { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 });
  const changed = t.refresh_token && t.refresh_token !== saved.refreshToken;
  return { token: t.access_token, secret: changed ? JSON.stringify({ ...saved, refreshToken: t.refresh_token! }) : undefined };
}

type Track = { type: "track"; id: string | null; name: string; artists: { id: string | null; name: string }[]; album: { name: string }; external_urls?: { spotify?: string } };
type Episode = { type: "episode"; id: string; name: string; languages?: string[]; language?: string; show: { id: string; name: string; languages?: string[] }; external_urls?: { spotify?: string } };
type NowPlaying = { is_playing: boolean; item: Track | Episode | null };

export const spotify: Source = {
  intervalSeconds: 20,

  async test(c) {
    await accessToken(c);
    return { message: "Connected." };
  },

  async poll(c, { rules }) {
    const { token, secret } = await accessToken(c);
    const reply = await request("https://api.spotify.com/v1/me/player/currently-playing?additional_types=track,episode", { allowPrivate: false, headers: { Authorization: `Bearer ${token}` } });
    if (reply.status === 401) access.delete(c.id);
    if (reply.status === 403) throw new Error("Spotify refused. The owner of the Spotify app needs Premium, and your account must be on its user list.");
    if (reply.status === 429) throw new Error("Spotify says too many requests. It will be tried again later.");
    // 204 means nothing is playing.
    if (reply.status !== 204 && reply.status !== 200) throw new Error(`Spotify answered with status ${reply.status}.`);
    const now = reply.status === 200 && reply.text ? (JSON.parse(reply.text) as NowPlaying) : null;
    if (!now?.item) return { playing: [], secret };

    const item = now.item;
    const common = { category: "listening" as const, originalLanguage: null, subtitleLanguage: null, url: item.external_urls?.spotify ?? null };
    let playing: Playing | null = null;
    if (item.type === "episode") {
      const language = item.languages?.[0] ?? item.language ?? item.show.languages?.[0] ?? null;
      playing = {
        key: `episode/${item.id}`, playing: now.is_playing,
        item: { ...common, library: SPOTIFY_PODCASTS, title: item.name, series: item.show.name, tracks: [{ language, title: null, selected: true }], originalLanguage: languageOfScript(item.name) ?? languageOfScript(item.show.name), mediaRef: { spotify: item.id } },
      };
    } else if (str(c.config, "songs") === "count") {
      const artist = item.artists[0]?.name ?? null;
      const language = languageOfScript(item.name) ?? languageOfScript(artist) ?? languageOfScript(item.album.name) ?? normalizeLanguage(pickRule(rules, artist, null)?.language);
      // One entry for a stretch of songs, not one for each. A song in no known
      // language is left out quietly, since asking about every one would be worse.
      if (language) playing = { key: `songs/${language}`, playing: now.is_playing, item: { ...common, library: SPOTIFY_MUSIC, url: null, title: "Songs", series: SPOTIFY_SONGS, tracks: [{ language, title: null, selected: true }], mediaRef: {} } };
    }
    return { playing: playing ? [playing] : [], secret };
  },
};
