import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/**
 * Requests to addresses a user typed in.
 *
 * With more than one account, "fetch this URL for me" lets a member aim the
 * server at things only the server can reach, such as a router's admin page. So
 * private addresses are refused unless the caller allows them, which only
 * connections created by an admin do. The check runs on the resolved address at
 * connect time, because checking the name first and resolving it again later
 * leaves a gap a hostile DNS server can use.
 */

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
// The internet has only this part of IPv6. In it, Teredo and 6to4 carry an IPv4 address inside, which can be a private one.
const internet = new BlockList();
internet.addSubnet("2000::", 3, "ipv6");
blocked.addSubnet("2001::", 32, "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");

export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return blocked.check(mapped, "ipv4");
  if (isIP(address) !== 6) return blocked.check(address, "ipv4");
  return !internet.check(address, "ipv6") || blocked.check(address, "ipv6");
}

const PRIVATE_MESSAGE = "That address is on a private network. Only connections added by an admin may use one.";

const publicOnly: LookupFunction = (hostname, options, callback) =>
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
      return callback(new Error(PRIVATE_MESSAGE), "", 0);
    }
    if (options.all) return (callback as (e: null, a: typeof addresses) => void)(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });

/**
 * Node hands an open connection to the next request for the same host, and then
 * looks nothing up. So requests that may not reach a private address never share
 * connections with those that may.
 */
const publicHttp = new http.Agent({ keepAlive: true, timeout: 5000 });
const publicHttps = new https.Agent({ keepAlive: true, timeout: 5000 });

export type RequestOptions = {
  allowPrivate: boolean;
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  maxBytes?: number;
};

export type Reply = { status: number; headers: http.IncomingHttpHeaders; text: string; url: string };

type Opened = { status: number; headers: http.IncomingHttpHeaders; body: http.IncomingMessage; url: string };

/** Answers as soon as the headers arrive and leaves the body to the caller, for video that is far too large to hold in memory. */
export async function openStream(address: string, options: Omit<RequestOptions, "maxBytes"> & { signal?: AbortSignal }, redirects = 3): Promise<Opened> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Error("That is not a valid address. Include http:// or https://.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http and https addresses work.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  // A literal IP address never goes through `lookup`, so it is checked here.
  if (!options.allowPrivate && isIP(host) && isPrivateAddress(host)) throw new Error(PRIVATE_MESSAGE);

  const reply = await new Promise<Opened>((resolve, reject) => {
    const req = (url.protocol === "https:" ? https : http).request(
      url,
      {
        method: options.method ?? "GET",
        headers: { "User-Agent": "Zuke", ...options.headers },
        lookup: options.allowPrivate ? undefined : publicOnly,
        agent: options.allowPrivate ? undefined : url.protocol === "https:" ? publicHttps : publicHttp,
        signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 15_000)]) : AbortSignal.timeout(options.timeoutMs ?? 15_000),
      },
      (res) => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res, url: url.href }),
    );
    req.on("error", reject);
    // Given whole, so Node states its length. AnkiConnect refuses a body sent in chunks.
    req.end(options.body);
  });

  if ([301, 302, 303, 307, 308].includes(reply.status) && reply.headers.location && redirects > 0 && !options.body) {
    reply.body.resume();
    const next = new URL(reply.headers.location, url);
    // Credentials in headers belong to the host they were entered for.
    const headers = next.host === url.host ? options.headers : undefined;
    return openStream(next.href, { ...options, headers }, redirects - 1);
  }
  return reply;
}

export async function requestBytes(address: string, options: RequestOptions): Promise<Omit<Reply, "text"> & { bytes: Buffer }> {
  const { body, ...reply } = await openStream(address, options);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > (options.maxBytes ?? 20 * 1024 * 1024)) throw new Error("The response was too large.");
    chunks.push(chunk);
  }
  return { ...reply, bytes: Buffer.concat(chunks) };
}

export async function request(address: string, options: RequestOptions): Promise<Reply> {
  const { bytes, ...reply } = await requestBytes(address, options);
  return { ...reply, text: bytes.toString("utf8") };
}

/** Told apart from other failures, because something that is already gone needs no deleting. */
export class Missing extends Error {}

/** Told apart too, because a moment later the same question is fine. */
class Busy extends Error {}

/** Told apart as well, because a server that starts again is back in a minute. */
export class Away extends Error {}
/** What stands in front of a server says these while it is gone, and so does Plex as it starts. */
export const saysAway = (status: number) => status >= 502 && status <= 504;

const WAIT_MS = 1500, TIMES = 4;

/** Asks again a few times where that is the answer. It was refused before it did anything, so that is safe for changes too. */
export async function whileBusy<T>(ask: () => Promise<T>): Promise<T> {
  for (let time = 1; ; time++) {
    try {
      return await ask();
    } catch (err) {
      if (!(err instanceof Busy) || time === TIMES) throw err;
      await new Promise((r) => setTimeout(r, WAIT_MS * time));
    }
  }
}

export async function requestJson<T>(address: string, options: RequestOptions): Promise<T> {
  const reply = await request(address, options);
  if (reply.status === 401 || reply.status === 403) throw new Error("The server refused the token or key.");
  if (reply.status === 404) throw new Missing("The server does not have that.");
  if (reply.status === 429) throw new Busy("The server says too many requests. It will be tried again later.");
  if (reply.status < 200 || reply.status >= 300) throw new (saysAway(reply.status) ? Away : Error)(`The server answered with status ${reply.status}.`);
  try {
    return JSON.parse(reply.text) as T;
  } catch {
    throw new Error("The server did not answer with JSON. Check the address.");
  }
}

type NetworkError = { message?: string; code?: string; name?: string; errors?: { code?: string }[] } | undefined;
const codeOf = (e: NetworkError) => e?.code ?? e?.errors?.[0]?.code;

/** Node's errors for a server that did not answer, in words a person can act on. */
function noAnswer(e: NetworkError): string | null {
  const code = codeOf(e);
  if (code === "ECONNREFUSED") return "Nothing is listening at that address.";
  if (code === "ECONNRESET" || code === "EPIPE") return "The server dropped the connection.";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "That host name could not be found.";
  if (code === "EHOSTUNREACH" || code === "ENETUNREACH") return "That address could not be reached.";
  if (code === "ETIMEDOUT" || e?.name === "TimeoutError" || e?.name === "AbortError") return "The server took too long to answer.";
  return null;
}
export const isAway = (err: unknown) => err instanceof Away || noAnswer(err as NetworkError) !== null;

export function explainError(err: unknown): string {
  const e = err as NetworkError, code = codeOf(e), none = noAnswer(e);
  if (none) return none;
  if (code?.startsWith("ERR_TLS") || code?.includes("CERT")) return "The server's HTTPS certificate was not accepted.";
  return e?.message || "Something went wrong.";
}
