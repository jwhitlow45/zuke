import type { Token } from "./japaneseWords";
import learned from "./japaneseChoice.json";

/** Pairs of the same kind that the sentences below have too few of. */
const KNOWN: [number, string, number][] = [
  // 四月一日 is ついたち, a date, and one day いちにち.
  ...["月", "一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"].map((m): [number, string, number] => [1576260, `P名詞/${m}`, 2225040]),
  // An animal's 角 is つの, not かど, a corner, or かく, an angle.
  ...["鹿", "牛", "羊", "鬼", "生える"].flatMap((w): [number, string, number][] => [[1206110, `W${w}`, 1206120], [1206100, `W${w}`, 1206120]]),
  // 空く is すく of a stomach or a train, and あく of a seat.
  ...["お腹", "腹", "おなか", "電車", "バス", "道", "道路"].map((w): [number, string, number] => [1586270, `W${w}`, 1586265]),
  // A shop is 開いている as あく, not ひらく.
  ...["店", "お店", "窓"].map((w): [number, string, number] => [1202440, `W${w}`, 1586270]),
  // A lie, not an otter.
  [1390120, "Mうそ", 1172400],
  // はし: 橋 is crossed and 箸 eaten with. Neither is a beak.
  [1565560, "W渡る", 1237410], [1565560, "W食べる", 1476410], [1565560, "W使う", 1476410], [1565560, "W持つ", 1476410],
  // A cold is caught with 引く.
  ...["風邪", "かぜ"].flatMap((w): [number, string, number][] => [[1419370, `W${w}`, 1169250], [1612920, `W${w}`, 1169250]]),
  // 痛い, not wanting to be, and said roughly.
  [1577980, "T形容詞/自立/いたい/イタイ", 1432680], ...["いてえ", "いてー", "いてぇ"].map((m): [number, string, number] => [1577980, `M${m}`, 1432680]),
  // 勝てるわけない is 訳, no way to, and only 訳無い, easy, on its own.
  [1739410, "Q名詞/動詞.自立", 1538330], [1739410, "Q名詞/動詞.非自立", 1538330], [1739410, "Q名詞/助動詞.*", 1538330],
  // 仲良くなれる and 強くなれる are to become, not to get used to.
  ...["Q動詞/形容詞.自立", "P動詞/仲良く", "P動詞/よく"].map((a): [number, string, number] => [1212670, a, 1375610]),
  // 歩くことはおろか、立つことも is "let alone". 彼はおろかだ is foolish.
  [1245100, "N名詞/、", 2832535],
  // それでいい is それ and で.
  ...["いい", "よい", "良い", "十分", "大丈夫"].map((w): [number, string, number] => [1007000, `N名詞/${w}`, 1006970]),
  // The なさ of おいしくなさそう is the start of なさそう.
  [1529520, "Mなさ", 2246510],
  // 家 is left or gone into. いいえ is not.
  ...["を", "に", "へ"].map((w): [number, string, number] => [1583250, `N接続詞/${w}`, 1191730]),
  // うち is home where somebody goes back to it.
  [1457730, "W帰る", 1191740],
  // The 山田家 are the やまだけ.
  [2220280, "Q名詞/名詞.固有名詞", 1191750],
  // Rain falls, and sweets do not.
  ...["降る", "やむ", "止む"].map((w): [number, string, number] => [1153520, `W${w}`, 1171900]),
  // A minute and twenty years as they are said now, not いちぶ, a tenth, or はたとせ.
  [1166270, "M一分", 1166290], [2220380, "M二十年", 1462000],
  // Ten minutes, not enough.
  ...["後", "前", "間"].map((w): [number, string, number] => [1335080, `N名詞/${w}`, 1335070]),
];

/**
 * Corrections to the first answer of a lookup, learned from sentences in which
 * people marked every word: where the answer would be 病む, to fall ill, and 雨
 * is near, 止む was meant, to stop. Each has the entry that is answered, what
 * stands around the word, and the entry that was meant. They apply in order.
 */
const CORRECTIONS = new Map([...(learned as [number, string, number][]), ...KNOWN].map(([answer, around, meant], order) => [`${answer} ${around}`, { meant, order }]));

/** How many words on each side say something about the one looked up. */
const NEAR = 8;

/** What stands around a word and tells it from others written the same, `matched` being the text the answer took in. */
export function surroundings(tokens: Token[], from: number, matched: string): string[] {
  const at = tokens.findIndex((t) => t.start <= from && from < t.end);
  const token = tokens[at];
  if (!token) return [];
  const [previous, next] = [tokens[at - 1], tokens.find((t) => t.start >= from + matched.length)];
  const near = tokens.slice(Math.max(0, at - NEAR), at + NEAR + 1).filter((t) => t !== token && ["名詞", "動詞", "形容詞", "副詞"].includes(t.pos) && t.detail !== "非自立" && t.detail !== "接尾");
  return [
    `T${token.pos}/${token.detail}/${token.base}/${token.reading}`, `M${matched}`,
    `P${token.pos}/${previous?.surface ?? "^"}`, `N${token.pos}/${next?.surface ?? "$"}`, `Q${token.pos}/${previous ? `${previous.pos}.${previous.detail}` : "^"}`,
    ...new Set(near.map((t) => `W${t.base === "*" ? t.surface : t.base}`)),
  ];
}

/** The answers with the one that was meant first. `dropped` are entries that did not seem to fit, any of which may be it. */
export function meantFirst<T extends { id: number; matched: string }>(answers: T[], dropped: T[], tokens: Token[], from: number): T[] {
  let found = answers;
  let last = -1;
  for (;;) {
    const answer = found[0];
    const around = surroundings(tokens, from, answer?.matched ?? "");
    const next = around.map((a) => CORRECTIONS.get(`${answer?.id ?? 0} ${a}`)).filter((c) => c !== undefined && c.order > last).sort((a, b) => a!.order - b!.order)
      .map((c) => ({ order: c!.order, meant: found.find((r) => r.id === c!.meant) ?? dropped.find((r) => r.id === c!.meant) })).find((c) => c.meant);
    if (!next) return found;
    found = [next.meant!, ...found.filter((r) => r !== next.meant)];
    last = next.order;
  }
}
