import { canDecrypt, decrypt, encrypt } from "./crypto";
import { one, query, transaction } from "./db";
import { KEPT_BY_DECK } from "./deckChoices";
import { InvalidInput, languageContext } from "./entries";
import { normalizeLanguage } from "./languages";
import { explainError } from "./net";
import { SOURCES } from "./sources";
import type { AnkiServer } from "./sources/ankiServer";
import { BY_DECK, CATALOG } from "./sources/catalog";
import { deckMap } from "./sources/deckLanguages";
import { finishSpotify, spotifyAuthorizeUrl } from "./sources/spotify";
import { SOON, soon } from "./sources/youtubePlaylist";
import { str, type Connection, type Discovery } from "./sources/types";

/** Creating, testing, and editing connections to other services. */

type Row = Omit<Connection, "secret"> & { secret: string | null };

/** What the browser is allowed to see. Never includes the secret. */
export type ConnectionView = {
  id: string;
  type: string;
  name: string;
  config: Record<string, unknown>;
  enabled: boolean;
  last_ok_at: Date | null;
  last_error: string | null;
  username: string;
  mine: boolean;
  /** How far bringing in the past has come, or null when it was not asked for. */
  history: { found: number; done: boolean } | null;
  /** Saved words this connection has not received yet. */
  waiting: number;
  rules: { value: string; action: string; language: string | null }[];
  /** For an Anki on a server: how it stands with AnkiWeb. */
  ankiweb: AnkiServer | null;
};

export const open = (row: Row): Connection => ({ ...row, secret: row.secret ? decrypt(row.secret) : "" });
/** One that was saved with another APP_SECRET counts as missing, so that it can be entered again, or the connection removed. */
const openAnyway = (row: Row): Connection => open(row.secret && !canDecrypt(row.secret) ? { ...row, secret: null } : row);

/** Whose log a new connection may fill: anyone's for an admin, otherwise only one's own. */
export async function listMembers(user: { id: string; username: string; is_admin: boolean }): Promise<{ id: string; username: string }[]> {
  if (!user.is_admin) return [{ id: user.id, username: user.username }];
  return query("SELECT id, username FROM users ORDER BY id <> $1, username", [user.id]);
}

/** Apps for a single language. They never get words in another one, so those do not wait for them. */
const ONLY_IN = Object.fromEntries(CATALOG.flatMap((c) => (c.language ? [[c.type, c.language]] : [])));

/** A person sees the connections that fill their log, plus any they made for somebody else. */
export async function listConnections(userId: string): Promise<ConnectionView[]> {
  return query<ConnectionView>(
    `SELECT c.id, c.type, c.name, c.config, c.enabled, c.last_ok_at, c.last_error, u.username, c.user_id = $1 AS mine, c.state->'history' AS history, NULLIF(c.state->'ankiweb', 'null') AS ankiweb,
       (SELECT count(*)::int FROM saved_words w WHERE w.user_id = c.user_id AND COALESCE(c.config->>'wordDeck', '') <> ''
          AND w.language = COALESCE($2::jsonb->>c.type, w.language)
          AND NOT EXISTS (SELECT 1 FROM word_deliveries d WHERE d.word_id = w.id AND d.connection_id = c.id)) AS waiting,
       COALESCE((SELECT json_agg(json_build_object('value', r.value, 'action', r.action, 'language', r.language))
                 FROM language_rules r WHERE r.connection_id = c.id AND r.scope = 'library'), '[]') AS rules
     FROM connections c JOIN users u ON u.id = c.user_id
     WHERE c.user_id = $1 OR c.created_by = $1 ORDER BY c.created_at, c.id`,
    [userId, JSON.stringify(ONLY_IN)],
  );
}

export type ConnectionInput = {
  type?: unknown;
  name?: unknown;
  config?: unknown;
  secret?: unknown;
  /** Only an admin may fill somebody else's log. */
  user_id?: unknown;
  /** Library name to what its audio should be taken as: "tag", "skip", or a language code. */
  libraries?: unknown;
};

const ALLOWED_KEYS = ["url", "account", "secondsPerAnswer", "code", "screen", "history", "wordDeck", "noteType", "clientId", "songs", "subtitles", ...KEPT_BY_DECK];

function readConfig(type: string, input: unknown): Record<string, unknown> {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const config: Record<string, unknown> = {};
  for (const key of ALLOWED_KEYS) {
    const value = raw[key];
    if (typeof value === "string" && value.length <= 2000) config[key] = value.trim();
    else if (key === "secondsPerAnswer" && typeof value === "number") config[key] = value;
    else if (KEPT_BY_DECK.includes(key) && value && typeof value === "object") config[key] = value;
  }
  const fields = CATALOG.find((c) => c.type === type)!.fields;
  if (fields.some((f) => f.key === "url")) {
    const url = String(config.url ?? "");
    if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) throw new InvalidInput("The address must start with http:// or https://.");
  }
  if (config.history && config.history !== "all" && !/^\d{4}-\d{2}-\d{2}$/.test(String(config.history))) throw new InvalidInput("Choose a start date for past viewing.");
  if (config.secondsPerAnswer !== undefined && config.secondsPerAnswer !== "") {
    const n = Number(config.secondsPerAnswer);
    if (!(n >= 1 && n <= 120)) throw new InvalidInput("Seconds per answer must be between 1 and 120.");
    config.secondsPerAnswer = n;
  }
  return config;
}

type Actor = { id: string; is_admin: boolean };

/** Reads the form. For an edit, a blank secret keeps the stored one. */
async function draft(actor: Actor, input: ConnectionInput, existing?: Connection): Promise<Connection> {
  const type = existing?.type ?? String(input.type ?? "");
  const entry = CATALOG.find((c) => c.type === type);
  if (!entry || !SOURCES[type]) throw new InvalidInput("Unknown source.");
  const config = readConfig(type, { ...existing?.config, ...(input.config as object | undefined) });
  let secret = typeof input.secret === "string" ? input.secret.trim() : "";
  if (!secret && existing) {
    // Without this, editing only the address would send the stored token to
    // whatever server the new address points at.
    if (existing.config.url !== config.url && existing.secret) throw new InvalidInput("Enter the token or key again when you change the address.");
    secret = existing.secret;
  }
  const secretField = entry.fields.find((f) => f.key === "secret");
  if (!secret && secretField && !secretField.optional) throw new InvalidInput(`${secretField.label} is required.`);

  let owner = existing?.user_id ?? actor.id;
  if (!existing && typeof input.user_id === "string" && input.user_id !== actor.id) {
    if (!actor.is_admin) throw new InvalidInput("Only an admin can add a connection for somebody else.");
    if (!(await one("SELECT 1 FROM users WHERE id::text = $1", [input.user_id]))) throw new InvalidInput("That user does not exist.");
    owner = input.user_id;
  }
  return {
    id: existing?.id ?? "new",
    user_id: owner,
    type,
    name: (typeof input.name === "string" && input.name.trim().slice(0, 80)) || existing?.name || entry.label,
    config,
    secret,
    state: existing?.state ?? {},
    // Follows whoever is saving, so a member cannot repoint a connection an
    // admin made at another private address. Everything else about it is theirs to change.
    allow_private: actor.is_admin || Boolean(existing?.allow_private && existing.config.url === config.url),
  };
}

export async function loadConnection(actor: Actor, id: string): Promise<Connection> {
  const row = await one<Row>("SELECT * FROM connections WHERE id::text = $1 AND (user_id = $2 OR created_by = $2)", [id, actor.id]);
  if (!row) throw new InvalidInput("That connection does not exist.");
  return openAnyway(row);
}

const accountOf = (c: Pick<Connection, "config">) => str(c.config, "account");
const addressOf = (c: Pick<Connection, "config">) => { const url = str(c.config, "url"); return URL.canParse(url) ? new URL(url).href.replace(/\/+$/, "") : url; };

/** The person's other connections to the same media server, at this address or at another one. */
async function onSameServer(connection: Connection): Promise<Connection[]> {
  const { server } = SOURCES[connection.type]!;
  if (!server) return [];
  const others = (await query<Row>("SELECT * FROM connections WHERE user_id = $1 AND type = $2 AND id::text <> $3 ORDER BY created_at", [connection.user_id, connection.type, connection.id])).map(openAnyway);
  if (!others.length) return [];
  // One that does not answer is told apart by its address alone.
  const [name, ...names] = await Promise.all([connection, ...others].map((c) => server(c).catch(() => undefined)));
  return others.filter((other, i) => addressOf(other) === addressOf(connection) || (name && names[i] === name));
}

/** Two for the same person would log everything twice. One without a person logs what everybody plays. */
async function refuseTwice(connection: Connection): Promise<void> {
  const account = accountOf(connection);
  const twin = (await onSameServer(connection)).find((other) => !account || !accountOf(other) || accountOf(other) === account);
  if (twin) throw new InvalidInput(`This server is already connected${account && accountOf(twin) ? ` for ${account}` : ""}.`);
}

export async function testConnection(actor: Actor, input: ConnectionInput & { id?: unknown }): Promise<Discovery> {
  const existing = typeof input.id === "string" ? await loadConnection(actor, input.id) : undefined;
  const connection = await draft(actor, input, existing);
  let found: Discovery;
  try {
    found = await SOURCES[connection.type]!.test(connection);
  } catch (err) {
    throw new InvalidInput(explainError(err));
  }
  if (!found.accounts) return found;
  const taken = (await onSameServer(connection)).map(accountOf);
  return { ...found, accounts: found.accounts.map((a) => (taken.includes(a.id) ? { ...a, taken: true } : a)) };
}

async function saveLibraryRules(connection: Connection, libraries: unknown) {
  if (!libraries || typeof libraries !== "object") return;
  await transaction(async (db) => {
    await db.query("DELETE FROM language_rules WHERE connection_id = $1 AND scope = 'library'", [connection.id]);
    for (const [name, choice] of Object.entries(libraries).slice(0, 200)) {
      if (choice === "tag") continue;
      const language = choice === "skip" ? null : normalizeLanguage(String(choice));
      if (choice !== "skip" && !language) continue;
      await db.query(
        "INSERT INTO language_rules (user_id, connection_id, scope, value, action, language) VALUES ($1, $2, 'library', $3, $4, $5) ON CONFLICT DO NOTHING",
        [connection.user_id, connection.id, name.slice(0, 200), choice === "skip" ? "skip" : "assume", language],
      );
    }
  });
}

export async function createConnection(actor: Actor, input: ConnectionInput): Promise<string> {
  const connection = await draft(actor, input);
  const source = SOURCES[connection.type]!;
  try {
    if (source.prepare) Object.assign(connection, await source.prepare(connection));
    else await source.test(connection);
  } catch (err) {
    throw new InvalidInput(explainError(err));
  }
  await refuseTwice(connection);
  return store(actor, connection, input.libraries);
}

async function store(actor: Actor, connection: Connection, libraries: unknown): Promise<string> {
  // Switched on only once its rules are in place, or the worker could judge the
  // first page of history without them.
  const row = await one<{ id: string }>(
    `INSERT INTO connections (user_id, created_by, type, name, config, secret, allow_private, enabled)
     VALUES ($1, $2, $3, $4, $5, $6, $7, false) RETURNING id`,
    [
      connection.user_id, actor.id, connection.type, connection.name, JSON.stringify(connection.config),
      connection.secret ? encrypt(connection.secret) : null, connection.allow_private,
    ],
  );
  await saveLibraryRules({ ...connection, id: row!.id }, libraries);
  await query("UPDATE connections SET enabled = true WHERE id = $1", [row!.id]);
  return row!.id;
}

type SignIn = { user: string; until: number; redirect: string; connection: Connection; existing: boolean };

/**
 * Signing in on another site leaves this one and comes back, so what was typed
 * travels along, encrypted. That also proves the answer belongs to a sign in
 * this person started, and not to one somebody sent them a link to.
 */
export async function beginSignIn(actor: Actor, input: ConnectionInput & { id?: unknown }, origin: string): Promise<{ url: string }> {
  const existing = typeof input.id === "string" ? await loadConnection(actor, input.id) : undefined;
  // Anything else keeps its key as it is, and one that cannot be read would end up in the log.
  if (existing && existing.type !== "spotify") throw new InvalidInput("This source does not need a sign in.");
  let secret = input.secret;
  if (existing?.secret && !secret) secret = (JSON.parse(existing.secret) as { clientSecret: string }).clientSecret;
  const connection = await draft(actor, { ...input, secret }, existing);
  if (connection.type !== "spotify") throw new InvalidInput("This source does not need a sign in.");
  const redirect = `${origin}/api/spotify/callback`;
  const state = encrypt(JSON.stringify({ user: actor.id, until: Date.now() + 15 * 60_000, redirect, connection, existing: Boolean(existing) } satisfies SignIn));
  return { url: spotifyAuthorizeUrl(String(connection.config.clientId ?? ""), redirect, state) };
}

export async function finishSignIn(actor: Actor, state: string, code: string): Promise<void> {
  let saved: SignIn;
  try {
    saved = JSON.parse(decrypt(state)) as SignIn;
  } catch {
    throw new InvalidInput("That sign in could not be read. Start again from Sources.");
  }
  if (saved.user !== actor.id || saved.until < Date.now()) throw new InvalidInput("That sign in took too long. Start again from Sources.");
  const { connection } = saved;
  const { secret, account } = await finishSpotify(String(connection.config.clientId), connection.secret, code, saved.redirect);
  const next = { ...connection, secret, config: { ...connection.config, account } };
  if (!saved.existing) return void (await store(actor, next, null));
  await loadConnection(actor, connection.id);
  await query("UPDATE connections SET config = $2, secret = $3, last_polled_at = NULL, last_error = NULL WHERE id = $1", [connection.id, JSON.stringify(next.config), encrypt(secret)]);
}

export async function updateConnection(actor: Actor, id: string, input: ConnectionInput & { enabled?: unknown }): Promise<void> {
  const existing = await loadConnection(actor, id);
  if (typeof input.enabled === "boolean") {
    // What was watched during a pause is not looked up afterwards, unlike what was watched while Zuke was off.
    await query("UPDATE connections SET enabled = $2, last_error = NULL, last_ok_at = CASE WHEN $2 AND NOT enabled THEN NULL ELSE last_ok_at END WHERE id = $1", [id, input.enabled]);
  }
  if (CATALOG.find((e) => e.type === existing.type)?.signIn && input.secret) throw new InvalidInput("Sign in again to change that.");
  if (input.config || input.secret || input.name) {
    const next = await draft(actor, input, existing);
    // Two that were connected before this was refused can still be changed in every other way.
    if (accountOf(next) !== accountOf(existing) || next.config.url !== existing.config.url) await refuseTwice(next);
    await query(
      `UPDATE connections SET name = $2, config = $3, secret = $4, allow_private = $5, last_polled_at = NULL, last_error = NULL,
         state = CASE WHEN COALESCE(config->>'account', '') IS DISTINCT FROM COALESCE($3::jsonb->>'account', '') THEN state - 'history' - 'missed'
                      WHEN COALESCE(config->>'history', '') IS DISTINCT FROM COALESCE($3::jsonb->>'history', '') THEN state - 'history' ELSE state END,
         last_ok_at = CASE WHEN COALESCE(config->>'account', '') IS DISTINCT FROM COALESCE($3::jsonb->>'account', '') THEN NULL ELSE last_ok_at END WHERE id = $1`,
      [id, next.name, JSON.stringify(next.config), next.secret ? encrypt(next.secret) : null, next.allow_private],
    );
    // Another person watched other videos.
    if (accountOf(next) !== accountOf(existing)) for (const table of ["watched_marks", "told_watched"]) await query(`DELETE FROM ${table} WHERE connection_id = $1`, [id]);
    // What the app refused was put down to these settings, such as a note type without a field for the word.
    await query("DELETE FROM word_deliveries WHERE connection_id = $1 AND error IS NOT NULL", [id]);
    // A deck first set to the wrong language takes its past along to the right one.
    const before = BY_DECK.includes(existing.type) ? deckMap(existing.config) : {};
    for (const [deck, language] of Object.entries(deckMap(next.config))) {
      if (before[deck] && before[deck] !== language) await query("UPDATE entries SET language = $4 WHERE connection_id = $1 AND language = $3 AND starts_with(external_id, $2) AND substr(external_id, length($2) + 1) ~ '^\\d{4}-\\d{2}-\\d{2}$'", [id, `${existing.type}:${id}:${deck}:`, before[deck], language]);
    }
  }
  await saveLibraryRules(existing, input.libraries);
}

/** For somebody who opens a page with what was logged. A playlist that has been left alone for a while is looked at within seconds then. */
export const lookAtPlaylists = (userId: string) => query(
  "UPDATE connections SET state = jsonb_set(state, '{wait}', to_jsonb($2::int)) WHERE user_id = $1 AND enabled AND type = 'youtube-playlist' AND (state->>'wait')::int > $3", [userId, soon(), SOON],
);

export async function deleteConnection(actor: Actor, id: string): Promise<void> {
  await loadConnection(actor, id);
  await query("DELETE FROM connections WHERE id = $1", [id]);
  await forgetTranscripts();
}

/** Subtitles read from a media server go with it. They are kept beside YouTube's, which belong to nobody, so nothing in the database ties them to their connection. */
export const forgetTranscripts = () =>
  query("DELETE FROM transcripts WHERE starts_with(media_key, 'media:') AND NOT EXISTS (SELECT 1 FROM connections WHERE id::text = split_part(media_key, ':', 2))");

export async function pollContext(userId: string, connectionId: string | null) {
  const [context, user] = await Promise.all([
    languageContext(userId, connectionId),
    one<{ timezone: string; day_start_hour: number }>("SELECT timezone, day_start_hour FROM users WHERE id = $1", [userId]),
  ]);
  return { ...context, timezone: user?.timezone ?? "UTC", dayStartHour: user?.day_start_hour ?? 0 };
}
