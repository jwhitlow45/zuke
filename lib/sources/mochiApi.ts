import { randomUUID } from "node:crypto";
import { Busy, request, requestJson } from "../net";
import type { Connection, Deck } from "./types";

/** Asking Mochi, through its official API, and how its decks are named here. */

const BASE = "https://app.mochi.cards/api";
const turns = new Map<string, Promise<unknown>>();
const WAIT_MS = 1500, TIMES = 4;

/** Mochi answers one question at a time for each account, so the others here wait. Something else can still be asking, and then a moment later is fine. */
async function inTurn<T>({ id }: Connection, ask: () => Promise<T>): Promise<T> {
  const patiently = async (): Promise<T> => {
    for (let time = 1; ; time++) {
      try {
        return await ask();
      } catch (err) {
        if (!(err instanceof Busy) || time === TIMES) throw err;
        await new Promise((r) => setTimeout(r, WAIT_MS * time));
      }
    }
  };
  const turn = (turns.get(id) ?? Promise.resolve()).then(patiently, patiently);
  turns.set(id, turn.catch(() => {}));
  return turn;
}

/** The key is the user name, and there is no password. */
const signedIn = (c: Connection) => ({ Authorization: `Basic ${Buffer.from(`${c.secret}:`).toString("base64")}` });

export const call = <T>(c: Connection, path: string, body?: unknown) =>
  inTurn(c, () => requestJson<T>(`${BASE}/${path}`, {
    allowPrivate: false,
    method: body ? "POST" : "GET",
    headers: { ...signedIn(c), "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }));

export async function detach(c: Connection, card: string, name: string): Promise<void> {
  const { status } = await inTurn(c, () => request(`${BASE}/cards/${encodeURIComponent(card)}/attachments/${name}`, { allowPrivate: false, method: "DELETE", headers: signedIn(c) }));
  if (status >= 300 && status !== 404) throw new Error(`It answered with status ${status}.`);
}

export async function attach(c: Connection, card: string, name: string, audio: Buffer): Promise<void> {
  const edge = `zuke-${randomUUID()}`;
  const head = `--${edge}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: audio/mpeg\r\n\r\n`;
  const reply = await inTurn(c, () => request(`${BASE}/cards/${encodeURIComponent(card)}/attachments/${name}`, {
    allowPrivate: false, method: "POST", timeoutMs: 30_000,
    headers: { ...signedIn(c), "Content-Type": `multipart/form-data; boundary=${edge}` },
    body: Buffer.concat([Buffer.from(head), audio, Buffer.from(`\r\n--${edge}--\r\n`)]),
  }));
  if (reply.status >= 300) throw new Error(`It answered with status ${reply.status}.`);
}

/** Every page of a list. A bookmark can also come with the last page, so an empty page is what ends it. */
export async function* pages<T>(c: Connection, path: string, params: Record<string, string>, most: number): AsyncGenerator<T[]> {
  let bookmark: string | undefined;
  for (let page = 0; page < most; page++) {
    const query = new URLSearchParams({ ...params, ...(bookmark ? { bookmark } : {}) }).toString();
    const reply = await call<{ bookmark?: string; docs: T[] }>(c, `${path}${query && `?${query}`}`);
    if (reply.docs.length === 0) return;
    yield reply.docs;
    if (!reply.bookmark || reply.bookmark === bookmark) return;
    bookmark = reply.bookmark;
  }
}

type RawDeck = { id: string; name: string; "parent-id"?: string | null; "archived?"?: boolean; "trashed?"?: unknown };

/** Takes no room and does not show. Keeps apart two decks of the same name, and two colons in a name from the ones between decks. */
const MARK = "\u2060";
const asPart = (name: string) => name.replaceAll("::", `:${MARK}:`);
const asWritten = (part: string) => part.replaceAll(MARK, "");

/** A deck in the trash or in the archive takes along those inside it, though they do not say so themselves. */
export async function listDecks(c: Connection): Promise<Deck[]> {
  const all = new Map<string, RawDeck>(), names = new Map<string, string>();
  for await (const page of pages<RawDeck>(c, "decks/", {}, 20)) for (const d of page) all.set(d.id, d);
  const ancestors = (d: RawDeck) => {
    const found: RawDeck[] = [];
    for (let at = all.get(d["parent-id"] ?? ""); at && at !== d && !found.includes(at); at = all.get(at["parent-id"] ?? "")) found.push(at);
    return found;
  };
  const isAway = (d: RawDeck) => Boolean(d["archived?"] || d["trashed?"]);
  const taken = new Set<string>();
  const nameOf = (d: RawDeck): string => {
    const had = names.get(d.id);
    if (had) return had;
    const [parent] = ancestors(d);
    let name = `${parent ? `${nameOf(parent)}::` : ""}${asPart(d.name)}`;
    while (taken.has(name)) name += MARK;
    taken.add(name);
    names.set(d.id, name);
    return name;
  };
  return [...all.values()].flatMap((d) => {
    const around = ancestors(d);
    // Mochi counts cards one deck at a time, and allows one question at a time, so that would take too long.
    return [d, ...around].some(isAway) ? [] : [{ id: d.id, name: nameOf(d), cards: null, around: around.map((a) => a.id) }];
  });
}

/** Makes a deck together with those around it that are not there yet, and says what Mochi calls it. */
export async function makeDeck(c: Connection, name: string): Promise<string> {
  const parts = name.split("::"), decks = await listDecks(c);
  let parent: string | null = null;
  for (let i = 1; i <= parts.length; i++) {
    const there = decks.find((d) => d.name === parts.slice(0, i).join("::"));
    parent = there?.id ?? (await call<{ id: string }>(c, "decks/", { name: asWritten(parts[i - 1]!), ...(parent ? { "parent-id": parent } : {}) })).id;
  }
  return parent!;
}

export async function renameDeck(c: Connection, id: string, name: string): Promise<void> {
  const parts = name.split("::"), leaf = asWritten(parts.pop()!), outer = parts.join("::");
  const before = (await listDecks(c)).find((d) => d.id === id)?.name.split("::").slice(0, -1).join("::");
  await call(c, `decks/${encodeURIComponent(id)}`, { name: leaf, ...(before === outer ? {} : { "parent-id": outer ? await makeDeck(c, outer) : null }) });
}
