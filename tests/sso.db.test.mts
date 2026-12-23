import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { available, body, finish, serve } from "./helpers.mts";

const { pool, query } = await import("../lib/db");
const auth = await import("../lib/auth");
const sso = await import("../lib/sso");
const { EXTENSION_TOKEN } = await import("../lib/extension");
type Purpose = import("../lib/sso").Purpose;

/**
 * A stand-in identity provider that does what a real one does with the requests
 * Zuke makes: discovery, the authorization redirect, the token endpoint with PKCE
 * and client authentication, its keys, and userinfo. Each test can make it sign
 * or say something wrong.
 */
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });

type Mock = {
  /** How the token endpoint expects the client to prove itself. */
  auth: "client_secret_basic" | "client_secret_post" | "none";
  methods: string[];
  sub: string;
  /** Added to the ID token's claims, over the right ones. */
  claims: Record<string, unknown>;
  signer: "rsa" | "ec" | "stranger" | "none";
  userinfo: Record<string, unknown>;
  /** "/" for a provider whose name for itself ends in one, as Authentik's does. */
  slash: "" | "/";
};
const fresh = (): Mock => ({ auth: "client_secret_basic", methods: ["client_secret_basic", "client_secret_post"], sub: "person-1", claims: { preferred_username: "aki" }, signer: "rsa", userinfo: {}, slash: "" });
let mock = fresh();
const grants = new Map<string, { challenge: string; nonce: string; redirect: string; sub: string }>();
const SECRET = "top:secret value";

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function jwt(claims: Record<string, unknown>): string {
  const header = { rsa: { alg: "RS256", kid: "rsa-1" }, stranger: { alg: "RS256", kid: "rsa-1" }, ec: { alg: "ES256", kid: "ec-1" }, none: { alg: "none" } }[mock.signer];
  const data = `${b64({ ...header, typ: "JWT" })}.${b64(claims)}`;
  const key: Record<Mock["signer"], KeyObject | null> = { rsa: rsa.privateKey, stranger: stranger.privateKey, ec: ec.privateKey, none: null };
  if (!key[mock.signer]) return `${data}.`;
  return `${data}.${sign("sha256", Buffer.from(data), { key: key[mock.signer]!, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

function clientProvedItself(req: { headers: Record<string, string | string[] | undefined> }, form: URLSearchParams): boolean {
  const basic = /^Basic (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1];
  const decode = (s: string) => decodeURIComponent(s.replace(/\+/g, " "));
  if (mock.auth === "client_secret_basic") {
    const [id, ...rest] = Buffer.from(basic ?? "", "base64").toString().split(":");
    return decode(id ?? "") === "zuke" && decode(rest.join(":")) === SECRET && !form.has("client_secret");
  }
  if (mock.auth === "client_secret_post") return !basic && form.get("client_id") === "zuke" && form.get("client_secret") === SECRET;
  return !basic && form.get("client_id") === "zuke" && !form.has("client_secret");
}

const issuer = await serve(async (req, res) => {
  const url = new URL(req.url!, "http://provider");
  const send = (status: number, value: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(value));
  };
  switch (url.pathname) {
    case "/.well-known/openid-configuration":
      return send(200, {
        issuer: issuer + mock.slash, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`, userinfo_endpoint: `${issuer}/userinfo`,
        token_endpoint_auth_methods_supported: mock.methods, code_challenge_methods_supported: ["S256"], response_types_supported: ["code"],
      });
    case "/authorize": {
      const q = url.searchParams;
      assert.equal(q.get("response_type"), "code");
      assert.equal(q.get("code_challenge_method"), "S256");
      const code = randomUUID();
      grants.set(code, { challenge: q.get("code_challenge")!, nonce: q.get("nonce")!, redirect: q.get("redirect_uri")!, sub: mock.sub });
      res.writeHead(302, { Location: `${q.get("redirect_uri")}?${new URLSearchParams({ code, state: q.get("state")!, iss: issuer + mock.slash })}` });
      return res.end();
    }
    case "/token": {
      const form = new URLSearchParams(await body(req));
      if (!clientProvedItself(req, form)) return send(401, { error: "invalid_client" });
      const grant = grants.get(form.get("code") ?? "");
      // A code works once.
      grants.delete(form.get("code") ?? "");
      const verifier = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!grant || grant.challenge !== verifier || grant.redirect !== form.get("redirect_uri")) return send(400, { error: "invalid_grant" });
      const now = Math.floor(Date.now() / 1000);
      return send(200, { access_token: `at-${grant.sub}`, token_type: "Bearer", id_token: jwt({ iss: issuer + mock.slash, sub: grant.sub, aud: "zuke", exp: now + 300, iat: now, nonce: grant.nonce, ...mock.claims }) });
    }
    case "/jwks":
      return send(200, { keys: [{ ...rsa.publicKey.export({ format: "jwk" }), kid: "rsa-1", use: "sig", alg: "RS256" }, { ...ec.publicKey.export({ format: "jwk" }), kid: "ec-1", use: "sig", alg: "ES256" }] });
    case "/userinfo":
      return req.headers.authorization === `Bearer at-${mock.sub}` ? send(200, { sub: mock.sub, ...mock.userinfo }) : send(401, { error: "invalid_token" });
    default:
      return send(404, {});
  }
});

const configure = (env: Record<string, string | undefined> = {}) => {
  const all = { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: "zuke", OIDC_CLIENT_SECRET: SECRET, OIDC_CLIENT_SECRET_FILE: undefined, OIDC_PROVIDER_NAME: "Test ID", OIDC_AUTO_CREATE: undefined, OIDC_PASSWORD_LOGIN: undefined, APP_URL: "https://zuke.example", REQUIRE_MFA: undefined, ...env };
  for (const [key, value] of Object.entries(all)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  sso.forgetProviders();
};

/** Goes through the provider as a browser would, without following the last redirect, and gives back what arrives at the callback. */
async function trip(purpose: Purpose, change: (params: URLSearchParams) => void = () => {}) {
  const { url, cookie } = await sso.startSso(purpose);
  const reply = await fetch(url, { redirect: "manual" });
  const back = new URL(reply.headers.get("location")!);
  assert.equal(`${back.origin}${back.pathname}`, "https://zuke.example/api/sso/callback");
  change(back.searchParams);
  return { url: new URL(url), cookie, params: back.searchParams };
}

const complete = async (purpose: Purpose, change?: (params: URLSearchParams) => void) => {
  const { cookie, params } = await trip(purpose, change);
  return sso.finishSso(sso.readFlow(cookie), params);
};

const refused = (reason: "failed" | "expired" | "cancelled", message?: RegExp) => (err: unknown) => {
  assert.ok(err instanceof sso.SsoFailed, String(err));
  assert.equal(err.reason, reason);
  if (message) assert.match(err.message, message);
  return true;
};

const SIGN_IN: Purpose = { kind: "signin", next: "/" };

describe("single sign-on", { skip: !available && "no Postgres on localhost:5433" }, () => {
  let admin = "";
  let member = "";
  let madeFirst: string | null = "not tried";
  before(async () => {
    // The database starts empty, so this is the moment to try making the first account.
    configure({ OIDC_AUTO_CREATE: "true" });
    madeFirst = await sso.signInWithIdentity({ issuer, subject: "person-first", label: "first", username: "first" }, "test", { create: true });
    admin = await auth.createAccount({ username: "Admin", password: "a long password", languages: [{ language: "ja", goal_minutes: 60 }] });
    member = await auth.createAccount({ username: "Member", password: "a long password", invite: await auth.createInvite(admin, null) });
  });
  beforeEach(() => {
    mock = fresh();
    configure();
  });
  after(() => finish(() => pool().end()));

  it("asks with PKCE, state, and nonce, at the redirect address made from APP_URL", async () => {
    const { url } = await trip(SIGN_IN);
    const q = url.searchParams;
    assert.deepEqual([q.get("client_id"), q.get("redirect_uri"), q.get("scope"), q.get("code_challenge_method")], ["zuke", "https://zuke.example/api/sso/callback", "openid profile email", "S256"]);
    assert.ok(q.get("state")!.length >= 43 && q.get("nonce")!.length >= 43 && q.get("code_challenge")!.length === 43);
  });

  it("links an account, then signs it in without its two-factor code, and the extension can still get a token", async () => {
    const linking = await complete({ kind: "link", userId: admin });
    assert.deepEqual(linking.purpose, { kind: "link", userId: admin });
    assert.deepEqual(linking.identity, { issuer, subject: "person-1", label: "aki", username: "aki" });
    assert.equal(await sso.linkIdentity(admin, linking.identity), "linked");
    assert.deepEqual(await sso.linkedIdentity(admin, issuer), { label: "aki" });

    await query("UPDATE users SET totp_secret = 'unused', totp_enabled_at = now() WHERE id = $1", [admin]);
    const back = await complete({ kind: "signin", next: "/log?url=x" });
    assert.deepEqual(back.purpose, { kind: "signin", next: "/log?url=x" });
    const token = await sso.signInWithIdentity(back.identity, "test", { create: false });
    const user = await auth.userForSession(token!);
    assert.equal(user?.id, admin, "a verified session, with no code asked");
    assert.equal((await auth.signIn("Admin", "a long password", { ip: null, userAgent: "test" })).needsCode, true, "a password still needs the code");

    // What /api/extension/token does with the session's user, and what /api/ingest then accepts.
    const apiToken = await auth.createApiToken(user!.id, EXTENSION_TOKEN);
    assert.equal((await auth.userForApiToken(apiToken))?.id, admin);
    await query("UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL WHERE id = $1", [admin]);
  });

  it("refuses an identity nobody linked, unless OIDC_AUTO_CREATE makes an account for it", async () => {
    mock.sub = "person-new";
    mock.claims = { preferred_username: "Aki Tanaka" };
    const { identity } = await complete(SIGN_IN);
    assert.equal(await sso.signInWithIdentity(identity, "test", { create: false }), null);
    assert.equal((await query("SELECT 1 FROM users WHERE username ILIKE 'aki%'")).length, 0, "and makes nothing");

    configure({ OIDC_AUTO_CREATE: "true" });
    assert.equal(sso.ssoConfig()?.autoCreate, true);
    const again = await complete({ kind: "signin", next: "/", timezone: "Asia/Tokyo" });
    const user = await auth.userForSession((await sso.signInWithIdentity(again.identity, "test", { create: true, timezone: "Asia/Tokyo" }))!);
    assert.deepEqual([user?.username, user?.is_admin, user?.password, user?.onboarded, user?.timezone], ["Aki-Tanaka", false, false, false, "Asia/Tokyo"]);
    // Signing in again finds the same account rather than making another.
    const third = await complete(SIGN_IN);
    assert.equal((await auth.userForSession((await sso.signInWithIdentity(third.identity, "test", { create: true }))!))?.id, user?.id);

    // Another person with the same name gets a number. Without a username, the part of the email before the @.
    mock.sub = "person-other";
    const twin = await complete(SIGN_IN);
    assert.equal((await auth.userForSession((await sso.signInWithIdentity(twin.identity, "test", { create: true }))!))?.username, "Aki-Tanaka-2");
    mock.sub = "person-mail";
    mock.claims = { email: "kenji.s@example.org" };
    const mailed = await complete(SIGN_IN);
    assert.equal((await auth.userForSession((await sso.signInWithIdentity(mailed.identity, "test", { create: true }))!))?.username, "kenji.s");
  });

  it("takes names from userinfo when the ID token carries none, as Authelia's does", async () => {
    mock.claims = {};
    mock.userinfo = { preferred_username: "from-userinfo", email: "x@example.org" };
    assert.deepEqual((await complete(SIGN_IN)).identity, { issuer, subject: "person-1", label: "from-userinfo", username: "from-userinfo" });
    mock.userinfo = {};
    assert.equal((await complete(SIGN_IN)).identity.label, "person-1", "and the subject when there is nothing at all");
  });

  it("makes usernames that follow Zuke's rules", () => {
    assert.deepEqual(["aki tanaka", "  ", null, "x", "名前", "a/b\\c..", "-lead", "a".repeat(60)].map(sso.usernameFrom), ["aki-tanaka", "user", "user", "user", "名前", "a-b-c", "lead", "a".repeat(40)]);
  });

  it("never makes the first account, which /setup makes with a password", async () => {
    assert.equal(madeFirst, null);
    assert.deepEqual((await query<{ username: string; is_admin: boolean }>("SELECT username, is_admin FROM users ORDER BY created_at LIMIT 1"))[0], { username: "Admin", is_admin: true });
  });

  it("refuses an answer for another sign-in: wrong state, a code for another nonce, a forged signature", async () => {
    await assert.rejects(complete(SIGN_IN, (p) => p.set("state", "guessed")), refused("failed", /state/));
    mock.claims = { nonce: "someone else's" };
    await assert.rejects(complete(SIGN_IN), refused("failed", /another sign-in/));
    mock.claims = {};
    mock.signer = "stranger";
    await assert.rejects(complete(SIGN_IN), refused("failed", /signature/));
    mock.signer = "none";
    await assert.rejects(complete(SIGN_IN), refused("failed", /none/));
  });

  it("refuses ID tokens for another client, from another issuer, or past their time", async () => {
    mock.claims = { aud: "someone-else" };
    await assert.rejects(complete(SIGN_IN), refused("failed", /another client/));
    mock.claims = { aud: ["zuke", "someone-else"] };
    await assert.rejects(complete(SIGN_IN), refused("failed", /asked for by another client/));
    mock.claims = { aud: ["zuke", "someone-else"], azp: "zuke" };
    assert.equal((await complete(SIGN_IN)).identity.subject, "person-1", "shared, and asked for by this one");
    mock.claims = { iss: "https://elsewhere.example" };
    await assert.rejects(complete(SIGN_IN), refused("failed", /issued by/));
    mock.claims = { exp: Math.floor(Date.now() / 1000) - 600 };
    await assert.rejects(complete(SIGN_IN), refused("expired"));
  });

  it("refuses an answer that comes back changed, late, twice, or from another issuer", async () => {
    await assert.rejects(complete(SIGN_IN, (p) => p.set("iss", "https://elsewhere.example")), refused("failed", /came from/));
    const { cookie, params } = await trip(SIGN_IN);
    assert.equal(sso.readFlow(`${cookie}x`), null, "a cookie changed by anyone without APP_SECRET");
    await assert.rejects(sso.finishSso(null, params), refused("expired"));
    await sso.finishSso(sso.readFlow(cookie), params);
    await assert.rejects(sso.finishSso(sso.readFlow(cookie), params), refused("failed", /invalid_grant/), "a code used twice");
    await assert.rejects(complete(SIGN_IN, (p) => { p.delete("code"); p.set("error", "access_denied"); }), refused("cancelled"));
  });

  it("proves the client the way the provider says, or with PKCE alone without a secret", async () => {
    mock.auth = "client_secret_post";
    mock.methods = ["client_secret_post"];
    assert.equal((await complete(SIGN_IN)).identity.subject, "person-1");
    mock.auth = "none";
    configure({ OIDC_CLIENT_SECRET: undefined });
    assert.equal((await complete(SIGN_IN)).identity.subject, "person-1");
    mock.signer = "ec";
    assert.equal((await complete(SIGN_IN)).identity.subject, "person-1", "an ES256 key works too");
  });

  it("keeps one identity to one account, and one link per provider for each account", async () => {
    const identity = { issuer, subject: "person-shared", label: "shared", username: null };
    assert.equal(await sso.linkIdentity(member, { ...identity, subject: "person-mine" }), "linked");
    assert.equal(await sso.linkIdentity(admin, identity), "linked");
    assert.equal(await sso.linkIdentity(member, identity), "taken");
    assert.deepEqual(await sso.linkedIdentity(member, issuer), { label: "shared" }, "the earlier link stays");
    assert.equal(await sso.linkIdentity(member, { ...identity, subject: "person-new-one", label: "newer" }), "linked");
    assert.deepEqual((await query("SELECT subject FROM sso_identities WHERE user_id = $1", [member])).map((r) => r.subject), ["person-new-one"]);
  });

  it("shows and unlinks an account at a provider whose issuer ends in a slash", async () => {
    mock.slash = "/";
    mock.sub = "person-slash";
    for (const address of [issuer, `${issuer}/`]) {
      configure({ OIDC_ISSUER: address });
      const { identity } = await complete({ kind: "link", userId: member });
      assert.equal(await sso.linkIdentity(member, identity), "linked");
      const configured = sso.ssoConfig()!.issuer;
      assert.deepEqual(await sso.linkedIdentity(member, configured), { label: "aki" });
      await sso.unlinkIdentity(member, configured);
      assert.equal(await sso.signInWithIdentity(identity, "test", { create: false }), null, "unlinked means it no longer signs in");
    }
  });

  it("refuses every password for an account that has none", async () => {
    const [{ id }] = (await query<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ('no-password', NULL) RETURNING id")) as [{ id: string }];
    for (const typed of ["", "null", "decoy password", "a long password"]) await assert.rejects(auth.signIn("no-password", typed, { ip: null, userAgent: "" }), /Wrong username or password/);
    assert.equal((await query("SELECT 1 FROM sessions WHERE user_id = $1", [id])).length, 0);
    await query("DELETE FROM users WHERE id = $1", [id]);
  });
  it("does not unlink the only way into an account", async () => {
    const [made] = await query<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ('Passwordless', NULL) RETURNING id");
    await sso.linkIdentity(made!.id, { issuer, subject: "person-passwordless", label: "p", username: null });
    await assert.rejects(sso.unlinkIdentity(made!.id, issuer), /no password/);
    configure({ OIDC_PASSWORD_LOGIN: "false" });
    await assert.rejects(sso.unlinkIdentity(member, issuer), /turned off/);
    configure();
    await sso.unlinkIdentity(member, issuer);
    assert.equal(await sso.linkedIdentity(member, issuer), null);
  });

  it("asks only accounts with a password to set up codes under REQUIRE_MFA", async () => {
    configure({ REQUIRE_MFA: "true" });
    const [made] = await query<{ id: string }>("INSERT INTO users (username, password_hash) VALUES ('NoCodes', NULL) RETURNING id");
    const passwordless = (await auth.userForSession(await auth.startVerifiedSession(made!.id, "test")))!;
    const withPassword = (await auth.userForSession(await auth.startVerifiedSession(member, "test")))!;
    assert.deepEqual([auth.needsMfaSetup(passwordless), auth.needsMfaSetup(withPassword)], [false, true]);
    await assert.rejects(auth.signIn("NoCodes", "anything at all", { ip: null, userAgent: "test" }), /Wrong username or password/);
  });

  it("turns password sign-in off only alongside a provider, and refuses settings that cannot work", async () => {
    configure({ OIDC_PASSWORD_LOGIN: "false" });
    await assert.rejects(auth.signIn("Member", "a long password", { ip: null, userAgent: "test" }), /turned off/);
    configure({ OIDC_PASSWORD_LOGIN: "false", OIDC_ISSUER: undefined });
    assert.throws(() => sso.readSsoSettings(), /needs OIDC_ISSUER/);
    assert.equal(auth.passwordLogin(), true, "never off without a provider");
    configure({ APP_URL: undefined });
    assert.throws(() => sso.readSsoSettings(), /APP_URL/);
    assert.equal(sso.ssoConfig(), null);
    configure({ OIDC_CLIENT_ID: undefined });
    assert.throws(() => sso.readSsoSettings(), /OIDC_CLIENT_ID/);
    configure({ OIDC_AUTO_CREATE: "yes" });
    assert.throws(() => sso.readSsoSettings(), /true or false/);
    configure({ OIDC_ISSUER: undefined, OIDC_CLIENT_ID: undefined, APP_URL: undefined });
    assert.equal(sso.readSsoSettings(), null, "nothing set is nothing changed");
  });
});
