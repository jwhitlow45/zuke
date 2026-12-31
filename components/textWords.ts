"use client";

import { api } from "./api";

/** How the server finds the words of a text: by the address of one it has, or in the lines themselves, for one that only the page has. */
export type TextAt = string | typeof SENT_ALONG;
export const SENT_ALONG = null;

export const askAboutText = <T>(what: string, at: TextAt, lines: { text: string }[]) =>
  at === SENT_ALONG ? api<T>(what, { body: { lines: lines.map((l) => l.text) } }) : api<T>(`${what}?${at}`);
