import { randomInt } from "node:crypto";
import type { ChosenBar } from "./bar";
import type { Range } from "./categories";
import { decrypt, encrypt, hashPassword, hashShortCode, hashToken, newToken, verifyPassword } from "./crypto";
import { keepBefore, keepGoal } from "./dailyGoals";
import { one, query, transaction, type Queryable } from "./db";
import { InvalidInput } from "./entries";
import { normalizeLanguage } from "./languages";
import type { Look } from "./themes";
import { isTimezone, localDay } from "./time";
import { matchTotp, newTotpSecret, otpauthUrl } from "./totp";

/** Accounts, sign in, and two-factor codes. Knows nothing about cookies: see lib/session.ts. */

export type User = {
  id: string;
  username: string;
  is_admin: boolean;
  timezone: string;
  day_start_hour: number;
  /** What Today shows when its address names no range. */
  today_range: Range;
  /** Whether months can be watched as a recap. */
  recaps: boolean;
  mfa: boolean;
  /** False for an account made by single sign-on, which signs in only through its provider. */
  password: boolean;
  vessel: string;
  /** What they chose of what Zuke opens with and the bar of a phone. `barOf` has the rest. */
  bar: ChosenBar | null;
  /** Whether all devices have the same theme. */
  same_theme: boolean;
  onboarded: boolean;
  languages: { language: string; goal_minutes: number }[];
  // The theme of the device that asks, if it has its own.
} & Look;

export class TooManyAttempts extends Error {
  constructor() {
    super("Too many attempts. Wait 15 minutes and try again.");
  }
}

export const mfaRequired = () => process.env.REQUIRE_MFA === "true";

/**
 * REQUIRE_MFA protects passwords. An account without one signs in only through
 * its identity provider, which asks for its own second factor.
 */
export const needsMfaSetup = (user: User) => mfaRequired() && user.password && !user.mfa;

/** Turned off only alongside single sign-on, which lib/sso.ts checks as Zuke starts. */
export const passwordLogin = () => process.env.OIDC_PASSWORD_LOGIN?.trim().toLowerCase() !== "false" || !process.env.OIDC_ISSUER?.trim();

const SESSION_DAYS = 30;
const PENDING_MINUTES = 10;

// ---------------------------------------------------------------- throttling

/**
 * Counts an attempt before it is checked, and gives back what takes it off again
 * once it turns out right. Counting only what already failed would let through
 * any number of guesses that arrive together, before the first of them has failed.
 */
async function countAttempt(subjects: [subject: string, limit: number][]): Promise<() => Promise<unknown>> {
  const counted = await transaction(async (db) => {
    const ids: string[] = [];
    for (const [written, limit] of subjects) {
      // By the database, which also finds the account by its name. JavaScript has another idea of some letters.
      const { subject } = (await db.query<{ subject: string }>("SELECT lower($1::text) AS subject", [written])).rows[0]!;
      // One at a time, so that each sees the ones before it.
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`attempt ${subject}`]);
      const row = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM login_failures WHERE subject = $1 AND failed_at > now() - interval '15 minutes'", [subject]);
      if (row.rows[0]!.n >= limit) throw new TooManyAttempts();
      ids.push((await db.query<{ id: string }>("INSERT INTO login_failures (subject) VALUES ($1) RETURNING id", [subject])).rows[0]!.id);
    }
    return ids;
  });
  return () => query("DELETE FROM login_failures WHERE id = ANY($1::bigint[])", [counted]);
}

/** For a new password. Whoever forgot the old one has usually used up their attempts already. */
const forgetAttempts = (db: Queryable, userId: string) =>
  db.query("DELETE FROM login_failures f USING users u WHERE u.id = $1 AND (f.subject = 'user:' || lower(u.username) OR starts_with(f.subject, 'user:' || lower(u.username) || '@'))", [userId]);

// ------------------------------------------------------------------ accounts

export async function hasUsers(): Promise<boolean> {
  return (await one("SELECT 1 FROM users LIMIT 1")) !== null;
}

export function parseCredentials(input: Record<string, unknown>) {
  const username = typeof input.username === "string" ? input.username.trim() : "";
  if (!/^[\p{L}\p{N}_.-]{2,40}$/u.test(username)) {
    throw new InvalidInput("Usernames are 2 to 40 letters, numbers, dots, dashes, or underscores.");
  }
  return { username, password: parsePassword(input.password) };
}

export function parsePassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 10) throw new InvalidInput("Passwords need at least 10 characters.");
  if (value.length > 200) throw new InvalidInput("Passwords can be at most 200 characters.");
  return value;
}

const MOST_LANGUAGES = 12;
export type LanguageGoal = { language: string; goal_minutes: number };

export function parseLanguages(value: unknown): LanguageGoal[] {
  if (!Array.isArray(value) || value.length === 0) throw new InvalidInput("Choose at least one language.");
  const seen = new Map<string, LanguageGoal>();
  if (value.length > MOST_LANGUAGES) throw new InvalidInput(`The limit is ${MOST_LANGUAGES} languages.`);
  for (const item of value as Record<string, unknown>[]) {
    const language = normalizeLanguage(String(item?.language ?? ""));
    const goal = Number(item?.goal_minutes ?? 60);
    if (!language) throw new InvalidInput("One of those languages is not recognized.");
    if (!Number.isInteger(goal) || goal < 0 || goal > 1440) throw new InvalidInput("Daily goals must be between 0 and 1440 minutes.");
    seen.set(language, { language, goal_minutes: goal });
  }
  return [...seen.values()];
}

/** Changes that arrive together have to take turns, or they would collide or undo each other. */
const lockUser = (db: Queryable, userId: string) => db.query<Pick<User, "timezone" | "day_start_hour">>("SELECT timezone, day_start_hour FROM users WHERE id = $1 FOR UPDATE", [userId]);
/** The same, with what day it is for them. */
async function dayAt(db: Queryable, userId: string): Promise<string> {
  const [user] = (await lockUser(db, userId)).rows;
  return localDay(new Date(), user?.timezone ?? "UTC", user?.day_start_hour ?? 0);
}

/**
 * Applies only what changed: a new goal, a language to add, or null for one to
 * remove. A page that has been open for a while then cannot undo what another did.
 */
export async function changeLanguages(userId: string, changes: unknown) {
  if (!Array.isArray(changes) || changes.length === 0) throw new InvalidInput("Nothing to change.");
  const removed = changes.filter((c) => c?.goal_minutes === null).map((c) => normalizeLanguage(String(c.language))).filter((l) => l !== null);
  const kept = changes.filter((c) => c?.goal_minutes !== null);
  const goals = kept.length ? parseLanguages(kept) : [];
  await transaction(async (db) => {
    const today = await dayAt(db, userId);
    for (const l of goals) {
      await keepBefore(db, userId, l.language, today);
      await keepGoal(db, userId, l.language, today, l.goal_minutes);
      await db.query(
        `INSERT INTO user_languages (user_id, language, goal_minutes, position)
         VALUES ($1, $2, $3, (SELECT COALESCE(max(position), -1) + 1 FROM user_languages WHERE user_id = $1))
         ON CONFLICT (user_id, language) DO UPDATE SET goal_minutes = EXCLUDED.goal_minutes`,
        [userId, l.language, l.goal_minutes],
      );
    }
    for (const language of removed) {
      await keepBefore(db, userId, language, today);
      await keepGoal(db, userId, language, today, 0);
    }
    await db.query("DELETE FROM user_languages WHERE user_id = $1 AND language = ANY($2::text[])", [userId, removed]);
    const left = (await db.query("SELECT 1 FROM user_languages WHERE user_id = $1", [userId])).rowCount ?? 0;
    if (left === 0) throw new InvalidInput("Keep at least one language.");
    if (left > MOST_LANGUAGES) throw new InvalidInput(`The limit is ${MOST_LANGUAGES} languages.`);
  });
}

export async function setLanguages(userId: string, languages: LanguageGoal[]) {
  await transaction(async (db) => {
    await lockUser(db, userId);
    await db.query("DELETE FROM user_languages WHERE user_id = $1", [userId]);
    // Chosen all at once, they are what they have always been.
    await db.query("DELETE FROM daily_goals WHERE user_id = $1", [userId]);
    for (const [position, l] of languages.entries()) {
      await db.query("INSERT INTO user_languages (user_id, language, goal_minutes, position) VALUES ($1, $2, $3, $4)", [userId, l.language, l.goal_minutes, position]);
    }
  });
}

const USED_INVITE = "This invitation has expired or was already used.", USED_LINK = "This link has expired or was already used.";

/**
 * Creates the first account, or one from an invitation.
 *
 * The first account becomes the admin, and only while there are none. The lock
 * is what stops two simultaneous requests both being first.
 */
export async function createAccount(input: Record<string, unknown>): Promise<string> {
  const { username, password } = parseCredentials(input);
  // Usually absent, because the setup questions that follow ask for them.
  const languages = input.languages === undefined ? [] : parseLanguages(input.languages);
  const timezone = isTimezone(input.timezone) ? input.timezone : "UTC";
  const token = typeof input.invite === "string" ? input.invite : "", invite = hashToken(token);
  // Hashing a password is a lot of work, and nobody without an invitation gets it done.
  if ((await hasUsers()) && (await inviteKind(token)) !== "signup") throw new InvalidInput(USED_INVITE);
  const passwordHash = await hashPassword(password);

  const id = await transaction(async (db) => {
    await db.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
    const first = (await db.query("SELECT 1 FROM users LIMIT 1")).rowCount === 0;
    if (!first) {
      const used = await db.query("DELETE FROM invites WHERE token_hash = $1 AND user_id IS NULL AND expires_at > now()", [invite]);
      if (used.rowCount === 0) throw new InvalidInput(USED_INVITE);
    }
    if ((await db.query("SELECT 1 FROM users WHERE lower(username) = lower($1)", [username])).rowCount) {
      throw new InvalidInput("That username is taken.");
    }
    const row = await db.query<{ id: string }>(
      "INSERT INTO users (username, password_hash, is_admin, timezone) VALUES ($1, $2, $3, $4) RETURNING id",
      [username, passwordHash, first, timezone],
    );
    return row.rows[0]!.id;
  });
  await setLanguages(id, languages);
  return id;
}

export async function createInvite(adminId: string, resetUserId: string | null): Promise<string> {
  const token = newToken();
  await query("INSERT INTO invites (token_hash, user_id, created_by, expires_at) VALUES ($1, $2, $3, now() + interval '3 days')", [hashToken(token), resetUserId, adminId]);
  return token;
}

export async function inviteKind(token: string): Promise<"signup" | "reset" | null> {
  const row = await one<{ user_id: string | null }>("SELECT user_id FROM invites WHERE token_hash = $1 AND expires_at > now()", [hashToken(token)]);
  return row ? (row.user_id ? "reset" : "signup") : null;
}

/** Two-factor codes stay on after a reset. The admin who made the link must not be able to use it to get past them. */
export async function resetPassword(token: string, password: string): Promise<void> {
  const chosen = parsePassword(password);
  if ((await inviteKind(token)) !== "reset") throw new InvalidInput(USED_LINK);
  const hash = await hashPassword(chosen);
  await transaction(async (db) => {
    const row = await db.query<{ user_id: string }>(
      "DELETE FROM invites WHERE token_hash = $1 AND user_id IS NOT NULL AND expires_at > now() RETURNING user_id",
      [hashToken(token)],
    );
    const userId = row.rows[0]?.user_id;
    if (!userId) throw new InvalidInput(USED_LINK);
    await setPassword(db, userId, hash);
  });
}

/** Ends every session but the one to keep. Needs a transaction, so that nobody signs in with the old password in between. */
export async function setPassword(db: Queryable, userId: string, hash: string, keepToken = ""): Promise<void> {
  await db.query("UPDATE users SET password_hash = $2 WHERE id = $1", [userId, hash]);
  // A link that went astray before must not undo this.
  await db.query("DELETE FROM invites WHERE user_id = $1", [userId]);
  await endOtherSessions(db, userId, keepToken);
  await forgetAttempts(db, userId);
}

// ------------------------------------------------------------------- sign in

const TOO_LATE = "That took too long. Sign in again.";
type Credentials = { password_hash: string | null; mfa: boolean };

/**
 * `holds` says whether what let somebody in is still so. Checking a password
 * takes a moment, and one that changes meanwhile ends only the sessions there
 * already are. The account stays locked until the new one is there too.
 */
async function startSession(userId: string, verified: boolean, userAgent: string, holds: (now: Credentials, db: Queryable) => unknown = () => true): Promise<string> {
  const token = newToken();
  await transaction(async (db) => {
    const { rows } = await db.query<Credentials>("SELECT password_hash, totp_enabled_at IS NOT NULL AS mfa FROM users WHERE id = $1 FOR SHARE", [userId]);
    if (!rows[0] || !(await holds(rows[0], db))) throw new InvalidInput(TOO_LATE);
    await db.query(
      `INSERT INTO sessions (token_hash, user_id, verified, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, now() + $5::interval)`,
      [hashToken(token), userId, verified, userAgent.slice(0, 300), verified ? `${SESSION_DAYS} days` : `${PENDING_MINUTES} minutes`],
    );
  });
  return token;
}

// Compared against when there is no such username, or no password for it, so the
// answer takes just as long and does not reveal which usernames are real.
let decoy: Promise<string> | undefined;

export async function signIn(username: string, password: string, client: { ip: string | null; userAgent: string }) {
  if (!passwordLogin()) throw new InvalidInput("Signing in with a password is turned off here.");
  // No username has an @. Typed with one, it would count against somebody at another address.
  const name = username.trim().slice(0, 40).replaceAll("@", " ");
  // Behind a proxy the limit is per address, so a stranger guessing passwords
  // does not lock the real owner out. A looser limit still covers the account.
  const subjects: [string, number][] = client.ip ? [[`user:${name}@${client.ip}`, 8], [`user:${name}`, 100], [`ip:${client.ip}`, 40]] : [[`user:${name}`, 8]];
  const takeBack = await countAttempt(subjects);

  const user = await one<{ id: string } & Credentials>(
    "SELECT id, password_hash, totp_enabled_at IS NOT NULL AS mfa FROM users WHERE lower(username) = lower($1)",
    [username.trim()],
  );
  // Nobody knows this one, so nothing typed can match it.
  decoy ??= hashPassword(newToken());
  const ok = await verifyPassword(password.slice(0, 200), user?.password_hash ?? (await decoy));
  // An account without a password is never let in here, whatever the decoy says.
  if (!user?.password_hash || !ok) throw new InvalidInput("Wrong username or password.");
  await takeBack();
  const token = await startSession(user.id, !user.mfa, client.userAgent, (now) => now.password_hash === user.password_hash && now.mfa === user.mfa);
  return { token, needsCode: user.mfa };
}

export const startVerifiedSession = (userId: string, userAgent: string) => startSession(userId, true, userAgent);

/** Accepts a current authenticator code or an unused recovery code, each only once. */
async function checkSecondFactor(userId: string, code: string): Promise<boolean> {
  const takeBack = await countAttempt([[`code:${userId}`, 6]]);
  const user = await one<{ totp_secret: string | null; totp_last_step: string }>("SELECT totp_secret, totp_last_step FROM users WHERE id = $1", [userId]);
  const step = user?.totp_secret ? matchTotp(decrypt(user.totp_secret), code, Number(user.totp_last_step)) : null;
  if (step !== null) {
    // Conditional, so two requests carrying the same code cannot both pass.
    const used = await query("UPDATE users SET totp_last_step = $2 WHERE id = $1 AND totp_last_step < $2 RETURNING id", [userId, step]);
    if (!used.length) return false;
  } else {
    // Codes from before version 1.3.1 are kept under a plain hash.
    const normalized = code.toLowerCase().replace(/[^a-z0-9]/g, "");
    const used = await query("DELETE FROM recovery_codes WHERE user_id = $1 AND code_hash = ANY($2) RETURNING user_id", [userId, [hashShortCode(normalized), hashToken(normalized)]]);
    if (!used.length) return false;
  }
  await takeBack();
  return true;
}

export async function submitCode(pendingToken: string, code: string, userAgent: string): Promise<string> {
  if (!passwordLogin()) throw new InvalidInput("Signing in with a password is turned off here.");
  const session = await one<{ user_id: string }>("SELECT user_id FROM sessions WHERE token_hash = $1 AND NOT verified AND expires_at > now()", [hashToken(pendingToken)]);
  if (!session) throw new InvalidInput(TOO_LATE);
  if (!(await checkSecondFactor(session.user_id, code))) throw new InvalidInput("That code did not work.");
  return startSession(session.user_id, true, userAgent, async (_, db) => (await db.query("DELETE FROM sessions WHERE token_hash = $1 AND NOT verified", [hashToken(pendingToken)])).rowCount);
}

export const signOut = (token: string) => query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);

const USER_COLUMNS = `u.id, u.username, u.is_admin, u.timezone, u.day_start_hour, u.today_range, u.recaps, u.totp_enabled_at IS NOT NULL AS mfa, u.password_hash IS NOT NULL AS password, u.vessel, u.bar, u.same_theme, u.onboarded_at IS NOT NULL AS onboarded,
  COALESCE((SELECT json_agg(json_build_object('language', l.language, 'goal_minutes', l.goal_minutes) ORDER BY l.position)
            FROM user_languages l WHERE l.user_id = u.id), '[]') AS languages`;

export async function userForSession(token: string): Promise<User | null> {
  const hash = hashToken(token);
  const user = await one<User & { last_seen_at: Date }>(
    `SELECT ${USER_COLUMNS}, COALESCE(s.theme, u.theme) AS theme, COALESCE(s.appearance, u.appearance) AS appearance, COALESCE(s.graph_colors, u.graph_colors) AS graph_colors, s.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.verified AND s.expires_at > now()`,
    [hash],
  );
  if (!user) return null;
  const { last_seen_at, ...rest } = user;
  // Renewed at most hourly, so reading a page does not always mean a write.
  if (Date.now() - last_seen_at.getTime() > 3600_000) {
    await query(`UPDATE sessions SET last_seen_at = now(), expires_at = now() + interval '${SESSION_DAYS} days' WHERE token_hash = $1`, [hash]);
  }
  return rest;
}

/** For scripts, phone shortcuts, and the browser extension. Only a hash is kept, so the token is shown once. */
export async function addApiToken(userId: string, name: string): Promise<{ id: string; token: string }> {
  const token = newToken("zuke_");
  const row = await one<{ id: string }>("INSERT INTO api_tokens (user_id, name, token_hash) VALUES ($1, $2, $3) RETURNING id", [userId, name, hashToken(token)]);
  return { id: row!.id, token };
}
export const createApiToken = async (userId: string, name: string): Promise<string> => (await addApiToken(userId, name)).token;
export async function removeApiToken(userId: string, id: string): Promise<boolean> {
  return (await query("DELETE FROM api_tokens WHERE id::text = $1 AND user_id = $2 RETURNING id", [id, userId])).length > 0;
}

/** API tokens reach only the logging endpoints, never account settings. With `name`, only a token of that name will do. */
export async function userForApiToken(token: string, name: string | null = null): Promise<User | null> {
  const row = await one<{ user_id: string }>("UPDATE api_tokens SET last_used_at = now() WHERE token_hash = $1 AND ($2::text IS NULL OR name = $2) RETURNING user_id", [hashToken(token), name]);
  return row ? one<User>(`SELECT ${USER_COLUMNS}, u.theme, u.appearance, u.graph_colors FROM users u WHERE u.id = $1`, [row.user_id]) : null;
}

// ------------------------------------------------------------ account changes

/** For all devices or, unless they are to have the same, only for the one of this session. */
export async function setLook(userId: string, sessionToken: string, look: Look, same: boolean): Promise<void> {
  const colors = [look.theme, look.appearance, look.graph_colors];
  await transaction(async (db) => {
    if (!same) {
      await db.query("UPDATE users SET same_theme = false WHERE id = $1", [userId]);
      await db.query("UPDATE sessions SET theme = $3, appearance = $4, graph_colors = $5 WHERE user_id = $1 AND token_hash = $2", [userId, hashToken(sessionToken), ...colors]);
      return;
    }
    await db.query("UPDATE users SET same_theme = true, theme = $2, appearance = $3, graph_colors = $4 WHERE id = $1", [userId, ...colors]);
    await db.query("UPDATE sessions SET theme = NULL, appearance = NULL, graph_colors = NULL WHERE user_id = $1 AND theme IS NOT NULL", [userId]);
  });
}

export async function confirmPassword(userId: string, password: unknown): Promise<void> {
  const takeBack = await countAttempt([[`confirm:${userId}`, 8]]);
  const row = await one<{ password_hash: string | null }>("SELECT password_hash FROM users WHERE id = $1", [userId]);
  if (!row?.password_hash) throw new InvalidInput("This account has no password.");
  if (typeof password !== "string" || !(await verifyPassword(password.slice(0, 200), row.password_hash))) throw new InvalidInput("That is not your current password.");
  await takeBack();
}

const endOtherSessions = (db: Queryable, userId: string, keepToken: string) => db.query("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", [userId, hashToken(keepToken)]);

export async function changePassword(userId: string, current: unknown, next: unknown, sessionToken: string): Promise<void> {
  await confirmPassword(userId, current);
  const hash = await hashPassword(parsePassword(next));
  await transaction((db) => setPassword(db, userId, hash, sessionToken));
}

export async function beginMfa(user: User): Promise<{ secret: string; url: string }> {
  if (user.mfa) throw new InvalidInput("Two-factor codes are already on.");
  const secret = newTotpSecret();
  await query("UPDATE users SET totp_secret = $2, totp_last_step = 0 WHERE id = $1 AND totp_enabled_at IS NULL", [user.id, encrypt(secret)]);
  return { secret, url: otpauthUrl(secret, user.username) };
}

const newRecoveryCode = () => {
  // No 0, 1, i, l, or o, since these get copied by hand.
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join("");
};

export async function finishMfa(user: User, code: string, sessionToken: string): Promise<string[]> {
  if (user.mfa) throw new InvalidInput("Two-factor codes are already on.");
  if (!(await checkSecondFactor(user.id, code))) throw new InvalidInput("That code did not match. Check that your phone's clock is set automatically.");
  const codes = Array.from({ length: 10 }, newRecoveryCode);
  await transaction(async (db) => {
    await db.query("UPDATE users SET totp_enabled_at = now() WHERE id = $1", [user.id]);
    await db.query("DELETE FROM recovery_codes WHERE user_id = $1", [user.id]);
    for (const c of codes) await db.query("INSERT INTO recovery_codes (user_id, code_hash) VALUES ($1, $2)", [user.id, hashShortCode(c)]);
    await endOtherSessions(db, user.id, sessionToken);
  });
  return codes.map((c) => c.replace(/(.{4})(?=.)/g, "$1-"));
}

export async function disableMfa(userId: string): Promise<void> {
  await transaction(async (db) => {
    await db.query("UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = 0 WHERE id = $1", [userId]);
    await db.query("DELETE FROM recovery_codes WHERE user_id = $1", [userId]);
  });
}
