"use client";

/** Calls this app's API and turns every kind of failure into one readable message. */
export async function api<T = { ok: true }>(path: string, options: { method?: string; body?: unknown; raw?: string | Blob } = {}): Promise<T> {
  const method = options.method ?? (options.body !== undefined || options.raw !== undefined ? "POST" : "GET");
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: options.raw !== undefined ? { "Content-Type": typeof options.raw === "string" ? "text/plain" : "application/octet-stream" } : options.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: options.raw ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
    });
  } catch {
    throw new Error("Zuke could not be reached. Check your connection.");
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error ?? `The server answered with status ${res.status}.`);
  return data;
}
