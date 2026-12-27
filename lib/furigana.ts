import { toHiragana } from "./japanese";
import { tokenize, type Token } from "./japaneseWords";
import { inTurns, namesIn, type NameHere, type Printed } from "./namesInText";

/**
 * How the kanji of a line are read, for the small kana above them.
 *
 * IPAdic gives one reading for each piece it finds, whatever stands next to it.
 * So it reads 一本 as いちほん and 一日中 as いちにちちゅう. What follows here are the
 * cases it gets wrong most often, found by comparing it with 80,000 words of the
 * Tanaka Corpus that have their readings noted. A word that nobody could tell
 * without knowing what is meant, such as 辛い, gets no kana: none is better than
 * a wrong one.
 */

/** `length` letters from `at` on are read `kana`. */
export type Ruby = [at: number, length: number, kana: string];

const KANJI = /[\p{Script=Han}々〆ヶ]/u;
const RUNS = /[\p{Script=Han}々〆ヶ]+|[^\p{Script=Han}々〆ヶ]+/gu;

/** Puts a reading over the kanji only: たべもの over 食べ物 is た over 食 and もの over 物. */
export function spread(surface: string, reading: string, at = 0): Ruby[] {
  const kana = toHiragana(reading);
  if (!KANJI.test(surface) || !kana) return [];
  const found: Ruby[] = [];
  let i = 0, said = 0, kanji = "";
  for (const run of surface.match(RUNS)!) {
    if (KANJI.test(run)) kanji = run;
    else {
      // The first place is always right: what comes after can only take more. An expression made of the runs would try every way to divide a long reading.
      const own = toHiragana(run), last = i + run.length === surface.length;
      const next = !kanji ? said : last ? kana.length - own.length : kana.indexOf(own, said + 1);
      // Read as a whole, such as 五月雨.
      if (next < said + (kanji ? 1 : 0) || !kana.startsWith(own, next)) return [[at, surface.length, kana]];
      if (kanji) found.push([at + i - kanji.length, kanji.length, kana.slice(said, next)]);
      said = next + own.length;
      kanji = "";
    }
    i += run.length;
  }
  if (kanji ? said === kana.length : said < kana.length) return [[at, surface.length, kana]];
  return kanji ? [...found, [at + i - kanji.length, kanji.length, kana.slice(said)]] : found;
}

// ------------------------------------------------------------------- numbers

const DIGITS: Record<string, string> = { 一: "1", 二: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9", 〇: "0", 零: "0" };
const NUMBER = /^[0-9０-９一二三四五六七八九十百千万億兆〇零何数]+$/;
const ONES: Record<string, string> = { 1: "いち", 2: "に", 3: "さん", 4: "よん", 5: "ご", 6: "ろく", 7: "なな", 8: "はち", 9: "きゅう", 十: "じゅう", 百: "ひゃく", 千: "せん", 万: "まん", 億: "おく", 兆: "ちょう", 何: "なん", 数: "すう", 0: "ぜろ" };
/** What the end of a number turns into ahead of some counters: いち to いっ. */
const SHORT: Record<string, string> = { 1: "いっ", 6: "ろっ", 8: "はっ", 十: "じゅっ" };

/** Ahead of a k all five are cut short, ahead of an s or a t not 6 and 100. */
const K = "168十百", S = "18十", H = "168十百";
type Counter = { kana: string; short?: string; /** Other forms of the counter itself, by the digit ahead of it. */ after?: Record<string, string>; /** Other forms of the digit. */ digit?: Record<string, string> };
const p = (kana: string) => Object.fromEntries([...H].map((d) => [d, kana]));
const COUNTERS: Record<string, Counter> = {
  回: { kana: "かい", short: K }, 階: { kana: "かい", short: K, after: { 3: "がい" } }, 個: { kana: "こ", short: K }, 国: { kana: "こく", short: K }, 件: { kana: "けん", short: K },
  軒: { kana: "けん", short: K, after: { 3: "げん", 何: "げん" } }, 曲: { kana: "きょく", short: K }, 機: { kana: "き", short: K }, 口: { kana: "くち", digit: { 1: "ひと", 2: "ふた" } },
  週: { kana: "しゅう", short: S }, 週間: { kana: "しゅうかん", short: S }, 歳: { kana: "さい", short: S }, 才: { kana: "さい", short: S }, 冊: { kana: "さつ", short: S }, 隻: { kana: "せき", short: S },
  足: { kana: "そく", short: S, after: { 3: "ぞく", 何: "ぞく" } }, 種類: { kana: "しゅるい", short: S }, 世紀: { kana: "せいき", short: S }, 着: { kana: "ちゃく", short: S }, 頭: { kana: "とう", short: S },
  通: { kana: "つう", short: S }, 点: { kana: "てん", short: S }, 丁目: { kana: "ちょうめ", short: S }, 対: { kana: "つい", short: S },
  本: { kana: "ほん", short: H, after: { ...p("ぽん"), 3: "ぼん", 何: "ぼん", 千: "ぼん" } }, 匹: { kana: "ひき", short: H, after: { ...p("ぴき"), 3: "びき", 何: "びき", 千: "びき" } },
  杯: { kana: "はい", short: H, after: { ...p("ぱい"), 3: "ばい", 何: "ばい" } }, 分: { kana: "ふん", short: H, after: { ...p("ぷん"), 3: "ぷん", 4: "ぷん", 何: "ぷん" } },
  泊: { kana: "はく", short: H, after: { ...p("ぱく"), 3: "ぱく", 何: "ぱく" } }, 歩: { kana: "ほ", short: H, after: { ...p("ぽ"), 3: "ぽ", 何: "ぽ" } }, 発: { kana: "はつ", short: H, after: { ...p("ぱつ"), 3: "ぱつ", 何: "ぱつ" } },
  百: { kana: "ひゃく", short: "68", after: { 3: "びゃく", 6: "ぴゃく", 8: "ぴゃく", 何: "びゃく" } }, 千: { kana: "せん", short: "18", after: { 3: "ぜん", 何: "ぜん" } },
  人: { kana: "にん", digit: { 4: "よ" } }, 時: { kana: "じ", digit: { 4: "よ", 7: "しち", 9: "く" } }, 時間: { kana: "じかん", digit: { 4: "よ", 7: "しち", 9: "く" } }, 時半: { kana: "じはん", digit: { 4: "よ", 7: "しち", 9: "く" } },
  月: { kana: "がつ", digit: { 4: "し", 7: "しち", 9: "く" } }, 年: { kana: "ねん", digit: { 4: "よ" } }, 年間: { kana: "ねんかん", digit: { 4: "よ" } }, 円: { kana: "えん", digit: { 4: "よ" } },
  日: { kana: "にち" }, 日間: { kana: "にちかん" }, 晩: { kana: "ばん", digit: { 1: "ひと", 2: "ふた" } }, 枚: { kana: "まい" }, 台: { kana: "だい" }, 番: { kana: "ばん" }, 番目: { kana: "ばんめ" }, 度: { kana: "ど" },
  倍: { kana: "ばい" }, 秒: { kana: "びょう" }, 名: { kana: "めい" }, 話: { kana: "わ" }, 位: { kana: "い" }, 号: { kana: "ごう" }, 便: { kana: "びん" }, 便目: { kana: "びんめ" },
};
/** Read as a whole. The days of a month and numbers of days are the same but for the first. */
const WHOLE: Record<string, string> = {
  "1人": "ひとり", "2人": "ふたり", "2日": "ふつか", "3日": "みっか", "4日": "よっか", "5日": "いつか", "6日": "むいか", "7日": "なのか", "8日": "ようか", "9日": "ここのか", "十日": "とおか",
  "十4日": "じゅうよっか", "2十歳": "はたち", "2十日": "はつか", "2十4日": "にじゅうよっか", "数日": "すうじつ", "数人": "すうにん", "数十": "すうじゅう", "数百": "すうひゃく", "数千": "すうせん",
};

/** 一 as 1 and 20 as 二十, so that both ways to write a number are read by the same rules. */
function plain(number: string): string {
  const latin = number.normalize("NFKC");
  if (!/^\d+$/.test(latin)) return [...latin].map((d) => DIGITS[d] ?? d).join("");
  if (latin.length > 2) return latin.endsWith("00") ? `${latin}百` : latin.endsWith("0") ? "十" : latin.at(-1)!;
  const [tens, ones] = latin.length === 2 ? latin : ["0", latin];
  return `${tens === "0" ? "" : tens === "1" ? "十" : `${tens}十`}${ones === "0" && tens !== "0" ? "" : ones}`;
}

/** The kana for a number written in kanji, up to its last digit, which depends on what is counted. */
function spoken(digits: string, last: string): string {
  let kana = "";
  for (let i = 0; i < digits.length - 1; i++) {
    const [digit, next] = [digits[i]!, digits[i + 1]!];
    const unit = COUNTERS[next];
    kana += unit && "百千".includes(next) ? (unit.short?.includes(digit) ? SHORT[digit] : ONES[digit]) : "百千".includes(digit) && i > 0 ? COUNTERS[digit]!.after?.[digits[i - 1]!] ?? ONES[digit] : ONES[digit];
  }
  return kana + last;
}

function counted(number: string, counter: string, at: number): Ruby[] {
  const digits = plain(number), last = digits.at(-1)!;
  const written = NUMBER.test(number) && !/[0-9０-９]/.test(number);
  const whole = WHOLE[digits + counter];
  const days = counter === "日間" ? WHOLE[`${digits}日`] : undefined;
  if (days) return [[at, number.length + counter.length, `${days}かん`]];
  // With the number in digits, みっか belongs over both. Over 日 alone it would read さんみっか.
  if (whole) return [[at, number.length + counter.length, whole]];
  if (!counter) return written ? [[at, number.length, spoken(digits, ending(digits))]] : [];
  const known = COUNTERS[counter]!;
  const over: Ruby = [at + number.length, counter.length, known.after?.[last] ?? known.kana];
  if (!written) return [over];
  return [[at, number.length, spoken(digits, known.digit?.[last] ?? (known.short?.includes(last) ? SHORT[last] ?? ending(digits).replace(/く$/, "っ") : ending(digits)))], over];
}

/** The last digit where nothing after it changes it: the びゃく of 三百. */
const ending = (digits: string) => ("百千".includes(digits.at(-1)!) ? COUNTERS[digits.at(-1)!]!.after?.[digits.at(-2)!] : undefined) ?? ONES[digits.at(-1)!]!;

// --------------------------------------------------------------------- words

/** On their own. IPAdic often takes these for the end of the word before, as the しゃ of 自動車. */
const ALONE: Record<string, string> = {
  車: "くるま", 雨: "あめ", 水: "みず", 家: "いえ", 人: "ひと", 時: "とき", 金: "かね", 角: "かど", 的: "まと", 奴: "やつ", 我: "われ", 米: "こめ", 君: "きみ", 下: "した", 上: "うえ", 間: "あいだ", 他: "ほか",
  国: "くに", 町: "まち", 店: "みせ", 箱: "はこ", 歳: "とし", 本: "ほん", 道: "みち", 山: "やま", 川: "かわ", 海: "うみ", 話: "はなし", 色: "いろ", 女: "おんな", 男: "おとこ", 島: "しま", 物: "もの", 者: "もの", 口: "くち", 手: "て",
};
/** Wrong in IPAdic, or less common than what is here. */
const WORDS: Record<string, string> = {
  大勢: "おおぜい", 降伏: "こうふく", 夜中: "よなか", 日本史: "にほんし", 日本: "にほん", 日本人: "にほんじん", 日本語: "にほんご", 数多く: "かずおおく", 一番上: "いちばんうえ", 四国: "しこく", 万歳: "ばんざい", 保証人: "ほしょうにん", 案内所: "あんないじょ", 洗面所: "せんめんじょ", 小枝: "こえだ", 大喜び: "おおよろこび", 屋根裏部屋: "やねうらべや", 犬小屋: "いぬごや",
  町中: "まちじゅう", 国中: "くにじゅう", 体中: "からだじゅう", 年中: "ねんじゅう", 夜更かし: "よふかし", 何者: "なにもの", 何物: "なにもの", 何事: "なにごと", 何色: "なにいろ", 何語: "なにご", 何曜日: "なんようび", この間: "このあいだ", 我々: "われわれ", 微笑み: "ほほえみ", 微笑む: "ほほえむ",
  洗濯物: "せんたくもの", 正直者: "しょうじきもの", 一人旅: "ひとりたび", 一人息子: "ひとりむすこ", 一人娘: "ひとりむすめ", 一人一人: "ひとりひとり", 一人っ子: "ひとりっこ", 一人暮らし: "ひとりぐらし", 夜が明け: "よがあけ", その他: "そのた", その後: "そのご",
};
const LONGEST = Math.max(...Object.keys(WORDS).map((w) => w.length));
/** Read one way or another by what is meant. */
const UNSURE = /^(止め|辛|側$|額$|床$|明朝$)/;
/** What 中 after it takes in whole: 世界中 is all over the world, 仕事中 is during work. */
const THROUGHOUT = /(一日|一晩|一年|[春夏秋冬]|世界|国|町|街|村|島|部屋|家|体|身体|学校|日本|市|会場|クラス|アメリカ|ヨーロッパ|そこら|至る所)$/;

const particle = (t?: Token) => !t || t.pos === "助詞" || t.pos === "助動詞" || t.pos === "記号" || t.pos === "連体詞";
/** Neither part of the word before nor of the one after. */
const alone = (before: Token | undefined, after: Token | undefined) =>
  (particle(before) || before!.surface === "中" || before!.detail === "非自立" || before!.pos === "動詞" || before!.pos === "形容詞" || before!.pos === "副詞" || before!.detail === "副詞可能" || before!.detail === "代名詞") && particle(after);

function word(t: Token, before: Token | undefined, after: Token | undefined, line: string): string | null {
  const { surface: s } = t, next = line.slice(t.end), ahead = line.slice(0, t.start);
  if (UNSURE.test(s)) return null;
  // IPAdic repeats the mark instead of the sound in some, such as 花々.
  if (/々/.test(t.reading)) return null;
  if (s === "何") return /^(で|の|と|だ|て|な|にも)/.test(next) && !/^(とか|で(?:すら|さえ))/.test(next) ? "なん" : "なに";
  if (s === "後") return t.detail === "接尾" && before?.pos === "名詞" ? "ご" : /(た|の|だ)$/.test(ahead) || /^(から|で|ろ|にも)/.test(next) ? "あと" : t.reading;
  if (s === "間") return /(いつの|つかの|束の|という)$/.test(ahead) ? "ま" : /[のたるい]$/.test(ahead) && t.detail !== "接尾" ? "あいだ" : t.reading;
  if (s === "実") return /^(を結|が[なみ成実])/.test(next) ? "み" : "じつ";
  if (s === "空" && /^(だ|です|の)/.test(next)) return null;
  if (s === "的") return before?.pos === "助詞" ? "まと" : "てき";
  if (s === "語") return "ご";
  if (s === "我") return next.startsWith("が") ? "わ" : "われ";
  if (s === "金" && /^(の(延べ|塊|指輪|時計|卵|斧|ネックレス)|メダル|色|銀|塊|箔)/.test(next)) return "きん";
  if (s === "方" && t.detail !== "接尾") return /^が/.test(next) ? "ほう" : /(この|その|あの|どの)$/.test(ahead) ? "かた" : /^(へ|に|から)/.test(next) && /の$/.test(ahead) ? "ほう" : null;
  if (s === "頃") return before?.pos === "名詞" ? "ごろ" : "ころ";
  if (s.startsWith("降") && /(雨|雪|霜|霧)[^。、]{0,7}$/.test(ahead)) return t.reading.replace(/^(オ|クダ)/, "フ");
  if (s.startsWith("表わ")) return t.reading.replace(/^アラ(?!ワ)/, "アラワ");
  if (s === "君") return before?.kind === "人名" ? "くん" : "きみ";
  if (s === "不足" && before?.pos === "名詞" && before.detail !== "副詞可能") return "ぶそく";
  if (s === "中" && THROUGHOUT.test(ahead)) return "じゅう";
  if (s === "弾" || t.base === "弾く") return t.reading.replace(/^ハジ/, "ヒ");
  // The base form is written with an old づ.
  if (s.startsWith("預")) return t.reading.replace(/^アヅ/, "アズ");
  if (ALONE[s] && alone(before, after)) return ALONE[s];
  return t.reading;
}

/** The line as it is read, and nothing where no kana can go over it. */
async function heard(text: string): Promise<{ line: string; tokens: Token[] }> {
  const line = text.normalize("NFC");
  return { line, tokens: line.length === text.length && KANJI.test(line) ? await tokenize(line) : [] };
}

function rubies({ line, tokens }: { line: string; tokens: Token[] }, names: NameHere[]): Ruby[] {
  const found: Ruby[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const named = names.filter((n) => n.start < t.end && t.start < n.end);
    // The longest of the words above that starts and ends where tokens do.
    let to = tokens.findLastIndex((o, k) => k >= i && o.end - t.start <= LONGEST && WORDS[line.slice(t.start, o.end)] !== undefined);
    if (to >= 0 && !named.some((n) => n.end > tokens[to]!.end)) {
      const whole = line.slice(t.start, tokens[to]!.end);
      found.push(...spread(whole, WORDS[whole]!, t.start));
      i = to;
      continue;
    }
    if (named.length) {
      for (const { start, end, reading } of named) if (start >= t.start && reading) found.push(...spread(line.slice(start, end), reading, start));
      continue;
    }
    const digits = /^[0-9０-９一二三四五六七八九十百千万億兆〇零何数]+/.exec(line.slice(t.start))?.[0];
    // Enough, or ten minutes.
    const enough = digits === "十" && line[t.start + 1] === "分" && !/[時、]$/.test(line.slice(0, t.start)) && !/^(後|前|間|ほど|ぐらい|くらい|以|遅|早|過|も|おき|ごと)/.test(line.slice(t.start + 2));
    if (enough) {
      found.push([t.start, 2, "じゅうぶん"]);
      i = tokens.findLastIndex((o) => o.start < t.start + 2);
      continue;
    }
    if (digits) {
      // The counter can be a token of its own, or of one with the number, such as 一人.
      to = tokens.findLastIndex((o, k) => k >= i && o.end - t.start - digits.length <= 2 && o.end > t.start + digits.length && COUNTERS[line.slice(t.start + digits.length, o.end)] !== undefined);
      // A number alone, if it ends where a token does. 三対一 is a score, not three pairs.
      if (to < 0 || /^対[一二三四五六七八九十0-9０-９]/.test(line.slice(t.start + digits.length))) to = digits === "何" || digits === "数" ? -1 : tokens.findIndex((o) => o.end === t.start + digits.length);
      if (to >= 0) {
        found.push(...counted(digits, line.slice(t.start + digits.length, tokens[to]!.end), t.start));
        i = to;
        continue;
      }
    }
    if (!KANJI.test(t.surface) || !t.reading) continue;
    const reading = word(t, tokens[i - 1], tokens[i + 1], line);
    if (reading) found.push(...spread(t.surface, reading, t.start));
  }
  return found;
}

/** For all lines of a video or a chapter, whose names are read the same in all of them. */
export async function furiganaOf(lines: string[], printed?: Printed[]): Promise<Ruby[][]> {
  const text = await inTurns(lines, (line) => line.length, heard);
  const names = await namesIn(text, printed);
  return inTurns(text, ({ line }) => line.length, (line, i) => rubies(line, names[i]!));
}

export const furigana = async (text: string): Promise<Ruby[]> => (await furiganaOf([text]))[0]!;
