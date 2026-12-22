/** Runs once before the first request. Stops a deployment that would store credentials unprotected, or whose sign-in settings cannot work. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { appSecret } = await import("@/lib/crypto");
  const { readSsoSettings } = await import("@/lib/sso");
  try {
    appSecret();
    readSsoSettings();
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}
