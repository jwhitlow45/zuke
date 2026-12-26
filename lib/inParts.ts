/** Sends a file as a player asks for it. Safari plays nothing it cannot ask for in parts. */
export function inParts(file: Buffer, about: Record<string, string>, range: string | null): Response {
  const headers = { ...about, "Accept-Ranges": "bytes" };
  const asked = /^bytes=(\d*)-(\d*)$/.exec(range ?? "");
  if (!asked || (!asked[1] && !asked[2])) return new Response(new Uint8Array(file), { headers });
  const from = asked[1] ? Number(asked[1]) : Math.max(0, file.length - Number(asked[2]));
  const to = Math.min(asked[1] && asked[2] ? Number(asked[2]) : Infinity, file.length - 1);
  if (from > to) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.length}` } });
  return new Response(new Uint8Array(file.subarray(from, to + 1)), { status: 206, headers: { ...headers, "Content-Range": `bytes ${from}-${to}/${file.length}` } });
}
