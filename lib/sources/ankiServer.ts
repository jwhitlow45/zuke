import { plural } from "../format";
import { requestJson } from "../net";
import { str, type Connection } from "./types";

/**
 * An Anki that runs on a server, where nobody sits in front of it. The add-on in
 * the `anki` folder signs it in to AnkiWeb and keeps it synced. It listens on
 * the port after AnkiConnect's, so any connection can be asked whether it has one.
 */

/** What the add-on says, and what is stored with a connection. */
export type AnkiServer = {
  /** Stays when AnkiWeb ended the sign-in, so that only the password is missing. */
  user: string | null;
  signedIn: boolean;
  syncing: boolean;
  /** Set while somebody has to say whether the cards in it or AnkiWeb's stay. */
  asking: { cards: number; ankiwebIsEmpty: boolean } | null;
  /** Why nothing syncs, in words. */
  problem: string | null;
};

type Trouble = { kind: "auth" | "offline" | "outdated" | "other"; text: string };
type Reply = Omit<AnkiServer, "problem"> & { zuke?: number; syncedAt: number | null; problem: Trouble | null; error?: Trouble };

/** A connection that comes back by itself is not worth a word. */
const OFFLINE_FOR_LONG = 3600_000;
/** Anki waits up to a minute for AnkiWeb. */
const SIGN_IN_MS = 75_000;

const inWords = ({ kind, text }: Trouble) =>
  kind === "auth" ? "AnkiWeb did not accept that email and password."
    : kind === "offline" ? "Anki cannot reach AnkiWeb. Check the internet connection of the server."
      : kind === "outdated" ? "AnkiWeb asks for a newer version of Anki. Update Zuke, then run docker\u00a0compose up\u00a0-d\u00a0--build."
        // Anki puts invisible marks around what it fills in.
        : `Anki could not sync: ${text.replace(/[\u2066-\u2069]/g, "").trim()}`;

function read({ user, signedIn, syncing, asking, syncedAt, problem }: Reply): AnkiServer {
  const trouble = !signedIn ? (user ? "AnkiWeb signed Anki out, so cards and reviews no longer sync." : "Anki is not signed in to AnkiWeb, so nothing syncs.")
    : asking?.ankiwebIsEmpty ? `This AnkiWeb account has no cards, and Anki here has ${asking.cards.toLocaleString("en")}. Which should stay?`
    : asking ? `The ${plural(asking.cards, "card")} in Anki here and the ones on AnkiWeb cannot be merged. Which should stay?`
      : problem && !(problem.kind === "offline" && syncedAt && Date.now() - syncedAt * 1000 < OFFLINE_FOR_LONG) ? inWords(problem) : null;
  return { user, signedIn, syncing, asking, problem: trouble };
}

const ACTIONS = { "sign-in": "signIn", "sign-out": "signOut", sync: "sync", "keep-ankiweb": "keepAnkiWeb", "keep-here": "keepHere" } as const;
export type AnkiAction = keyof typeof ACTIONS;
export const isAnkiAction = (action: string | undefined): action is AnkiAction => action !== undefined && Object.hasOwn(ACTIONS, action);

async function ask(c: Connection, request: object, timeoutMs: number): Promise<Reply | null> {
  const url = new URL(str(c.config, "url"));
  // Behind a proxy there is no next port.
  if (!url.port) return null;
  url.port = String(Number(url.port) + 1);
  const send = (body: object) => requestJson<Reply>(url.href, { allowPrivate: c.allow_private, method: "POST", headers: { "Content-Type": "application/json" }, timeoutMs, maxBytes: 100_000, body: JSON.stringify(body) });
  // Anything could listen there, and gets neither the key nor a password before it says what it is.
  const hello = await send({});
  if (hello.zuke !== 1) return null;
  return c.secret || "action" in request ? send({ ...request, ...(c.secret ? { key: c.secret } : {}) }) : hello;
}

/** Null when it is an ordinary Anki, or not there at all. */
export async function findAnkiServer(c: Connection): Promise<AnkiServer | null> {
  const reply = await ask(c, {}, 3000).catch(() => null);
  return reply && read(reply);
}

/** The password goes no further than this, and Anki keeps only the key that AnkiWeb gives it. */
export async function tellAnkiServer(c: Connection, action: AnkiAction, account: { email: string; password: string } | null): Promise<AnkiServer> {
  const reply = await ask(c, { action: ACTIONS[action], ...account }, SIGN_IN_MS);
  if (!reply) throw new Error("This Anki cannot be signed in from Zuke.");
  if (reply.error) throw new Error(inWords(reply.error));
  return read(reply);
}
