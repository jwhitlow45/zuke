/** What the address says after its question mark. A parameter given twice arrives as a list, and then the first one counts. */
export async function readParams(search: Promise<Record<string, string | string[] | undefined>>): Promise<Record<string, string | undefined>> {
  // Postgres refuses the null character, which an address can carry.
  return Object.fromEntries(Object.entries(await search).map(([key, value]) => [key, (Array.isArray(value) ? value[0] : value)?.replaceAll("\0", "")]));
}
