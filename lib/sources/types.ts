import type { Playing } from "../live";
import type { Rule } from "../decide";
import type { NewEntry, OnDuplicate } from "../entries";
import type { SavedWord } from "../cards";

/** What every trackable source looks like to the worker and to the Sources page. */

export type Connection = {
  id: string;
  user_id: string;
  type: string;
  name: string;
  config: Record<string, unknown>;
  /** Decrypted for the duration of one poll. */
  secret: string;
  state: Record<string, unknown>;
  allow_private: boolean;
};

/** What a source hands back. The worker stores all of it in one transaction. */
export type PollResult = {
  /** For players: everything playing right now. */
  playing?: Playing[];
  /** For logs: finished activity to record. */
  entries?: { entry: NewEntry; onDuplicate: OnDuplicate }[];
  state?: Record<string, unknown>;
  /** A replacement credential, for services that hand out a new one as they go. */
  secret?: string;
};

/** Which part of the past to read. `cursor` is whatever the last page returned, and null at the start. */
export type HistoryRequest = { since: Date | null; before: Date; cursor: unknown };
/** One page of the past. A null cursor means there is nothing older. */
export type HistoryPage = { entries: NewEntry[]; cursor: unknown };

/** This one word cannot be added, so trying it again is pointless. Any other error means the app could not be reached. */
export class WordRefused extends Error {}

/** Choices offered after a successful connection test. */
export type Discovery = {
  message: string;
  accounts?: { id: string; name: string }[];
  libraries?: string[];
  decks?: string[];
  /** Where saved words can go. */
  wordDecks?: { id: string; name: string }[];
  noteTypes?: string[];
};

export type PollContext = { targets: string[]; rules: Rule[]; timezone: string; dayStartHour: number };

export type Source = {
  intervalSeconds: number;
  /** Trades something short lived, such as a pairing code, for what should be stored. */
  prepare?(connection: Connection): Promise<{ config: Record<string, unknown>; secret: string }>;
  test(connection: Connection): Promise<Discovery>;
  poll(connection: Connection, context: PollContext): Promise<PollResult>;
  /** Reads what was played before the connection was made, newest first, a page at a time. */
  history?(connection: Connection, context: PollContext, request: HistoryRequest): Promise<HistoryPage>;
  /** Adds one saved word as a flashcard. */
  send?(connection: Connection, word: SavedWord): Promise<void>;
  /** Called once a connection is removed or paused, for sources that hold something open. */
  stop?(connectionId: string): void;
  /** Connections currently held open. */
  open?(): string[];
};

/** The deck choice that lets Zuke make and pick decks itself. */
export const AUTOMATIC = "zuke:automatic";

export const str = (config: Record<string, unknown>, key: string): string => {
  const value = config[key];
  return typeof value === "string" ? value : "";
};

/** Joins a base address that may or may not end in a slash or carry a path prefix. */
export const join = (base: string, path: string) => base.replace(/\/+$/, "") + path;
