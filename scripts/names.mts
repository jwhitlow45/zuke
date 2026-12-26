/**
 * Makes db/names.tsv, how often each reading of a Japanese name is. The file is in the repository, so this only has to
 * run again for newer names. It asks Wikidata, whose data is in the public domain (CC0), for everybody with a name in
 * kana, and takes about 20 minutes, since the answers are big and cut short when they take too long:
 *
 *   npx tsx scripts/names.mts
 *
 * Afterwards, raise NAMES_LOADER in lib/names.ts, or nobody gets the new file.
 *
 * Wikidata writes たなか たろう but 田中太郎. Where the last name ends in kanji is told by JMnedict, which has to know one
 * of the two halves with that reading. Whoever could be divided in two ways is left out, one in a hundred.
 */
import { writeFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { toHiragana } from "../lib/japanese";
import { downloadLatest, entriesIn } from "../lib/jmdictRelease";

const KANJI = /[\p{Script=Han}々〆ヶ]/u, KANA = /^[ぁ-んー]+$/;
type Person = { id: string; name: string; kana: string };

/** Everybody whose number on Wikidata ends in `digits`, in smaller parts where the answer does not arrive whole. */
async function peopleIn(digits: string): Promise<Person[]> {
  const sparql = `SELECT ?p ?name ?kana WHERE { ?p wdt:P1814 ?kana; wdt:P31 wd:Q5; rdfs:label ?name. FILTER(lang(?name) = "ja" && STRENDS(STR(?p), "${digits}")) }`;
  for (let tries = 0; tries < 3; tries++) {
    const res = await fetch("https://query.wikidata.org/sparql", { method: "POST", body: new URLSearchParams({ query: sparql }), headers: { "User-Agent": "name-readings/1.0", Accept: "application/sparql-results+json" }, signal: AbortSignal.timeout(120_000) }).catch(() => null);
    if (res?.status === 429) { await setTimeout(1000 * (Number(res.headers.get("retry-after")) || 60)); continue; }
    const said = res?.ok ? await res.text().catch(() => "") : "";
    // An answer that ran out of time ends in the middle, and says so with nothing but broken JSON.
    if (said.trimEnd().endsWith("}") && !said.includes("TimeoutException")) {
      const { results } = JSON.parse(said) as { results: { bindings: Record<"p" | "name" | "kana", { value: string }>[] } };
      console.log(`${results.bindings.length} people whose number ends in ${digits}`);
      return results.bindings.map((b) => ({ id: b.p.value, name: b.name.value, kana: b.kana.value }));
    }
    break;
  }
  if (digits.length > 3) throw new Error(`Wikidata did not answer for the numbers that end in ${digits}.`);
  const parts: Person[] = [];
  for (const digit of "0123456789") parts.push(...(await peopleIn(digit + digits)));
  return parts;
}

const readings = new Map<string, Set<string>>();
for await (const { kanji, kana } of entriesIn<{ kanji: { text: string }[]; kana: { text: string }[] }>((await downloadLatest("jmnedict-all", console.log)).file)) {
  for (const { text } of kanji) for (const k of kana) readings.set(text, (readings.get(text) ?? new Set()).add(toHiragana(k.text)));
}

/** Whether a name can be read so: its own kana are in the reading, and every kanji has at least one. */
function possible(name: string, kana: string): boolean {
  const runs = name.match(/[\p{Script=Han}々〆ヶ]+|[^\p{Script=Han}々〆ヶ]+/gu) ?? [];
  return new RegExp(`^${runs.map((r) => (KANJI.test(r) ? `.{${[...r].length},}` : toHiragana(r).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("")}$`, "u").test(kana);
}

function divided(name: string, last: string, first: string): [string, string] | null {
  if (name.includes(" ")) { const halves = name.split(" "); return halves.length === 2 ? (halves as [string, string]) : null; }
  const is = (half: string, kana: string) => Number(KANJI.test(half) ? (readings.get(half)?.has(kana) ?? false) : toHiragana(half) === kana);
  const ways = [...name].map((_, i) => i).slice(1).filter((i) => possible(name.slice(0, i), last) && possible(name.slice(i), first)).map((i) => ({ i, sure: is(name.slice(0, i), last) + is(name.slice(i), first) })).sort((a, b) => b.sure - a.sure);
  return ways[0]?.sure && ways[1]?.sure !== ways[0].sure ? [name.slice(0, ways[0].i), name.slice(ways[0].i)] : null;
}

const counts = new Map<string, [last: Map<string, number>, first: Map<string, number>]>(), done = new Set<string>();
for (const digit of "0123456789") for (const { id, name, kana } of await peopleIn(digit)) {
  const [last, first, ...more] = toHiragana(kana.normalize("NFKC")).trim().split(/\s+/);
  if (done.has(id) || !last || !first || more.length || !KANA.test(last + first)) continue;
  const halves = divided(name.normalize("NFKC").replace(/\s*\(.*$/, "").trim(), last, first);
  if (!halves) continue;
  done.add(id);
  halves.forEach((half, which) => {
    if (!KANJI.test(half)) return;
    if (!counts.has(half)) counts.set(half, [new Map(), new Map()]);
    const read = counts.get(half)![which]!, reading = [last, first][which]!;
    read.set(reading, (read.get(reading) ?? 0) + 1);
  });
}

/** Of a single person nobody can tell what is usual, and one in a hundred is as likely a mistake. */
function usual(read: Map<string, number>): string {
  const all = [...read.values()].reduce((sum, n) => sum + n, 0);
  return all < 2 ? "" : [...read].filter(([, n]) => n * 100 >= all).sort(([a, m], [b, n]) => n - m || (a < b ? -1 : 1)).map(([reading, n]) => `${reading} ${n}`).join(" ");
}
const lines = [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, [last, first]]) => [name, usual(last), usual(first)]).filter(([, last, first]) => last || first).map((l) => l.join("\t"));
await writeFile("db/names.tsv", `# How many people on Wikidata (CC0) are called so and read so: the name, its readings as a last name, and as a first name. Made by scripts/names.mts.\n${lines.join("\n")}\n`);
console.log(`${done.size} people, ${lines.length} names`);
