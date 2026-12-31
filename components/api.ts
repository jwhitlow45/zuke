"use client";

/** `status` is missing when the server was never reached. */
export class ApiError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

/** Sends something on the way out, when there is no time left to wait for an answer. */
export const beacon = (path: string, body: object) => navigator.sendBeacon(`/api/${path}`, new Blob([JSON.stringify(body)], { type: "application/json" }));

/** Calls this app's API and turns every kind of failure into one readable message. */
export async function api<T = { ok: true }>(path: string, options: { method?: string; body?: unknown; raw?: string | Blob; signal?: AbortSignal } = {}): Promise<T> {
  const method = options.method ?? (options.body !== undefined || options.raw !== undefined ? "POST" : "GET");
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method, signal: options.signal,
      headers: options.raw !== undefined ? { "Content-Type": typeof options.raw === "string" ? "text/plain" : "application/octet-stream" } : options.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: options.raw ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
    });
  } catch {
    throw new ApiError("Zuke could not be reached. Check your connection.");
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  // An answer that took long began before anyone knew how it would end, so its status says nothing.
  if (!res.ok || !data || data.error) throw new ApiError(data?.error ?? (res.ok ? "The connection was lost before Zuke was done." : `The server answered with status ${res.status}.`), res.status);
  return data;
}
