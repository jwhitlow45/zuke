import { once } from "node:events";
import { Readable } from "node:stream";
import type { Connection, PoolClient, Submittable } from "pg";

/**
 * Postgres's COPY, the fastest and most exact way to get whole tables out and
 * in. node-postgres leaves it to others, and this is the little of it Zuke needs.
 * Rows are text, one to a line, whatever is in them.
 */

/** Part of every connection, but missing from its types. */
type Wire = Connection & { sendCopyFromChunk(chunk: Buffer): void; endCopyFrom(): void; sendCopyFail(why: string): void };
/** What node-postgres calls on whatever is being asked. */
type Asking = Submittable & { handleCommandComplete(): void; handleReadyForQuery(): void; handleError(err: Error): void };

const asking = (sql: string, on: { end: () => void; error: (err: Error) => void }) =>
  ({ submit: (wire: Connection) => wire.query(sql), handleCommandComplete() {}, handleReadyForQuery: on.end, handleError: on.error }) satisfies Asking;

/** The rows of `COPY ... TO STDOUT`, each as it comes. Postgres is held back while nobody reads them. */
export function copyOut(client: PoolClient, sql: string): Readable {
  let socket: Connection["stream"] | undefined;
  const rows = new Readable({
    objectMode: true,
    read: () => void socket?.resume(),
    // Whatever is still on its way has to be let through, or the connection could never be used again.
    destroy: (err, done) => { socket?.resume(); done(err); },
  });
  client.query({
    ...asking(sql, { end: () => rows.push(null), error: (err) => rows.destroy(err) }),
    handleCopyData({ chunk }: { chunk: Buffer }, wire: Connection) {
      socket = wire.stream;
      // Copied, because node-postgres writes the next rows over it.
      if (!rows.destroyed && !rows.push(Buffer.from(chunk))) socket.pause();
    },
  });
  return rows;
}

/** Feeds rows to `COPY ... FROM STDIN`. */
export async function copyIn(client: PoolClient, sql: string, rows: AsyncIterable<Buffer>): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const over = new AbortController();
  /** Why the rows ended early, which says more than Postgres hearing that they did. */
  let broken: unknown;
  const send = async (wire: Wire) => {
    for await (const chunk of rows) {
      // Postgres refused a row and stopped listening.
      if (over.signal.aborted) return;
      wire.sendCopyFromChunk(chunk);
      if (wire.stream.writableNeedDrain) await once(wire.stream, "drain", { signal: over.signal });
    }
    wire.endCopyFrom();
  };
  client.query({
    ...asking(sql, { end: resolve, error: (err) => { over.abort(); reject(broken ?? err); } }),
    handleCopyInResponse(wire: Wire) {
      send(wire).catch((err: unknown) => {
        if (over.signal.aborted) return;
        broken = err;
        wire.sendCopyFail("The rows ended early.");
      });
    },
  });
  return promise;
}
