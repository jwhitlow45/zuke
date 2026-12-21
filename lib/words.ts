import type { SavedWord } from "./cards";
import { query, one, transaction } from "./db";
import { InvalidInput, webUrl } from "./entries";
import { normalizeLanguage } from "./languages";
import { CATALOG } from "./sources/catalog";
import { SOURCES } from "./sources";
import { str, WordRefused, type Connection } from "./sources/types";

/** Words saved from transcripts, and getting them into flashcard apps. */

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\0/g, "").trim().slice(0, max) : "") || null;

/** Saving the same word from the same sentence twice keeps the first one, even when both arrive at once. */
export async function saveWord(userId: string, input: Record<string, unknown>): Promise<string> {
  const language = normalizeLanguage(text(input.language, 20));
  const word = text(input.word, 200);
  if (!language || !word) throw new InvalidInput("There is no word to save.");
  const sentence = text(input.sentence, 1000) ?? "";
  const row = await one<{ id: string }>(
    `INSERT INTO saved_words (user_id, language, word, reading, meaning, sentence, matched, title, url, image_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     -- An update that changes nothing, because only then is the id of the first one returned.
     ON CONFLICT (user_id, language, word, md5(sentence)) DO UPDATE SET word = EXCLUDED.word RETURNING id`,
    [userId, language, word, text(input.reading, 200), text(input.meaning, 1000) ?? "", sentence, text(input.matched, 200), text(input.title, 300), webUrl(input.url), webUrl(input.image_url)],
  );
  return row!.id;
}

const COLUMNS = "w.id, w.language, w.word, w.reading, w.meaning, w.sentence, w.matched, w.title, w.url, w.image_url, w.created_at";

export type WordView = SavedWord & { sent: { name: string; error: string | null }[] };

export const listWords = (userId: string, limit = 500) =>
  query<WordView>(
    `SELECT ${COLUMNS}, COALESCE((SELECT json_agg(json_build_object('name', c.name, 'error', d.error) ORDER BY d.sent_at)
       FROM word_deliveries d JOIN connections c ON c.id = d.connection_id WHERE d.word_id = w.id), '[]') AS sent
     FROM saved_words w WHERE w.user_id = $1 ORDER BY w.created_at DESC LIMIT $2`,
    [userId, limit],
  );

export const receivesWords = (c: Pick<Connection, "type" | "config">) => Boolean(SOURCES[c.type]?.send && str(c.config, "wordDeck"));

const PER_ROUND = 20;

/** Sends what this connection does not have yet, oldest first. Throws when the app cannot be reached, leaving the rest for next time. */
export async function deliverWords(connection: Connection): Promise<number> {
  const source = SOURCES[connection.type];
  if (!source?.send || !receivesWords(connection)) return 0;
  const only = CATALOG.find((c) => c.type === connection.type)?.language ?? null;
  const waiting = await query<SavedWord>(
    `SELECT ${COLUMNS} FROM saved_words w
     WHERE w.user_id = $1 AND ($3::text IS NULL OR w.language = $3) AND NOT EXISTS (SELECT 1 FROM word_deliveries d WHERE d.word_id = w.id AND d.connection_id = $2)
     ORDER BY w.created_at LIMIT ${PER_ROUND}`,
    [connection.user_id, connection.id, only],
  );
  for (const word of waiting) {
    // The worker and a page can both try at the same moment. Whoever holds the
    // lock sends, and the other finds it done.
    await transaction(async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${connection.id}:${word.id}`]);
      if ((await db.query("SELECT 1 FROM word_deliveries WHERE word_id = $1 AND connection_id = $2", [word.id, connection.id])).rowCount) return;
      let refused: string | null = null;
      try {
        await source.send!(connection, word);
      } catch (err) {
        if (!(err instanceof WordRefused)) throw err;
        refused = err.message;
      }
      await db.query("INSERT INTO word_deliveries (word_id, connection_id, error) VALUES ($1, $2, $3)", [word.id, connection.id, refused]);
    });
  }
  return waiting.length;
}
