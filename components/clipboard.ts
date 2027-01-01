/** `once` is somebody who said no to this one time, or tapped the question away. `always` is a browser that no longer asks. */
type Refused = "once" | "always";
/** Said for the second. */
export const NOT_ALLOWED = "This browser does not let Zuke read the\u00a0clipboard.";

async function howRefused(): Promise<Refused> {
  // Only Chrome knows this permission. The others ask each time.
  const allowed = await navigator.permissions?.query({ name: "clipboard-read" as PermissionName }).catch(() => null);
  return allowed?.state === "denied" ? "always" : "once";
}

/**
 * What is on the clipboard. Empty where Zuke may not read it, which is anywhere
 * but https and localhost, or wherever somebody says no. Nothing may come before
 * this in a tap, the only time browsers allow it.
 */
export async function readClipboard(): Promise<{ text: string; refused?: Refused }> {
  if (!navigator.clipboard?.readText) return { text: "", refused: "always" };
  try {
    return { text: await navigator.clipboard.readText() };
  } catch {
    return { text: "", refused: await howRefused() };
  }
}

/** The same for a picture. */
export async function readClipboardPicture(): Promise<{ picture?: Blob; refused?: Refused }> {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith("image/"));
      if (type) return { picture: await item.getType(type) };
    }
    return {};
  } catch {
    return { refused: await howRefused() };
  }
}
export const readsPictures = () => typeof navigator.clipboard?.read === "function";
