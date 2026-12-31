import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool, type PoolClient, type QueryResultRow } from "pg";

/**
 * Postgres access, shared by the web server and the worker.
 *
 * There is no in-memory fallback. Everything here belongs to an account, and
 * accounts live in the database, so without one there is nothing to show.
 */

// Cached on globalThis so Next's dev-mode module reloading does not leak pools.
const cache = globalThis as unknown as { zukePool?: Pool; zukeReady?: Promise<void> };

export class DatabaseUnavailable extends Error {}

export function pool(): Pool {
  const url = process.env.DATABASE_URL ?? (process.env.NODE_ENV === "production" ? undefined : "postgres://zuke:zuke@localhost:5433/zuke");
  if (!url) throw new DatabaseUnavailable("DATABASE_URL is not set.");
  if (!cache.zukePool) {
    cache.zukePool = new Pool({
      connectionString: url, max: 8, connectionTimeoutMillis: 5000,
      // Long enough that whoever looks around finds them open. Making one takes longer than most queries do.
      idleTimeoutMillis: 10 * 60_000,
      // Postgres compiles queries it expects to be slow, which takes longer than any of these do.
      onConnect: (client) => client.query("SET jit = off"),
    });
    // Without a listener, an idle client dropped by a postgres restart is an
    // unhandled error event, which kills the process.
    cache.zukePool.on("error", (err) => console.error("postgres:", err.message));
    // The pool listens only while a client is idle. One in the middle of a
    // transaction needs its own, and then the query itself reports the failure.
    cache.zukePool.on("connect", (client) => client.on("error", () => {}));
  }
  return cache.zukePool;
}

/** Safe to run again at any time. Restoring a backup runs it too, so that a step that changes data also reaches what an older backup held. */
export const schema = () => readFile(path.join(process.cwd(), "db", "schema.sql"), "utf8");
/** Whoever applies the schema holds this. */
export const SCHEMA_LOCK = 7285001;

async function applySchema() {
  const sql = await schema();
  const client = await pool().connect();
  try {
    // The web server and the worker boot together. Concurrent CREATE TABLE IF
    // NOT EXISTS can still collide, so they take turns.
    await client.query("SELECT pg_advisory_lock($1)", [SCHEMA_LOCK]);
    await client.query(sql);
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [SCHEMA_LOCK]).catch(() => {});
    client.release();
  }
}

export function ready(): Promise<void> {
  cache.zukeReady ??= applySchema().catch((err) => {
    // Not memoized on failure, so the next request tries again once postgres is up.
    cache.zukeReady = undefined;
    throw err instanceof DatabaseUnavailable ? err : new DatabaseUnavailable(err?.message || "Postgres is unreachable.");
  });
  return cache.zukeReady;
}

export type Queryable = Pick<PoolClient, "query">;

/** Postgres can also go away later on. That is told apart from a query that fails, so whoever asked hears the database is down. */
async function connect(): Promise<PoolClient> {
  await ready();
  return pool().connect().catch((err) => {
    throw new DatabaseUnavailable(err?.message || "Postgres is unreachable.");
  });
}

export async function query<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = await connect();
  try {
    return (await client.query<T>(sql, params)).rows;
  } finally {
    client.release();
  }
}

export async function one<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T | null> {
  return (await query<T>(sql, params))[0] ?? null;
}

export async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
