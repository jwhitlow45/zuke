import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { hasUsers, needsMfaSetup, setLook, userForSession, type User } from "./auth";
import { secure, SESSION_COOKIE, sessionCookieOptions } from "./sessionCookie";
import { DEFAULT_GRAPH, DEFAULT_THEME, isAppearance, isGraph, isLook, isTheme, lookOf, type Appearance, type GraphId, type Look, type SharedLook, type ThemeId } from "./themes";
import { vesselInfo, type VesselId } from "./vessels";

/** Connects lib/auth.ts to the browser's cookie. */

const VESSEL = "zuke_vessel", THEME = "zuke_theme";

export async function sessionToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

export async function setSessionCookie(token: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, sessionCookieOptions());
  const user = await userForSession(token);
  if (!user) return;
  await rememberVessel(user.vessel);
  const { owner, ...kept } = await keptLook();
  // A device with a theme of its own has it again after signing out and in, unless it was someone else's.
  const own = !user.same_theme && owner === user.id && isLook(kept);
  if (own) await setLook(user.id, token, kept, false);
  await rememberLook(user.id, own ? kept : user);
}

const remember = async (name: string, value: string) => {
  (await cookies()).set(name, value, { httpOnly: true, sameSite: "lax", secure: secure(), path: "/", maxAge: 365 * 86400 });
};

/** Kept after signing out, so Zuke still has the person's own icon on the sign in page, and can be put on a home screen from there. */
export const rememberVessel = (id: string) => remember(VESSEL, id);
/** Kept as well, so signing in and out does not change the colors. */
export const rememberLook = (userId: string, look: Look) => remember(THEME, `${look.theme} ${look.appearance} ${look.graph_colors} ${userId}`);

async function keptLook() {
  const [theme, appearance, graph_colors, owner] = ((await cookies()).get(THEME)?.value ?? "").split(" ");
  return { theme, appearance, graph_colors, owner };
}

/** For a page that is open while its theme changes on another device. */
export async function lookNow(user: User): Promise<SharedLook & { vessel: string }> {
  const { theme, appearance, graph_colors } = user, kept = await keptLook();
  if (kept.owner !== user.id || kept.theme !== theme || kept.appearance !== appearance || kept.graph_colors !== graph_colors) await rememberLook(user.id, user);
  return { ...lookOf(user), vessel: user.vessel };
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

const SSO = "zuke_sso";
const SSO_PATH = "/api/sso";

/**
 * Holds a sign-in at the identity provider while the browser is away there. Lax
 * rather than Strict, because the provider sends the browser back with a plain
 * link from its own site, and a Strict cookie would stay behind.
 */
export async function setSsoCookie(value: string): Promise<void> {
  (await cookies()).set(SSO, value, { httpOnly: true, sameSite: "lax", secure: secure(), path: SSO_PATH, maxAge: 10 * 60 });
}

/** Read once: the same answer from the provider cannot be used twice. */
export async function takeSsoCookie(): Promise<string | null> {
  const jar = await cookies();
  const value = jar.get(SSO)?.value ?? null;
  if (value) jar.delete({ name: SSO, path: SSO_PATH });
  return value;
}

/** Looked up once per page, although both the page and its icon ask. */
export const currentUser = cache(async (): Promise<User | null> => {
  const token = await sessionToken();
  return token ? userForSession(token) : null;
});

/** What the icons show, also for someone who signed out here earlier. */
export async function chosenVessel(): Promise<VesselId> {
  // The page itself reports a database that is down. An icon is no reason to fail.
  const user = await currentUser().catch(() => null);
  return vesselInfo(user?.vessel ?? (await cookies()).get(VESSEL)?.value ?? "jar").id;
}

/** The colors to show, also for someone who signed out here earlier. */
export async function chosenTheme(): Promise<{ theme: ThemeId; appearance: Appearance; graph: GraphId }> {
  // As above, a page that says what is wrong needs colors too.
  const user = await currentUser().catch(() => null);
  const { theme, appearance, graph_colors: graph } = user ?? (await keptLook());
  return { theme: isTheme(theme) ? theme : DEFAULT_THEME, appearance: isAppearance(appearance) ? appearance : "auto", graph: isGraph(graph) ? graph : DEFAULT_GRAPH };
}

/** Only pages in Zuke that take a shared link, so a crafted sign-in link cannot lead anywhere else. */
export const safeReturn = (path: string | undefined) => (path && /^\/(watch|log)\?[^\\]*$/.test(path) ? path : "/");

/** For pages. Sends anyone who may not see the page to where they need to go first. `returnTo` brings them back after signing in. */
export async function requireUser(options: { allowWithoutMfa?: boolean; allowNew?: boolean; returnTo?: string } = {}): Promise<User> {
  const user = await currentUser();
  if (!user) redirect((await hasUsers()) ? `/login${options.returnTo ? `?next=${encodeURIComponent(options.returnTo)}` : ""}` : "/setup");
  const needsMfa = needsMfaSetup(user);
  if (needsMfa && !options.allowWithoutMfa) redirect("/settings/security");
  if (!needsMfa && !user.onboarded && !options.allowNew) redirect("/welcome");
  return user;
}

/**
 * The visitor's address, only when a proxy that sets it is known to be there.
 * Otherwise the header is whatever the visitor typed.
 */
export async function clientInfo(): Promise<{ ip: string | null; userAgent: string }> {
  const h = await headers();
  // The last entry is the one the nearest proxy added. Earlier ones can be forged.
  const forwarded = process.env.TRUST_PROXY === "true" ? h.get("x-forwarded-for")?.split(",").at(-1)?.trim() : null;
  return { ip: forwarded || null, userAgent: h.get("user-agent") ?? "" };
}
