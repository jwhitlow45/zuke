import type { Playing } from "../live";
import type { Rule } from "../decide";
import type { NewEntry, OnDuplicate } from "../entries";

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
};

/** Choices offered after a successful connection test. */
export type Discovery = {
  message: string;
  accounts?: { id: string; name: string }[];
  libraries?: string[];
  decks?: string[];
};

export type PollContext = { targets: string[]; rules: Rule[]; timezone: string; dayStartHour: number };

export type Source = {
  intervalSeconds: number;
  /** Trades something short lived, such as a pairing code, for what should be stored. */
  prepare?(connection: Connection): Promise<{ config: Record<string, unknown>; secret: string }>;
  test(connection: Connection): Promise<Discovery>;
  poll(connection: Connection, context: PollContext): Promise<PollResult>;
  /** Called once a connection is removed or paused, for sources that hold something open. */
  stop?(connectionId: string): void;
  /** Connections currently held open. */
  open?(): string[];
};

export const str = (config: Record<string, unknown>, key: string): string => {
  const value = config[key];
  return typeof value === "string" ? value : "";
};

/** Joins a base address that may or may not end in a slash or carry a path prefix. */
export const join = (base: string, path: string) => base.replace(/\/+$/, "") + path;
