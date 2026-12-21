import type { NewEntry } from "../entries";
import { normalizeLanguage } from "../languages";
import { requestJson } from "../net";
import { dayStart, localDay } from "../time";
import { str, type Connection, type PollResult, type Source } from "./types";

/**
 * Anki, through the AnkiConnect add-on.
 *
 * AnkiConnect only answers while Anki is open on a computer, but Anki syncs its
 * full review history, so reviews done on a phone arrive the next time the
 * desktop app opens. Nothing is lost in between.
 */

async function call<T>(c: Connection, action: string, params: Record<string, unknown> = {}): Promise<T> {
  const reply = await requestJson<{ result: T; error: string | null }>(str(c.config, "url"), {
    allowPrivate: c.allow_private,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, version: 6, params, ...(c.secret ? { key: c.secret } : {}) }),
    timeoutMs: 30_000,
  });
  if (reply.error) throw new Error(`Anki: ${reply.error}`);
  return reply.result;
}

/** reviewTime, cardID, usn, buttonPressed, newInterval, previousInterval, newFactor, reviewDuration, reviewType */
type Review = [number, number, number, number, number, number, number, number, number];

/** How far back to recount. Reviews made on a phone can arrive days late. */
const RECOUNT_DAYS = 14;

export const deckMap = (config: Record<string, unknown>): Record<string, string> => {
  const decks: Record<string, string> = {};
  if (config.decks && typeof config.decks === "object") {
    for (const [deck, language] of Object.entries(config.decks)) {
      const code = normalizeLanguage(String(language));
      if (code) decks[deck] = code;
    }
  }
  return decks;
};

export const anki: Source = {
  intervalSeconds: 300,

  async test(c) {
    const decks = (await call<string[]>(c, "deckNames")).sort();
    return { message: `Connected. Found ${decks.length} decks. Choose which ones count, and for which language.`, decks };
  },

  async poll(c, { timezone, dayStartHour }) {
    const chosen = deckMap(c.config);
    if (Object.keys(chosen).length === 0) return {};
    const all = await call<string[]>(c, "deckNames");
    const since = c.state.synced ? dayStart(new Date(Date.now() - RECOUNT_DAYS * 86400_000), timezone, dayStartHour).getTime() : 0;
    const totals = new Map<string, { deck: string; language: string; first: number; ms: number; reviews: number }>();

    for (const deck of all) {
      // AnkiConnect reports a deck without its subdecks, so each is asked for
      // separately and credited to the nearest parent the user chose.
      const parent = Object.keys(chosen)
        .filter((d) => deck === d || deck.startsWith(`${d}::`))
        .sort((a, b) => b.length - a.length)[0];
      if (!parent) continue;
      for (const review of await call<Review[]>(c, "cardReviews", { deck, startID: Math.max(0, since - 1) })) {
        const key = `${parent}:${localDay(new Date(review[0]), timezone, dayStartHour)}`;
        const total = totals.get(key) ?? { deck: parent, language: chosen[parent]!, first: review[0], ms: 0, reviews: 0 };
        total.first = Math.min(total.first, review[0]);
        total.ms += review[7];
        total.reviews += 1;
        totals.set(key, total);
      }
    }

    const entries: NonNullable<PollResult["entries"]> = [...totals].map(([key, t]) => {
      const entry: NewEntry = {
        status: "logged",
        language: t.language,
        language_reason: `You set the deck "${t.deck}" to this language.`,
        category: "study",
        title: "Anki reviews",
        series: t.deck,
        source: "anki",
        occurred_at: new Date(t.first),
        seconds: t.ms / 1000,
        units: t.reviews,
        unit_name: "reviews",
        connection_id: c.id,
        external_id: `anki:${c.id}:${key}`,
      };
      return { entry, onDuplicate: "set" };
    });
    return { entries, state: { synced: true } };
  },
};
