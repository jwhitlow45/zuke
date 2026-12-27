import { plural } from "../format";
import { offer, ofCards, ofDays, type WayId } from "../more";
import { requestBytes, requestJson } from "../net";
import { str, StudyProblem, type Connection, type Study, type StudyCard, type StudyDeck, type StudyTurn } from "./types";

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
/** It answers no questions while it puts what came from AnkiWeb in place. */
const STUDY_MS = 45_000;
const LARGEST_FILE = 64 * 1024 * 1024;

/** Anki puts invisible marks around what it fills in. */
const unmarked = (text: string) => text.replace(/[\u2066-\u2069]/g, "").trim();

const inWords = ({ kind, text }: Trouble) =>
  kind === "auth" ? "AnkiWeb did not accept that email and password."
    : kind === "offline" ? "Anki cannot reach AnkiWeb. Check the internet connection of the server."
      : kind === "outdated" ? "AnkiWeb asks for a newer version of Anki. Update Zuke to get\u00a0it."
        : `Anki could not sync: ${unmarked(text)}`;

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

/** Where the add-on listens. Behind a proxy there is no next port. */
function beside(c: Connection): string | null {
  const url = new URL(str(c.config, "url"));
  if (!url.port) return null;
  url.port = String(Number(url.port) + 1);
  return url.href;
}

const asking = (c: Connection, body: object, timeoutMs: number, maxBytes: number) => ({ allowPrivate: c.allow_private, method: "POST", headers: { "Content-Type": "application/json" }, timeoutMs, maxBytes, body: JSON.stringify(body) });
const withKey = (c: Connection, request: object) => ({ ...request, ...(c.secret ? { key: c.secret } : {}) });

async function ask<T = Reply>(c: Connection, request: object, timeoutMs: number, maxBytes = 100_000): Promise<T | null> {
  const url = beside(c);
  if (!url) return null;
  const send = <R>(body: object) => requestJson<R>(url, asking(c, body, timeoutMs, maxBytes));
  // Anything could listen there, and gets neither the key nor a password before it says what it is.
  const hello = await send<{ zuke?: number } & T>({});
  if (hello.zuke !== 1) return null;
  return c.secret || "action" in request ? send<T>(withKey(c, request)) : hello;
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

const ANSWERS = [["Again", "forgot"], ["Hard", "hard"], ["Good", "good"], ["Easy", "easy"]] as const;
const NEEDS_ADDON = "This Anki has no Zuke add\u2011on, so its cards cannot be studied\u00a0here.";
const NEEDS_UPDATE = "The Zuke add\u2011on in this Anki is too old to study its cards\u00a0here.";
const NO_CUSTOM_STUDY = "The Zuke add\u2011on in this Anki is too old for custom\u00a0study.";

/** Cards can hold whole articles, and there are two of them in an answer. */
const LARGEST_CARDS = 8 * 1024 * 1024;

type Dealt = Omit<StudyCard, "answers"> & { waits: string[] };
type MoreReply = { session: true } | { session: false; cards: Partial<Record<WayId, number>>; days: Partial<Record<WayId, Record<string, number>>>; tags: string[] };
type StudyReply = {
  error?: Trouble; syncing?: boolean; decks?: StudyDeck[]; more?: MoreReply; deck?: string;
  study?: Omit<StudyTurn, "cards" | "due" | "more"> & { cards: Dealt[]; counts: StudyTurn["due"]; session?: boolean };
};

async function askForCards(c: Connection, request: object): Promise<StudyReply> {
  const reply = await ask<StudyReply>(c, request, STUDY_MS, LARGEST_CARDS).catch((err: Error & { code?: string }) => {
    if (err.code === "ECONNREFUSED") throw new StudyProblem(NEEDS_ADDON, true);
    if (err.code === "ECONNRESET" || err.name === "TimeoutError") throw new StudyProblem("Anki is busy. Try again in a\u00a0moment.");
    throw err;
  });
  if (!reply) throw new StudyProblem(NEEDS_ADDON, true);
  if (reply.error) throw new StudyProblem(unmarked(reply.error.text) || "Anki is busy. Try again in a\u00a0moment.");
  return reply;
}

export const ankiStudy: Study = {
  async decks(c) {
    const { decks, syncing } = await askForCards(c, { action: "decks" });
    if (!decks) throw new StudyProblem(NEEDS_UPDATE, true);
    return { decks, syncing: syncing === true };
  },

  async turn(c, { deck, answer, undo }) {
    const { study } = await askForCards(c, { action: "study", deck, answer, undo });
    if (!study) throw new StudyProblem(NEEDS_UPDATE, true);
    const { name, cards, counts, later, undo: canUndo, counted, session, taken } = study;
    return { name, cards: cards.map(({ waits, ...card }) => ({ ...card, answers: ANSWERS.map(([label, grade], i) => ({ label, grade, wait: unmarked(waits[i] ?? "") })) })), due: counts, later, undo: canUndo, counted, taken, more: session ? "session" : "ways" };
  },

  async more(c, deck) {
    const { more } = await askForCards(c, { action: "more", deck });
    if (!more) throw new StudyProblem(NO_CUSTOM_STUDY, true);
    if (more.session) return { session: true, ways: [], tags: [] };
    const { cards, days, tags } = more;
    const perDay = (id: WayId, effect: "plans" | "keeps") => ofDays(id, (n) => days[id]?.[n] ?? 0, effect), perCard = (id: WayId, effect: "plans" | "keeps" = "plans") => ofCards(id, cards[id] ?? 0, effect);
    // Anki plans a card anew only where that makes sense: not for one that is looked at ahead of its first time, or again right after.
    return offer([perCard("new"), perCard("review"), perDay("forgotten", "keeps"), perDay("ahead", "plans"), perDay("preview", "keeps"), perCard("all", "keeps"), perCard("allNew"), perCard("allDue"), perCard("allReview")], tags);
  },

  async begin(c, deck, { way, amount, tag, without }) {
    const reply = await askForCards(c, { action: "begin", deck, way, amount, tag, without });
    if (!reply.deck) throw new StudyProblem(NO_CUSTOM_STUDY, true);
    return reply.deck;
  },

  async file(c, name, had) {
    const url = beside(c);
    if (!url) return null;
    // Without a key there is nothing to give away, and no need to ask first what listens there.
    if (c.secret && (await requestJson<{ zuke?: number }>(url, asking(c, {}, 5000, 100_000))).zuke !== 1) return null;
    const reply = await requestBytes(url, asking(c, withKey(c, { action: "media", name, had }), STUDY_MS, LARGEST_FILE));
    if (reply.status === 304) return "same";
    return reply.status === 200 && reply.headers.etag ? { bytes: reply.bytes, version: reply.headers.etag } : null;
  },
};
