import { query } from "./db";
import type { Ruby } from "./furigana";
import { toHiragana } from "./japanese";
import type { Token } from "./japaneseWords";
import { TITLES } from "./names";

/**
 * Where names in kanji are in a text, and how they are read.
 *
 * IPAdic has few names born after its time, so it takes 陽菜 for ひ and さい, and
 * of those it knows, it has one reading each: 翔 is しょう to it, never かける. So
 * the names are found again here by how many people are called so, and one gets a
 * reading only when nearly everybody called so is read that way, or when the text
 * says how: in its own furigana, in 翔（かける）, or by the full name of somebody known.
 */

export type Line = { line: string; tokens: Token[] };
/** A line of a book with the furigana printed over it. */
export type Printed = { line: string; rubies: Ruby[] };
/** `last` is a family name, `first` a given name, and `somebody` either of them. */
type Role = "last" | "first" | "somebody" | "place" | "town";
/** `role` is null for a word that may be somebody all the same, and for a piece of a name that is on no list. `reading` is null when it is not certain enough, and `readings` are the likeliest then, best first. */
export type NameHere = { start: number; end: number; role: Role | null; reading: string | null; readings: string[] };

type Way = { reading: string; last: number; first: number; longer: number };
/** What the dictionaries know about a spelling. `words` are its readings as a word that is no name. */
type Known = { ways: Way[]; last: number; first: number; longer: number; words: string[]; common: boolean };

/** Kanji in a row, with the ノ of 一ノ瀬 and the ヶ of 城ヶ崎. */
const RUN = /[\p{Script=Han}々〆]+(?:[ノヶケ][\p{Script=Han}々〆]+)*/gu;
const LONGEST = 8;
/** Kanji in longer rows are Chinese, or a list. */
const LONGEST_RUN = 24;
/** A long novel in one piece has a tenth of this. What comes after so many gets no reading where it may be a name. */
const MOST_SPELLINGS = 200_000;
const TITLE = new RegExp(`^(?:${[...TITLES].sort((a, b) => b.length - a.length).join("|")})`);
/** What a place is, at the end of its name, and how that is read. */
const TOWN = /[県市区町村郡駅]$/u, TOWN_READ = /(けん|し|く|まち|ちょう|むら|そん|ぐん|えき)$/;
/** The end of a first name, which IPAdic knows by itself: the 太郎 of 宝太郎. */
const TAIL = /^(.郎|之.|.衛門|兵衛)$/u;
/** One kanji beside a name that belongs to no name. */
const BESIDE = /^[間右左昨今屋元旧新故現同某前全中亡父母兄姉弟妹夫妻娘嫁孫祖叔伯姪甥子親友隣家氏達派組邸宅系君様殿社軍隊戦城寺駅市区町村県府都州国島山川湖港型流版案法座線式側方店館]$/u;

/** Everyday words that kuromoji takes for somebody wherever they stand. */
const THINGS_FIRST = /^[夏秋金]$/u;

/** How sure a reading has to be: of so many people called so, this share is read the same way. */
const SURE = 0.83;
/** Being listed in JMnedict at all, which has many readings nobody uses. */
const LISTED = 0.15;
/** kuromoji's own reading counts for more than one person, and not for two. */
const HEARD = 1.5;
/** It knows places far better, which seldom share a spelling with another as known. */
const HEARD_PLACE = 5;
/** For all the readings that no list has. It is as much as leaves a name uncertain that only kuromoji knows. */
const OTHERS = 0.33;

/** ぢ and づ sound like じ and ず, and names have them either way. */
const sound = (kana: string) => toHiragana(kana).replaceAll("ぢ", "じ").replaceAll("づ", "ず");

/** `asWords` are spellings to look up as words even where no name is written so. */
async function knownAs(spellings: Set<string>, asWords: Iterable<string>): Promise<Map<string, Known>> {
  const known = new Map<string, Known>();
  if (spellings.size === 0) return known;
  const at = (spelling: string) => { let k = known.get(spelling); if (!k) known.set(spelling, k = { ways: [], last: 0, first: 0, longer: 0, words: [], common: false }); return k; };
  // A name has five readings or so, and thousands of rows take longer to arrive than to find.
  const names = await query<{ name: string; ways: [reading: string, last: number, first: number, longer: number][] }>("SELECT name, json_agg(json_build_array(reading, people - given, given, longer)) AS ways FROM dictionary_names WHERE name = ANY($1::text[]) GROUP BY name", [[...spellings]]);
  for (const { name, ways } of names) {
    const k = at(name);
    for (const [reading, last, first, longer] of ways) { k.ways.push({ reading, last, first, longer }); k.last += last; k.first += first; k.longer += longer; }
  }
  // Most of what is in a text is no name, and the words are the slower half.
  const words = await query<{ term: string; kana: string[]; common: boolean }>("SELECT t.term, e.common, e.data->'kana' AS kana FROM dictionary_terms t JOIN dictionary_entries e ON e.id = t.entry_id WHERE t.term = ANY($1::text[])", [[...new Set([...known.keys(), ...asWords])]]);
  for (const { term, kana, common } of words) { const k = at(term); k.words.push(...kana.map(toHiragana)); k.common ||= common; }
  return known;
}

/** The readings of a name that one in ten or more have, the likeliest first, and how likely that one is. `own` is what kuromoji says. */
function likeliest(known: Pick<Known, "ways"> | undefined, role: Role, own: string | null): { readings: string[]; share: number } {
  const weights = new Map<string, { reading: string; weight: number }>();
  const add = (reading: string, weight: number) => { const key = sound(reading), w = weights.get(key); if (w) w.weight += weight; else weights.set(key, { reading, weight }); };
  for (const { reading, last, first, longer } of known?.ways ?? []) add(reading, LISTED + (role === "place" ? longer + (last + first) / 10 : role === "last" ? last : role === "first" ? first : last + first));
  if (own) add(own, role === "place" ? HEARD_PLACE : HEARD);
  const all = [...weights.values()].sort((a, b) => b.weight - a.weight), top = all[0]?.weight ?? 0;
  // Of many readings that nobody is known to have, any would be a guess. Of two, both can be said.
  const likely = all.filter((w) => all.length <= 2 || (top >= 1 && w.weight >= Math.max(1, top / 10)));
  return { readings: likely.slice(0, 3).map((w) => w.reading), share: all.length ? top / (all.reduce((sum, w) => sum + w.weight, 0) + OTHERS) : 0 };
}

type Piece = { line: number; start: number; end: number; role: Role | null };

/**
 * What a piece adds to the cost of a division. The cheapest division is taken.
 * These come from dividing sentences with the names of thousands of people, places, and
 * characters whose readings are known, next to 6,000 without that had to stay as they were.
 */
const COST = {
  /** A name on the lists, and what each tenfold of people called so takes off again. */
  listed: 2, often: 0.4,
  /** People have it, but only as the other half of a full name. */
  otherHalf: 3.5,
  /** A name that is a word as well. */
  alsoWord: 0.25,
  /** A name put together from longer words or a number, that nobody known is called: the lists have 平和公園 and 三百人 too. */
  together: 1.5,
  /** Two last names in a row, or two first names. */
  twice: 2,
  /** 小山市 */
  town: 0.5,
  /** A word left as kuromoji has it, one it only guessed at, and the 三 or 目 of a number. */
  word: 1.25, guessed: 3.5, suffix: 0.75,
  /** A word right after a name, and a name right after a single kanji: more often the name was cut in the wrong place. */
  wordAfter: 0.5, afterOne: 1.25,
};
/** What speaks for a name, and is taken off the cost. */
const SIGN = {
  /** kuromoji says it is one. For a single kanji that means little. */
  heard: 1,
  /** A first name after a last name. */
  pair: 1,
  /** It is a name elsewhere in the text. */
  seen: 1,
  /** さん follows, or it stands in brackets where captions say who speaks. A common word has a title more often: お客さん. */
  titled: 0.5, titledRare: 2,
};
/** So many people make a name of what is a word too, and of a common word only so many first names: 陽子 is a proton, and far more often somebody. */
const MANY = 50, VERY_MANY = 200;
/** So many have a single kanji as their last name when the kanji after it are a first name. Without this, 裕太郎 is 太郎 of the family 裕. */
const ONE_KANJI = 80;

const rarity = (people: number, all: number) => (people ? COST.listed - COST.often * Math.log10(1 + people) : all ? COST.otherHalf : COST.listed);
/** The 米 of 米国 is a place to kuromoji, and read as one it is no rice. A town of one kanji is read the same as a word. */
const isName = (t: Token) => t.detail === "固有名詞" && t.kind !== "組織" && !(t.kind === "地域" && t.surface.length === 1);
/** What stands for somebody or something, but never is a name. */
const EMPTY = ["非自立", "代名詞"];

function wordCost(token: Token): number {
  if (!token.known) return COST.guessed;
  return token.detail === "数" || token.detail === "接尾" || token.pos === "接頭詞" ? COST.suffix : COST.word;
}

/** The cheapest way to divide a run of kanji into names and words. `called` are the names that the text has elsewhere. */
function divide({ line, tokens }: Line, number: number, { from, to, titled, speaks }: Run, known: Map<string, Known>, called: ReadonlySet<string>): Piece[] {
  const inside = tokens.filter((t) => t.end > from && t.start < to);
  const only = inside.length === 1 && inside[0]!.start === from ? inside[0]! : null;
  const edges = new Set([from, to, ...inside.flatMap((t) => [t.start, t.end])]);
  // A run that ends in the middle of a word, as before the く of 伏黒くん, ends one only where a title shows it.
  const cut = inside.at(-1)!.end > to && !titled;
  // Most are one word that nobody is called.
  if (only && (cut || !(titled || speaks || isName(only) || called.has(line.slice(from, to).normalize("NFKC"))))) return [{ line: number, start: from, end: to, role: null }];
  if (inside[0]!.start < from) edges.delete(from);
  /** Where a number ends that counts something. */
  const counts = new Set(inside.flatMap((t, i) => (t.detail === "数" && inside[i + 1]?.detail === "接尾" ? [t.end] : [])));
  type Kind = Role | "suffix" | "one" | "word" | "";
  /** The cheapest way to get to each place, by what the last piece was. */
  const best = new Map<number, Map<Kind, { cost: number; pieces: Piece[] }>>([[from, new Map([["", { cost: 0, pieces: [] }]])]]);
  const reach = (at: number, kind: Kind, cost: number, pieces: Piece[]) => {
    let here = best.get(at);
    if (!here) best.set(at, here = new Map());
    if (cost < (here.get(kind)?.cost ?? Infinity)) here.set(kind, { cost, pieces });
  };
  for (let start = from; start < to; start++) {
    const ways = best.get(start);
    if (!ways) continue;
    const token = inside.find((t) => t.start <= start && start < t.end)!, before = tokens[tokens.indexOf(token) - 1];
    for (const [last, { cost, pieces }] of ways) {
      const named = last === "last" || last === "first";
      const go = (end: number, role: Role | null, kind: Kind, more: number) => reach(end, kind, cost + more, [...pieces, { line: number, start, end, role }]);
      const suffix = token.detail === "接尾" || token.detail === "数";
      if ((token.start === start || start === from) && !isName(token)) go(Math.min(token.end, to), null, suffix ? "suffix" : token.surface.length === 1 ? "one" : "word", wordCost(token) + (named && !suffix ? COST.wordAfter : 0));
      // The 杯 of 三杯 starts no name, and neither does the 屋 of 散髪屋さん. The 風 of 山田風太郎 does.
      if (token.start === start && before?.end === start && (before.detail === "数" || (token.detail === "接尾" && start !== from && last !== "last"))) continue;
      for (let end = start + 1; end <= Math.min(to, start + LONGEST); end++) {
        if ((only && !(edges.has(start) && edges.has(end))) || (cut && end === to)) continue;
        const spelling = line.slice(start, end).normalize("NFKC"), k = known.get(spelling);
        const whole = token.start === start && token.end === end ? token : null, name = whole !== null && isName(whole), seen = called.has(spelling);
        if (!k?.ways.length && !name && !seen) continue;
        if (last !== "last" && token.start === start && EMPTY.includes(token.detail)) continue;
        const people = (k?.last ?? 0) + (k?.first ?? 0);
        // 高等専門学校 is on the lists too.
        if (!whole && !seen && !titled && k?.words.length && people === 0) continue;
        // 木村博士 is a doctor, 伊藤教授 a professor, and 戦争中 not somebody called 中.
        if (whole && !name && !titled && !seen && k?.common && end - start > 1 && (people < 5 || spelling === "博士")) continue;
        if (whole && token.detail === "接尾" && BESIDE.test(spelling)) continue;
        // Only the end of 物 is in the run of 買い物袋.
        if (token.start < from && start === from && !titled) continue;
        // 一人 is no name, and neither is the 今出 of 今出たところ.
        if (!whole && last !== "last" && ((k?.common && (!titled || token.detail === "数")) || (!titled && token.start === start && token.detail === "副詞可能"))) continue;
        if (before?.end === start && ((!whole && before.pos === "接頭詞") || /^[ごお御]$/.test(before.surface))) continue;
        if (counts.has(end)) continue;
        const shown = end === to && (titled || (speaks && !whole));
        // A word that kuromoji read whole is one, until something says it is a name.
        if (whole && !name && !shown && last !== "last" && !seen) continue;
        const more = (k?.words.length && !name ? COST.alsoWord : 0) + (!whole && !seen && people === 0 && inside.some((t) => t.start < end && t.end > start && (t.kind === "助数詞" || (t.end - t.start > 1 && !isName(t)))) ? COST.together : 0) + (last === "one" ? COST.afterOne : 0)
          - (shown ? SIGN.titled + (k?.common ? 0 : SIGN.titledRare) : 0) - (seen ? SIGN.seen : 0) - (name && end - start > 1 ? SIGN.heard : 0);
        go(end, "last", "last", rarity(k?.last ?? 0, people) + more + (named ? COST.twice : 0));
        go(end, "first", "first", rarity(k?.first ?? 0, people) + more + (last === "last" ? -SIGN.pair : named ? COST.twice : 0));
        if (whole ? whole.kind === "地域" || (name && whole.kind === "一般") : !k?.words.length && k?.longer) go(end, "place", "place", rarity(k?.longer ?? 0, 0) + more);
        // 小山市 is only ever おやまし, however 小山 is read.
        if (end - start > 2 && TOWN.test(spelling) && k?.ways.length && !k.words.length && inside.some((t) => t.start === end - 1 && t.end === end && t.detail === "接尾")) go(end, "town", "place", COST.town);
      }
    }
  }
  return [...(best.get(to)?.values() ?? [])].sort((a, b) => a.cost - b.cost)[0]?.pieces ?? [];
}

/** 翔（かける）, and 竈門 炭治郎（かまど たんじろう）. Only from the first kanji of a row on, or a long row would be tried from each of them. */
const SPELLED_OUT = /(?<![\p{Script=Han}々〆ノヶケ])([\p{Script=Han}々〆ノヶケ]+)(?:[ 　]([\p{Script=Han}々〆ノヶケ]+))?[（(《]([\p{Script=Hiragana}\p{Script=Katakana}ー]+)(?:[ 　・]([\p{Script=Hiragana}\p{Script=Katakana}ー]+))?[）)》]/gu;

/** Every reading that the text gives itself to one of its spellings. */
function spelledOut(text: Line[], printed: Printed[], spellings: ReadonlySet<string>): Map<string, string[]> {
  const said = new Map<string, string[]>();
  const add = (written: string, kana: string) => {
    const spelling = written.normalize("NFKC"), readings = said.get(spelling), reading = toHiragana(kana);
    if (!spellings.has(spelling)) return;
    if (!readings) said.set(spelling, [reading]);
    else if (!readings.some((r) => sound(r) === sound(reading))) readings.push(reading);
  };
  for (const { line } of text) {
    for (const [, one, two, first, second] of line.matchAll(SPELLED_OUT)) {
      if (Boolean(two) !== Boolean(second)) continue;
      add(one!, first!);
      if (two) add(two, second!);
    }
  }
  for (const { line, rubies } of printed) {
    for (let i = 0, next; i < rubies.length; i = next) {
      for (next = i + 1; next < rubies.length && rubies[next]![0] === rubies[next - 1]![0] + rubies[next - 1]![1];) next++;
      const row = rubies.slice(i, next);
      // Often each kanji of a name has its own, and often the last name and the first name have one each.
      if (row.length > 1) for (const [at, length, kana] of row) if (length > 1) add(line.slice(at, at + length), kana);
      const [first, last] = [row[0]!, row.at(-1)!];
      if (last[0] + last[1] - first[0] <= LONGEST) add(line.slice(first[0], last[0] + last[1]), row.map(([, , kana]) => kana).join(""));
    }
  }
  return said;
}

/** Kanji in a row, and whether somebody's title follows. */
type Run = { from: number; to: number; titled: boolean; /** In brackets, where captions say who speaks: (斑目 穣). */ speaks: boolean };
const runsIn = (text: Line[]): Run[][] => text.map(({ line, tokens }) => (tokens.length ? [...line.matchAll(RUN)].flatMap((m): Run[] => {
  const from = m.index, end = from + m[0].length;
  if (end - from > LONGEST_RUN || !tokens.some((t) => t.start < end && t.end > from)) return [];
  // The 先生 of 山田先生 is in the same row.
  const last = tokens.find((t) => t.start > from && t.end === end && TITLES.has(t.surface));
  // 今君は and 昨日君と are about you.
  const title = last && !(last.surface === "君" && ["副詞可能", "代名詞"].includes(tokens[tokens.indexOf(last) - 1]!.detail)) ? last : undefined;
  // Not the さん of 奥さん, which is one word, and nobody is called お月様.
  const word = tokens.find((t) => t.start < end && t.end > end);
  return [{ from, to: title?.start ?? end, titled: !/[おご御]/.test(line[from - 1] ?? "") && (title !== undefined || (TITLE.test(line.slice(end)) && word?.pos !== "名詞")), speaks: /[(（]/.test(line[from - 1] ?? "") && /[)）\s]/.test(line[end] ?? "") }];
}) : []));

function spellingsIn(text: Line[], runs: Run[][]): Set<string> {
  const spellings = new Set<string>();
  text.forEach(({ line, tokens }, i) => {
    for (const { from, to } of spellings.size < MOST_SPELLINGS ? runs[i]! : []) {
      const [first, second] = tokens.filter((t) => t.end > from && t.start < to), add = (start: number, end: number) => spellings.add(line.slice(start, end).normalize("NFKC"));
      if (!second && first!.start === from) add(from, to);
      else for (let start = from; start < to; start++) for (let end = start + 1; end <= Math.min(to, start + LONGEST); end++) add(start, end);
    }
  });
  return spellings;
}

/** Goes through lines and lets other requests in between, since a long text keeps the server at it for a second or two. */
export async function inTurns<T, R>(lines: T[], length: (line: T) => number, what: (line: T, index: number) => R | Promise<R>): Promise<R[]> {
  const all: R[] = [];
  let letters = 0;
  for (const [i, line] of lines.entries()) {
    // About as many as 25 lines of a film have.
    if (letters > 500) { await new Promise(setImmediate); letters = 0; }
    all.push(await what(line, i));
    letters += length(line);
  }
  return all;
}

/** `printed` are the lines of the same book that have furigana, up to this text, since a name has it where it comes first. */
export async function namesIn(text: Line[], printed: Printed[] = []): Promise<NameHere[][]> {
  const runs = runsIn(text), spellings = spellingsIn(text, runs), given = spelledOut(text, printed, spellings), known = await knownAs(spellings, given.keys());
  /** Null where the text gives two readings, which are two people. */
  const said = new Map<string, string | null>();
  for (const [spelling, all] of given) {
    // Books have kana over many words too.
    const readings = all.filter((r) => !known.get(spelling)?.words.some((w) => sound(w) === sound(r)));
    if (readings[0]) said.set(spelling, readings[1] ? null : readings[0]);
  }
  return namesAmong(text, runs, known, said);
}

/** How a name is read. `sure` when nearly everybody called so is read that way. Otherwise these are the likeliest, best first. */
export type Read = { readings: string[]; sure: boolean };

/** Whether it takes a look at the lists to tell if the word at `tap` is somebody. Most words are plainly not. */
export function maybeSomebody(line: string, tokens: Token[], tap: number): boolean {
  const run = runsIn([{ line, tokens }])[0]!.find((r) => r.from <= tap && tap < r.to);
  if (!run) return false;
  const inside = tokens.filter((t) => t.end > run.from && t.start < run.to);
  return run.titled || inside.some((t) => isName(t) || !t.known) || (inside.length > 1 && inside.some((t) => t.surface.length === 1 && t.pos === "名詞" && !["接尾", "数", "非自立", "代名詞"].includes(t.detail)));
}

/** The name around a tap. `pieces` when kuromoji took it apart, as 一之瀬 into 一, 之, and 瀬, and `word` when it is more likely a word after all. */
export async function nameAround(line: string, tokens: Token[], tap: number): Promise<{ start: number; end: number; pieces: boolean; word: boolean; read: Read | null } | null> {
  const [names] = await namesIn([{ line, tokens }]), name = names!.find((n) => n.start <= tap && tap < n.end);
  if (!name || (!name.role && !name.readings.length)) return null;
  const { start, end, role, reading, readings } = name;
  return { start, end, pieces: !tokens.some((t) => t.start === start && t.end === end), word: !role, read: readings.length ? { readings: reading ? [reading] : readings, sure: reading !== null } : null };
}

async function namesAmong(text: Line[], runs: Run[][], known: Map<string, Known>, said: Map<string, string | null>): Promise<NameHere[][]> {
  // What is called さん once, or has a last name before it, is a name in the rest of the text too.
  // A word with an unusual reading, such as 宇宙（そら）, has it only there.
  const called = new Set([...said.keys()].filter((name) => !known.get(name)?.words.length));
  const letters = ({ line }: Line) => line.length;
  const spelling = (p: Piece) => text[p.line]!.line.slice(p.start, p.end).normalize("NFKC");
  const couple = (a: Piece | undefined, b: Piece | undefined) => {
    if (a?.role !== "last" || b?.role !== "first") return false;
    const k = known.get(spelling(a));
    return a.end - a.start > 1 || (k !== undefined && k.last >= ONE_KANJI && k.last > k.first);
  };
  const paired = (pieces: Piece[], n: number) => couple(pieces[n], pieces[n + 1]) || couple(pieces[n - 1], pieces[n]);

  const found = await inTurns(text, letters, (line, i) => runs[i]!.map((run) => divide(line, i, run, known, called)));
  /** Which half of a full name each is, and null for one that is both. */
  const roles = new Map<string, Role | null>();
  /** By their first letter. */
  const fresh = new Map<string, Set<string>>();
  found.forEach((line, i) => line.forEach((pieces, r) => pieces.forEach((p, n) => {
    if (!p.role) return;
    const name = spelling(p), pair = paired(pieces, n);
    if (pair) { const role = roles.get(name); roles.set(name, role === undefined || role === p.role ? p.role : null); }
    if (called.has(name) || !(pair || (p.end === runs[i]![r]!.to && runs[i]![r]!.titled))) return;
    called.add(name);
    fresh.set(name[0]!, (fresh.get(name[0]!) ?? new Set()).add(name));
  })));
  await inTurns(text, letters, (line, i) => runs[i]!.forEach((run, r) => {
    for (let at = run.from; at < run.to; at++) for (const name of fresh.get(line.line[at]!) ?? []) if (line.line.startsWith(name, at)) { found[i]![r] = divide(line, i, run, known, called); return; }
  }));

  // The full name of somebody known says how both halves are read, there and in the rest of the text.
  for (const pieces of found.flat()) pieces.forEach((p, n) => {
    if (!couple(p, pieces[n + 1])) return;
    const [last, first] = [spelling(p), spelling(pieces[n + 1]!)], whole = known.get(last + first)?.ways;
    if (whole?.length !== 1) return;
    const [halves, another] = (known.get(last)?.ways ?? []).flatMap((a) => (known.get(first)?.ways ?? []).filter((b) => sound(a.reading + b.reading) === sound(whole[0]!.reading)).map((b) => [a.reading, b.reading] as const));
    if (!halves || another) return;
    [last, first].forEach((name, half) => {
      const reading = halves[half]!, one = said.get(name);
      said.set(name, one === undefined || (one && sound(one) === sound(reading)) ? reading : null);
    });
  });

  return inTurns(text, letters, (_, i) => found[i]!.flatMap((pieces, r) => {
    const { tokens } = text[i]!, { titled } = runs[i]![r]!;
    const broken = pieces.map((_, n) => pieces.length > 1 && isBroken(text[i]!, pieces, n, titled, known, couple));
    return pieces.flatMap((p, n): NameHere[] => {
      const { start, end } = p, name = spelling(p), given = said.get(name), k = known.get(name);
      const token = tokens.find((t) => t.start === start && t.end === end);
      const is = (role: Role | null, reading: string | null, readings: string[]): NameHere[] => [{ start, end, role, reading, readings }];
      if (!p.role) {
        // The 三 of 優三 counts nothing.
        if (token?.detail === "数" ? pieces[n - 1]?.role && pieces[n - 1]!.role !== "place" && !pieces[n + 1] : broken[n]) return is(null, null, []);
        // Somebody in this text has the name of a thing, or far more people do than ever speak of that thing.
        const next = pieces[n + 1], people = k ? k.last + k.first : 0;
        const somebody = k && token?.pos === "名詞" && !["接尾", "数", "副詞可能", ...EMPTY].includes(token.detail) && (called.has(name) || (people >= MANY && !k.common) || (end - start > 1 && k.first >= VERY_MANY) || (people > 1 && titled && !next) || (k.last > 0 && next?.role === "first"));
        const { readings } = likeliest(k, "somebody", null);
        return somebody && sound(readings[0] ?? "") !== sound(token!.reading) ? is(null, null, readings) : [];
      }
      if (p.role === "town") {
        const { readings, share } = likeliest(k, "place", null), kind = TOWN_READ.exec(readings[0]!)?.[0];
        if (!kind || readings.length > 1 || share === 0) return is(null, null, []);
        return [{ start, end: end - 1, role: "place", reading: readings[0]!.slice(0, -kind.length), readings }, { start: end - 1, end, role: "place", reading: kind, readings: [kind] }];
      }
      const role = p.role === "place" || paired(pieces, n) ? p.role : roles.get(name) ?? "somebody";
      if (THINGS_FIRST.test(name) && !titled && !called.has(name)) return [];
      const own = token && isName(token) ? toHiragana(token.reading) : null;
      if (given) return is(role, given, [given]);
      // 神戸 is the city, unless it is somebody.
      if (own && token!.kind !== "人名" && role !== "last" && role !== "first" && k?.words.some((w) => sound(w) === sound(own))) return is(role, own, [own]);
      const { readings, share } = likeliest(k, role, own);
      return is(role, share >= SURE && !broken[n] && given !== null ? readings[0]! : null, readings);
    });
  }));
}

/** Whether a piece is what is left of a name that is on no list: one kanji beside another, or beside a name. */
function isBroken({ line, tokens }: Line, pieces: Piece[], n: number, titled: boolean, known: Map<string, Known>, couple: (a: Piece, b: Piece) => boolean): boolean {
  const one = (p: Piece) => p.end - p.start === 1, kanji = (p: Piece) => line.slice(p.start, p.end);
  const tokenAt = (p: Piece) => tokens.findIndex((t) => t.start === p.start && t.end === p.end);
  // A verb, a number, or a word such as 今 is itself wherever it stands.
  const canBePart = (p: Piece) => {
    const at = tokenAt(p), t = tokens[at];
    if (p.role) return true;
    if (!t || (t.pos !== "名詞" && t.pos !== "接頭詞") || ["数", ...EMPTY].includes(t.detail)) return false;
    return t.detail === "接尾" ? !["数", "接尾"].includes(tokens[at - 1]?.detail ?? "") : t.detail !== "副詞可能";
  };
  return [n - 1, n].some((m) => {
    const a = pieces[m], b = pieces[m + 1];
    if (!a || !b || couple(a, b)) return false;
    if (one(a) && TAIL.test(kanji(b)) && !BESIDE.test(kanji(a))) return true;
    if (!canBePart(a) || !canBePart(b)) return false;
    if (one(a) && one(b)) {
      const both = known.get(kanji(a) + kanji(b));
      return Boolean(a.role || b.role || titled || (both?.ways.length && !both.words.length));
    }
    return (one(a) && b.role !== null && b.role !== "place" && !BESIDE.test(kanji(a))) || (one(b) && a.role !== null && !BESIDE.test(kanji(b)) && tokens[tokenAt(b)]?.detail !== "接尾");
  });
}
