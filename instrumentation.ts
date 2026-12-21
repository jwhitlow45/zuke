/** Runs once before the first request. Stops a deployment that would store credentials unprotected. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { appSecret } = await import("@/lib/crypto");
  try {
    appSecret();
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}
