import { constants, createHash, createPublicKey, randomBytes, timingSafeEqual, verify, type JsonWebKey, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { passwordLogin, startVerifiedSession } from "./auth";
import { decrypt, encrypt } from "./crypto";
import { one, query, transaction } from "./db";
import { InvalidInput } from "./entries";
import { request, requestJson } from "./net";

/**
 * Signing in through an identity provider with OpenID Connect. Standard discovery
 * only, so any provider works: Authelia, Pocket ID, Authentik, Keycloak, Google,
 * and the like. Knows nothing about cookies or pages: see lib/session.ts and the API route.
 *
 * Written with node:crypto rather than a library, so every request to the
 * provider goes through lib/net.ts, which reaches a private address only for the
 * provider configured here.
 */

export type SsoConfig = {
  /** Without the slash that some providers end theirs in, so that it is the same however it was typed. */
  issuer: string;
  clientId: string;
  clientSecret: string | null;
  /** On the sign-in button. */
  name: string;
  redirectUri: string;
  /** Makes an account for an identity nobody has linked yet, instead of refusing it. */
  autoCreate: boolean;
};

/** `profile` and `email` give a name to show and to make a username from. The sign-in itself needs only `openid`. */
export const SCOPES = "openid profile email";
const FLOW_MINUTES = 10;
/** How far the provider's clock may be from this one. */
const SKEW_SECONDS = 60;
const CACHE_MS = 3600_000;

let warned = false;
const secretFiles = new Map<string, string>();

const flag = (name: string, unset: boolean): boolean => {
  const value = process.env[name]?.trim().toLowerCase();
  if (!value) return unset;
  if (value !== "true" && value !== "false") throw new Error(`${name} must be true or false.`);
  return value === "true";
};

/**
 * The OIDC_ settings, or null when OIDC_ISSUER is unset and Zuke signs in with
 * passwords only, as it always has. Throws for settings that cannot work, which
 * stops Zuke as it starts: see instrumentation.ts.
 */
export function readSsoSettings(): SsoConfig | null {
  const issuer = process.env.OIDC_ISSUER?.trim().replace(/\/+$/, "");
  const passwords = flag("OIDC_PASSWORD_LOGIN", true);
  const autoCreate = flag("OIDC_AUTO_CREATE", false);
  if (!issuer) {
    if (!passwords) throw new Error("OIDC_PASSWORD_LOGIN=false needs OIDC_ISSUER as well. Without either, nobody could sign in.");
    return null;
  }
  if (!URL.canParse(issuer) || !/^https?:$/.test(new URL(issuer).protocol)) throw new Error("OIDC_ISSUER must be the provider's http or https address.");
  const clientId = process.env.OIDC_CLIENT_ID?.trim();
  if (!clientId) throw new Error("OIDC_ISSUER is set, so OIDC_CLIENT_ID must be too.");
  const app = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (!app || !URL.canParse(app) || !/^https?:$/.test(new URL(app).protocol)) {
    throw new Error("OIDC_ISSUER is set, so APP_URL must be too. The provider sends people back to APP_URL/api/sso/callback.");
  }
  return { issuer, clientId, clientSecret: clientSecret(), name: process.env.OIDC_PROVIDER_NAME?.trim() || new URL(issuer).host, redirectUri: `${app}/api/sso/callback`, autoCreate };
}

/** The same, for requests. A setting that broke after startup turns single sign-on off, and says why once. */
export function ssoConfig(): SsoConfig | null {
  try {
    return readSsoSettings();
  } catch (err) {
    if (!warned) console.error("sso:", (err as Error).message);
    warned = true;
    return null;
  }
}

function clientSecret(): string | null {
  const value = process.env.OIDC_CLIENT_SECRET?.trim();
  if (value) return value;
  const file = process.env.OIDC_CLIENT_SECRET_FILE?.trim();
  if (!file) return null;
  if (!secretFiles.has(file)) {
    try {
      secretFiles.set(file, readFileSync(file, "utf8").trim());
    } catch (err) {
      throw new Error(`OIDC_CLIENT_SECRET_FILE could not be read: ${(err as Error).message}`);
    }
  }
  return secretFiles.get(file) || null;
}

const needConfig = (): SsoConfig => {
  const config = ssoConfig();
  if (!config) throw new SsoFailed("failed", "Single sign-on is not set up.");
  return config;
};

/** `reason` is all a page shows. The message is for the server's log. */
export class SsoFailed extends Error {
  constructor(readonly reason: "failed" | "cancelled" | "expired", message: string) {
    super(message);
  }
}

const failed = (message: string) => new SsoFailed("failed", message);

// ------------------------------------------------------------------ provider

type Provider = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
  token_endpoint_auth_methods_supported?: string[];
  code_challenge_methods_supported?: string[];
};

/**
 * Providers often sit on a home network or a tailnet, so private addresses are
 * allowed here. Every address asked through this is the configured issuer's
 * discovery document or an endpoint that document names, and nothing a member
 * of this Zuke typed in.
 */
const FROM_PROVIDER = { allowPrivate: true, timeoutMs: 15_000, maxBytes: 1024 * 1024 } as const;

const discovered = new Map<string, { at: number; provider: Provider }>();

async function discover(config: SsoConfig): Promise<Provider> {
  const cached = discovered.get(config.issuer);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.provider;
  const address = `${config.issuer}/.well-known/openid-configuration`;
  const provider = await requestJson<Provider>(address, FROM_PROVIDER);
  // A document that names another issuer would let that issuer's tokens through.
  if (typeof provider.issuer !== "string" || provider.issuer.replace(/\/+$/, "") !== config.issuer) throw failed(`The discovery document names ${String(provider.issuer)} as its issuer.`);
  for (const key of ["authorization_endpoint", "token_endpoint", "jwks_uri"] as const) {
    if (typeof provider[key] !== "string" || !URL.canParse(provider[key])) throw failed(`The discovery document has no ${key}.`);
  }
  if (provider.code_challenge_methods_supported && !provider.code_challenge_methods_supported.includes("S256")) throw failed("The provider does not support PKCE with S256.");
  discovered.set(config.issuer, { at: Date.now(), provider });
  return provider;
}

type Jwk = JsonWebKey & { kid?: string; use?: string; alg?: string };
const keySets = new Map<string, { at: number; keys: Jwk[] }>();

/** Fetched again when a token names a key not seen yet, which is how providers roll keys over. */
async function signingKey(provider: Provider, header: { kid?: unknown; alg: string }, kind: Algorithm): Promise<KeyObject> {
  const pick = (keys: Jwk[]) => {
    const fits = keys.filter((k) => k.kty === kind.kty && (!kind.crv || k.crv === kind.crv) && (!k.use || k.use === "sig") && (!k.alg || k.alg === header.alg) && (header.kid === undefined || k.kid === header.kid));
    // Without a key ID, only a single key that fits is certain to be the right one.
    return fits.length === 1 || (header.kid !== undefined && fits.length > 0) ? fits[0]! : null;
  };
  let set = keySets.get(provider.jwks_uri);
  let key = set && Date.now() - set.at < CACHE_MS ? pick(set.keys) : null;
  if (!key && !(set && Date.now() - set.at < 30_000)) {
    const reply = await requestJson<{ keys?: Jwk[] }>(provider.jwks_uri, FROM_PROVIDER);
    set = { at: Date.now(), keys: Array.isArray(reply.keys) ? reply.keys : [] };
    keySets.set(provider.jwks_uri, set);
    key = pick(set.keys);
  }
  if (!key) throw failed("No key from the provider fits the ID token.");
  return createPublicKey({ key, format: "jwk" });
}

// ---------------------------------------------------------------------- flow

/**
 * What a sign-in is for: to sign in and go on to `next`, or to link the identity
 * to an account already signed in. `timezone` is the browser's, for an account made
 * on the way.
 */
export type Purpose = { kind: "signin"; next: string; timezone?: string } | { kind: "link"; userId: string };
type Flow = Purpose & { state: string; nonce: string; verifier: string; issuer: string; expires: number };

const random = () => randomBytes(32).toString("base64url");
const challenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * The address to send the browser to, and what to keep in its cookie until it
 * comes back. The cookie is encrypted, so another site cannot plant one with a
 * state it knows, or an account it chose.
 */
export async function startSso(purpose: Purpose): Promise<{ url: string; cookie: string }> {
  const config = needConfig();
  const provider = await discover(config);
  const flow: Flow = { ...purpose, state: random(), nonce: random(), verifier: random(), issuer: config.issuer, expires: Date.now() + FLOW_MINUTES * 60_000 };
  const url = new URL(provider.authorization_endpoint);
  for (const [name, value] of Object.entries({
    response_type: "code", client_id: config.clientId, redirect_uri: config.redirectUri, scope: SCOPES,
    state: flow.state, nonce: flow.nonce, code_challenge: challenge(flow.verifier), code_challenge_method: "S256",
  })) url.searchParams.set(name, value);
  return { url: url.href, cookie: encrypt(JSON.stringify(flow)) };
}

/** Null for a missing, changed, or expired cookie. */
export function readFlow(cookie: string | null | undefined): Flow | null {
  if (!cookie) return null;
  try {
    const flow = JSON.parse(decrypt(cookie)) as Flow;
    return flow.expires > Date.now() ? flow : null;
  } catch {
    return null;
  }
}

/** `issuer` is written as in SsoConfig and `subject` is who it is. `label` and `username` are only names for people to read. */
export type Identity = { issuer: string; subject: string; label: string; username: string | null };

/** Checks what the provider sent back and trades the code for an ID token, which says who signed in. */
export async function finishSso(flow: Flow | null, params: URLSearchParams): Promise<{ purpose: Purpose; identity: Identity }> {
  if (!flow) throw new SsoFailed("expired", "No sign-in was in progress, or it took longer than 10 minutes.");
  const config = needConfig();
  if (flow.issuer !== config.issuer) throw failed("The sign-in began with another provider.");
  if (!same(params.get("state") ?? "", flow.state)) throw failed("The state does not match the sign-in that began here.");
  const provider = await discover(config);
  // Sent by providers that follow RFC 9207, so a mixed-up provider cannot answer for this one.
  const iss = params.get("iss");
  if (iss !== null && iss !== provider.issuer) throw failed(`The answer came from ${iss}.`);
  const error = params.get("error");
  if (error) throw error === "access_denied" ? new SsoFailed("cancelled", "Cancelled at the provider.") : failed(`The provider answered ${error.slice(0, 100)}.`);
  const code = params.get("code");
  if (!code) throw failed("The provider sent no code.");

  const tokens = await redeem(config, provider, code, flow.verifier);
  const claims = await checkIdToken(tokens.id_token, config, provider, flow.nonce);
  const { state: _state, nonce: _nonce, verifier: _verifier, issuer: _issuer, expires: _expires, ...purpose } = flow;
  return { purpose, identity: { issuer: config.issuer, subject: claims.sub, ...(await namesFor(claims, tokens.access_token, provider)) } };
}

/** The provider says which way it takes the client's secret. With no secret, Zuke is a public client and PKCE alone proves the request. */
export function authMethod(config: SsoConfig, provider: Pick<Provider, "token_endpoint_auth_methods_supported">): "client_secret_basic" | "client_secret_post" | "none" {
  if (!config.clientSecret) return "none";
  // client_secret_basic is the default when the document does not say.
  const offered = provider.token_endpoint_auth_methods_supported ?? ["client_secret_basic"];
  if (offered.includes("client_secret_basic")) return "client_secret_basic";
  if (offered.includes("client_secret_post")) return "client_secret_post";
  throw failed(`The provider takes the client secret only as ${offered.join(", ")}.`);
}

async function redeem(config: SsoConfig, provider: Provider, code: string, verifier: string): Promise<{ id_token: string; access_token?: string }> {
  const form = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: config.redirectUri, code_verifier: verifier });
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  const method = authMethod(config, provider);
  // RFC 6749 form-encodes both before they are joined, which matters for a secret with a colon in it.
  const encoded = (s: string) => encodeURIComponent(s).replace(/%20/g, "+");
  if (method === "client_secret_basic") headers.Authorization = `Basic ${Buffer.from(`${encoded(config.clientId)}:${encoded(config.clientSecret!)}`).toString("base64")}`;
  else form.set("client_id", config.clientId);
  if (method === "client_secret_post") form.set("client_secret", config.clientSecret!);

  const reply = await request(provider.token_endpoint, { ...FROM_PROVIDER, method: "POST", headers, body: form.toString() });
  let answer: { id_token?: unknown; access_token?: unknown; error?: unknown };
  try {
    answer = JSON.parse(reply.text);
  } catch {
    throw failed(`The token endpoint answered ${reply.status} without JSON.`);
  }
  if (reply.status !== 200) throw failed(`The token endpoint answered ${reply.status}${typeof answer.error === "string" ? `: ${answer.error.slice(0, 100)}` : ""}.`);
  if (typeof answer.id_token !== "string") throw failed("The token endpoint sent no ID token.");
  return { id_token: answer.id_token, access_token: typeof answer.access_token === "string" ? answer.access_token : undefined };
}

// ------------------------------------------------------------------ ID token

type Algorithm = { hash: string | null; kty: string; crv?: string; pss?: true; ec?: true };

/** Asymmetric only. "none" and the HMAC ones never verify here. */
const ALGORITHMS: Record<string, Algorithm> = {
  RS256: { hash: "sha256", kty: "RSA" }, RS384: { hash: "sha384", kty: "RSA" }, RS512: { hash: "sha512", kty: "RSA" },
  PS256: { hash: "sha256", kty: "RSA", pss: true }, PS384: { hash: "sha384", kty: "RSA", pss: true }, PS512: { hash: "sha512", kty: "RSA", pss: true },
  ES256: { hash: "sha256", kty: "EC", crv: "P-256", ec: true }, ES384: { hash: "sha384", kty: "EC", crv: "P-384", ec: true }, ES512: { hash: "sha512", kty: "EC", crv: "P-521", ec: true },
  EdDSA: { hash: null, kty: "OKP" },
};

export type Claims = { iss: string; sub: string; aud: string | string[]; exp: number; iat: number; nonce?: string; azp?: string } & Record<string, unknown>;

const part = (text: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Falls through.
  }
  throw failed("The ID token is not readable.");
};

/** The signature through the provider's published keys, then who issued it, for whom, until when, and for which sign-in. */
export async function checkIdToken(token: string, config: SsoConfig, provider: Provider, nonce: string): Promise<Claims> {
  const pieces = token.split(".");
  if (pieces.length !== 3) throw failed("The ID token is not a signed JWT.");
  const header = part(pieces[0]!);
  const alg = typeof header.alg === "string" && Object.hasOwn(ALGORITHMS, header.alg) ? header.alg : null;
  if (!alg) throw failed(`The ID token is signed with ${String(header.alg)}, which Zuke does not accept.`);
  if (header.crit !== undefined) throw failed("The ID token has critical extensions Zuke does not know.");
  const kind = ALGORITHMS[alg]!;
  const key = await signingKey(provider, { kid: header.kid, alg }, kind);
  const signed = verify(
    kind.hash,
    Buffer.from(`${pieces[0]}.${pieces[1]}`),
    { key, ...(kind.pss ? { padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST } : {}), ...(kind.ec ? { dsaEncoding: "ieee-p1363" as const } : {}) },
    Buffer.from(pieces[2]!, "base64url"),
  );
  if (!signed) throw failed("The ID token's signature does not verify.");

  const claims = part(pieces[1]!);
  const now = Math.floor(Date.now() / 1000);
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== provider.issuer) throw failed(`The ID token was issued by ${String(claims.iss)}.`);
  if (!audience.includes(config.clientId)) throw failed("The ID token is meant for another client.");
  // Shared with other clients, it must say this one asked for it.
  if ((audience.length > 1 || claims.azp !== undefined) && claims.azp !== config.clientId) throw failed("The ID token was asked for by another client.");
  if (typeof claims.exp !== "number" || claims.exp + SKEW_SECONDS <= now) throw new SsoFailed("expired", "The ID token has expired.");
  if (typeof claims.iat !== "number" || claims.iat - SKEW_SECONDS > now) throw failed("The ID token was issued in the future. Check both clocks.");
  if (typeof claims.nonce !== "string" || !same(claims.nonce, nonce)) throw failed("The ID token belongs to another sign-in.");
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255) throw failed("The ID token names nobody.");
  return claims as Claims;
}

/**
 * What Settings calls the identity, and the username for an account made for it.
 * Never used to find an account, since a provider may let people change them.
 */
async function namesFor(claims: Claims, accessToken: string | undefined, provider: Provider): Promise<{ label: string; username: string | null }> {
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
  let from: Record<string, unknown> = claims;
  // Some providers, Authelia among them, keep the ID token short and give names only from userinfo.
  if (!text(claims.preferred_username) && !text(claims.email) && accessToken && provider.userinfo_endpoint && URL.canParse(provider.userinfo_endpoint)) {
    const info = await requestJson<Record<string, unknown>>(provider.userinfo_endpoint, { ...FROM_PROVIDER, headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" } }).catch(() => null);
    if (info?.sub === claims.sub) from = { ...info, ...claims };
  }
  const preferred = text(from.preferred_username);
  const email = text(from.email);
  return { label: (preferred ?? email ?? text(from.name) ?? claims.sub).slice(0, 200), username: preferred ?? email?.split("@")[0] ?? null };
}

// ---------------------------------------------------------------- identities

export async function linkedIdentity(userId: string, issuer: string): Promise<{ label: string } | null> {
  return one<{ label: string }>("SELECT label FROM sso_identities WHERE user_id = $1 AND issuer = $2", [userId, issuer]);
}

/** Replaces an earlier link to the same provider. "taken" when the identity already belongs to someone else. */
export async function linkIdentity(userId: string, identity: Identity): Promise<"linked" | "taken"> {
  return transaction(async (db) => {
    await db.query("DELETE FROM sso_identities WHERE user_id = $1 AND issuer = $2 AND subject <> $3", [userId, identity.issuer, identity.subject]);
    const row = await db.query(
      `INSERT INTO sso_identities (issuer, subject, user_id, label) VALUES ($1, $2, $3, $4)
       ON CONFLICT (issuer, subject) DO UPDATE SET label = EXCLUDED.label WHERE sso_identities.user_id = EXCLUDED.user_id RETURNING user_id`,
      [identity.issuer, identity.subject, userId, identity.label],
    );
    if (row.rowCount) return "linked" as const;
    // Nothing else may change either, so the earlier link deleted above comes back.
    throw new TakenIdentity();
  }).catch((err: unknown) => {
    if (err instanceof TakenIdentity) return "taken" as const;
    throw err;
  });
}

class TakenIdentity extends Error {}

/** Refused when it would leave the account no way to sign in. */
export async function unlinkIdentity(userId: string, issuer: string): Promise<void> {
  const user = await one<{ password: boolean }>("SELECT password_hash IS NOT NULL AS password FROM users WHERE id = $1", [userId]);
  if (!user?.password) throw new InvalidInput("This account has no password, so unlinking would leave no way to sign in. An admin can send a password reset link to add one.");
  if (!passwordLogin()) throw new InvalidInput("Signing in with a password is turned off here, so unlinking would leave no way to sign in.");
  await query("DELETE FROM sso_identities WHERE user_id = $1 AND issuer = $2", [userId, issuer]);
}

/** Under Zuke's username rules, from what the provider calls the person. */
export function usernameFrom(name: string | null): string {
  const base = (name ?? "").normalize("NFC").replace(/[^\p{L}\p{N}_.-]+/gu, "-").replace(/-{2,}/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 40);
  return base.length >= 2 ? base : "user";
}

/**
 * A new account for an identity nobody has linked, when OIDC_AUTO_CREATE allows
 * it. Never an admin and never with a password. Who may get one is the provider's
 * choice, through who it lets use the client. Null before the first account
 * exists: /setup makes that one, the admin, with a password.
 */
async function createAccountFor(identity: Identity, timezone: string): Promise<string | null> {
  return transaction(async (db) => {
    // The same lock as lib/auth.ts takes for new accounts, so usernames and the first account cannot collide.
    await db.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
    if ((await db.query("SELECT 1 FROM users LIMIT 1")).rowCount === 0) return null;
    // A second tab that came back at the same moment already made it.
    const made = await db.query<{ user_id: string }>("SELECT user_id FROM sso_identities WHERE issuer = $1 AND subject = $2", [identity.issuer, identity.subject]);
    if (made.rows[0]) return made.rows[0].user_id;
    const base = usernameFrom(identity.username);
    let username = base;
    for (let n = 2; (await db.query("SELECT 1 FROM users WHERE lower(username) = lower($1)", [username])).rowCount; n++) username = `${base.slice(0, 40 - String(n).length - 1)}-${n}`;
    const [row] = (await db.query<{ id: string }>("INSERT INTO users (username, password_hash, is_admin, timezone) VALUES ($1, NULL, false, $2) RETURNING id", [username, timezone])).rows;
    await db.query("INSERT INTO sso_identities (issuer, subject, user_id, label, last_used_at) VALUES ($1, $2, $3, $4, now())", [identity.issuer, identity.subject, row!.id, identity.label]);
    return row!.id;
  });
}

/**
 * A session for whoever the identity is linked to. An identity nobody has linked
 * gets a new account when `create` is set, and null otherwise. Accounts are never
 * matched by email or username.
 *
 * The session starts verified, without asking for Zuke's own two-factor code:
 * the provider asks for its own second factor, and asking twice would only make
 * signing in slower. Nothing changes for passwords. A password sign-in still asks
 * for the code whenever the account has one, and REQUIRE_MFA still makes every
 * account set one up, so a password alone is not enough while the provider is down.
 */
export async function signInWithIdentity(identity: Identity, userAgent: string, options: { create: boolean; timezone?: string }): Promise<string | null> {
  const row = await one<{ user_id: string }>(
    "UPDATE sso_identities SET last_used_at = now(), label = $3 WHERE issuer = $1 AND subject = $2 RETURNING user_id",
    [identity.issuer, identity.subject, identity.label],
  );
  const userId = row?.user_id ?? (options.create ? await createAccountFor(identity, options.timezone ?? "UTC") : null);
  return userId ? startVerifiedSession(userId, userAgent) : null;
}

/** For tests, which change the configuration between cases. */
export function forgetProviders() {
  discovered.clear();
  keySets.clear();
  secretFiles.clear();
  warned = false;
}
