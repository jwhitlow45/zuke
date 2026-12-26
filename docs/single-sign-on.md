# Single sign-on

Zuke can sign people in through any identity provider that supports OpenID Connect, such as Authelia, Pocket ID, Authentik, Keycloak, or Google. Passwords keep working beside it unless you turn them off.

## Set up

Add a client at the provider:

| Setting | Value |
| --- | --- |
| Redirect URI | `APP_URL` followed by `/api/sso/callback`, such as `https://zuke.example.com/api/sso/callback` |
| Client type | Confidential, with a client secret. A public client without a secret also works. |
| Client authentication | `client_secret_basic`, or `client_secret_post` if the provider offers only that |
| Grant and response type | `authorization_code` and `code` |
| PKCE | `S256`. Zuke always sends it, so the provider can require it. |
| Scopes | `openid profile email` |

Then set these in `.env` and run `docker compose up -d`:

```sh
OIDC_ISSUER=https://auth.example.com
OIDC_CLIENT_ID=zuke
OIDC_CLIENT_SECRET=the-client-secret
OIDC_PROVIDER_NAME=Authelia
```

`APP_URL` must be set too. Zuke refuses to start without it, since the redirect URI is made from it. The provider may be on a private address, such as your home network or a tailnet.

## Linking accounts

Each person links their account in Settings, under Signing in, and can then sign in with the provider. Zuke recognizes people by the issuer and the `sub` claim of the ID token, never by email or username. It reads `preferred_username`, `email`, and `name` only to show who is linked and to name new accounts, from the ID token or else from userinfo. Signing in through the provider skips Zuke's own two-factor code, so have the provider ask for its own second factor. `REQUIRE_MFA` still applies to passwords.

## Accounts for everyone

`OIDC_AUTO_CREATE=true` makes an account, without an invitation, for anyone the provider signs in who has none yet. The account is never an admin, has no password, and starts with the usual setup questions. Its username comes from `preferred_username`, or the part of the email before the @. Deciding who may sign in is then the provider's job, so limit which users may use the client there before turning this on. With a provider anyone can sign up to, such as Google, restrict the client to your own accounts first.

## Turning passwords off

`OIDC_PASSWORD_LOGIN=false` hides the password form and refuses passwords. **While the provider is down, nobody can sign in.** To get back in, set it to `true` and run `docker compose up -d`. The first account is still made with a password, on the setup page, so link it to the provider right after.
