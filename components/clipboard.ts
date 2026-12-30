/** `once` is somebody who said no to this one time, or tapped the question away. `always` is a browser that no longer asks. */
type Read = { text: string; refused?: "once" | "always" };

/**
 * What is on the clipboard. Empty where Zuke may not read it, which is anywhere
 * but https and localhost, or wherever somebody says no. Nothing may come before
 * this in a tap, the only time browsers allow it.
 */
export async function readClipboard(): Promise<Read> {
  if (!navigator.clipboard?.readText) return { text: "", refused: "always" };
  try {
    return { text: await navigator.clipboard.readText() };
  } catch {
    // Only Chrome knows this permission. The others ask each time.
    const allowed = await navigator.permissions?.query({ name: "clipboard-read" as PermissionName }).catch(() => null);
    return { text: "", refused: allowed?.state === "denied" ? "always" : "once" };
  }
}
