import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";

/** Where Zuke gets JMdict and JMnedict: jmdict-simplified, which turns both into JSON every week. */
const RELEASE = "https://api.github.com/repos/scriptin/jmdict-simplified/releases/latest";

type Release = { tag_name: string; assets?: { name: string; browser_download_url: string }[] };

export async function latestRelease(): Promise<Release> {
  const res = await fetch(RELEASE, { headers: { "User-Agent": "Zuke" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Looking for the latest dictionary failed with status ${res.status}.`);
  return (await res.json()) as Release;
}

/** The newest file whose name starts with `kind`, all of it, and which release it is from. */
export async function downloadLatest(kind: "jmdict-eng" | "jmnedict-all", log: (message: string) => void): Promise<{ version: string; file: Buffer }> {
  const release = await latestRelease();
  const asset = release.assets?.find((a) => a.name.startsWith(`${kind}-`) && /^-\d.*\.json\.tgz$/.test(a.name.slice(kind.length)));
  if (!asset) throw new Error(`The download of ${kind} could not be found.`);
  log(`downloading ${kind} ${release.tag_name}`);
  const res = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new Error(`The download of ${kind} failed with status ${res.status}.`);
  // All 12 MB of it before the database is involved, or a slow download holds one
  // of its few connections, and one that drops is an error nobody is waiting for.
  return { version: release.tag_name, file: Buffer.from(await res.arrayBuffer()) };
}

/**
 * The entries of such a file, which has one on each line. Parsing all 118 MB at once
 * would need several times that in memory, which a small home server may not have.
 */
export async function* entriesIn<T>(file: Buffer): AsyncGenerator<T> {
  const read = (line: string) => (line.startsWith('{"id":')
    // Cut at the last brace, because what follows an entry is a comma, or on the
    // final line the bracket that closes the whole list.
    ? [JSON.parse(line.slice(0, line.lastIndexOf("}") + 1)) as T] : []);
  let rest = "";
  // Not readline, which says nothing when the file turns out to be cut short.
  for await (const text of Readable.from([file]).pipe(createGunzip()).setEncoding("utf8") as AsyncIterable<string>) {
    const lines = (rest + text).split("\n");
    rest = lines.pop()!;
    for (const line of lines) yield* read(line);
  }
  yield* read(rest);
}
