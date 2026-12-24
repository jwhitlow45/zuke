import { readFile } from "node:fs/promises";
import path from "node:path";

/** The accents in db/pitch.tsv, by JMdict's number for the word and then by reading. scripts/pitch.mts makes that file and says where they come from. */
export async function loadPitch(): Promise<Map<number, Record<string, number>>> {
  const words = new Map<number, Record<string, number>>();
  for (const line of (await readFile(path.join(process.cwd(), "db", "pitch.tsv"), "utf8")).split("\n")) {
    const [id, reading, fall] = line.split("\t");
    if (line.startsWith("#") || !reading || !fall) continue;
    words.set(Number(id), { ...words.get(Number(id)), [reading]: Number(fall) });
  }
  return words;
}
