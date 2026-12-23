/**
 * Explains how a Japanese word came to be written the way it is: 食べる, then
 * 食べさせる, 食べさせられる, 食べさせられない, and 食べさせられなかった.
 *
 * lib/japanese.ts goes the other way, from the text back to the dictionary, and
 * may guess, because the dictionary turns down what is wrong. Nothing would turn
 * down a wrong explanation. So this starts from the dictionary form and the word
 * class JMdict gives it, builds forward, and only answers when it arrives at the
 * text letter for letter. Anything else gets no explanation at all.
 */
import type { Conjugation, Form, Irregular, Piece, Step } from "./conjugationForms";

type Row = "k" | "g" | "s" | "t" | "n" | "b" | "m" | "r" | "u";
/**
 * What a form behaves as, which decides what can follow it. Several behave alike
 * but are kept apart so that nothing is built that nobody says, such as a
 * potential of a potential.
 */
export type Kind =
  | `v5${Row}` | "v5k-s" | "v5u-s" | "v5aru" | "v5r-i" | "v1" | "v1-s" | "vk" | "vs" | "vs-s" | "vz"
  | "causative" | "short causative" | "passive" | "potential" | "result" | "ongoing" | "going-on short" | "kudasaru"
  | "adj-i" | "tai" | "ii" | "nai" | "na" | "taru" | "noun" | "da" | "na-da" | "desu" | "masu" | "masen" | "te" | "te-adj" | "te-nai" | "te-naide" | "humble" | "de" | "dearu" | "plain" | "plain-i" | "end";

/** `cut` comes off the end, `sound` is what the word's own ending turns into, and `add` is new. */
export type Rule = { cut: string; sound: string; add: string; to: Kind; form: Form; note?: Irregular };

const RULES = new Map<Kind, Rule[]>();
const rule = (from: Kind | Kind[], form: Form, change: string, to: Kind, note?: Irregular) => {
  // Written "く>か+ない": く becomes か, and ない is added.
  const [cut, rest] = change.includes(">") ? (change.split(">") as [string, string]) : ["", change];
  const [sound, add] = rest.includes("+") ? (rest.split("+") as [string, string]) : ["", rest];
  for (const kind of [from].flat()) RULES.set(kind, [...(RULES.get(kind) ?? []), { cut, sound, add, to, form, note }]);
};

/** The kana a verb ends in, and the ones it turns into before ない, ます, ば, and う. */
const ROWS: Record<Row, [u: string, a: string, i: string, e: string, o: string, te: string]> = {
  k: ["く", "か", "き", "け", "こ", "い"], g: ["ぐ", "が", "ぎ", "げ", "ご", "い"], s: ["す", "さ", "し", "せ", "そ", "し"],
  t: ["つ", "た", "ち", "て", "と", "っ"], n: ["ぬ", "な", "に", "ね", "の", "ん"], b: ["ぶ", "ば", "び", "べ", "ぼ", "ん"],
  m: ["む", "ま", "み", "め", "も", "ん"], r: ["る", "ら", "り", "れ", "ろ", "っ"], u: ["う", "わ", "い", "え", "お", "っ"],
};

/** Verbs that go on the stem of another. */
const COMPOUNDS: Form[] = ["about-to", "all-of-it", "to-the-end", "each-other", "again", "crazy", "possible", "cannot", "might"];

/** What every verb can take, given what its own ending turns into. */
type Stems = {
  /** Before ない, ます, ば, and た. `cut` and what follows it, as in "く>か". */
  a: string; i: string; e: string; te: string;
  /** Whether た and て become だ and で. */
  voiced?: boolean;
  notes?: { a?: Irregular; i?: Irregular; te?: Irregular };
};

function verb(kind: Kind, s: Stems, except: Form[] = []) {
  const [t, d] = s.voiced ? ["だ", "で"] : ["た", "て"];
  const on = (stem: string, ending: string) => (stem.includes("+") ? stem + ending : `${stem}+${ending}`);
  const put = (form: Form, change: string, to: Kind, note?: Irregular) => { if (!except.includes(form)) rule(kind, form, change, to, note); };
  const { a, i, te } = s.notes ?? {};

  put("negative", on(s.a, "ない"), "nai", a);
  put("negative-n", on(s.a, "ん"), "end", a);
  put("negative-n", on(s.a, "んかった"), "end", a);
  put("negative-hen", on(s.a, "へん"), "end", a);

  put("polite", on(s.i, "ます"), "masu", i);
  put("want-to", on(s.i, "たい"), "tai", i);
  put("wants-to", on(s.i, "たがる"), "v5r", i);
  put("while", on(s.i, "ながら"), "end", i);
  put("while", on(s.i, "つつ"), "end", i);
  for (const spelled of ["すぎる", "過ぎる"]) put("too-much", on(s.i, spelled), "v1", i);
  for (const spelled of ["やすい", "易い"]) put("easy", on(s.i, spelled), "adj-i", i);
  for (const spelled of ["にくい", "難い", "づらい", "辛い", "がたい"]) put("hard", on(s.i, spelled), "adj-i", i);
  for (const spelled of ["かた", "方"]) put("way-of", on(s.i, spelled), "end", i);
  for (const spelled of ["はじめる", "始める"]) put("start", on(s.i, spelled), "v1", i);
  for (const spelled of ["だす", "出す"]) put("start-suddenly", on(s.i, spelled), "v5s", i);
  for (const spelled of ["つづける", "続ける"]) put("continue", on(s.i, spelled), "v1", i);
  for (const spelled of ["おわる", "終わる", "終る"]) put("finish", on(s.i, spelled), "v5r", i);
  for (const spelled of ["おえる", "終える"]) put("finish", on(s.i, spelled), "v1", i);
  for (const spelled of ["かける", "掛ける"]) put("about-to", on(s.i, spelled), "v1", i);
  for (const spelled of ["かかる", "掛かる"]) put("about-to", on(s.i, spelled), "v5r", i);
  for (const spelled of ["つくす", "尽くす", "尽す"]) put("all-of-it", on(s.i, spelled), "v5s", i);
  for (const spelled of ["きる", "切る"]) put("all-of-it", on(s.i, spelled), "v5r", i);
  for (const spelled of ["ぬく", "抜く"]) put("to-the-end", on(s.i, spelled), "v5k", i);
  for (const spelled of ["あう", "合う"]) put("each-other", on(s.i, spelled), "v5u", i);
  for (const spelled of ["なおす", "直す"]) put("again", on(s.i, spelled), "v5s", i);
  put("cannot", on(s.i, "かねる"), "end", i);
  put("cannot", on(s.i, "かねます"), "end", i);
  put("might", on(s.i, "かねない"), "nai", i);
  put("crazy", on(s.i, "まくる"), "v5r", i);
  for (const spelled of ["える", "得る"]) put("possible", on(s.i, spelled), "potential", i);
  put("possible", on(s.i, "うる"), "end", i);
  put("yagaru", on(s.i, "やがる"), "v5r", i);
  put("looks", on(s.i, "そう"), "na", i);
  put("command-soft", on(s.i, "なさい"), "end", i);
  put("command-na", on(s.i, "な"), "end", i);
  for (const spelled of ["ください", "下さい"]) put("please-respectful", on(s.i, spelled), "end", i);
  put("please-respectful", on(s.i, "願います"), "end", i);
  for (const spelled of ["くださる", "下さる"]) put("for-me-respectful", on(s.i, spelled), "kudasaru", i);
  put("humble", on(s.i, "する"), "humble", i);
  for (const spelled of ["いたす", "致す"]) put("humble", on(s.i, spelled), "v5s", i);
  put("humble-potential", on(s.i, "できる"), "potential", i);
  put("stem", s.i, "end", i);

  put("if", on(s.e, "ば"), "end");
  put("te", on(s.te, d), "te", te);
  put("past", on(s.te, t), "plain", te);
  put("tara", on(s.te, `${t}ら`), "end", te);
  put("tari", on(s.te, `${t}り`), "end", te);

  put("prohibition", "な", "end");
  put("should", "べき", "na");
  put("seems", "らしい", "adj-i");
  if (kind !== "vs") put("volitional-negative", "まい", "end");
}

/** The verbs that change their last kana by row: 書く, 書か-, 書き-, 書け-, 書こ-. */
function godan(kind: Kind, row: Row, special: Partial<Stems> = {}, except: Form[] = []) {
  const [u, a, i, e, o, te] = ROWS[row];
  verb(kind, { a: `${u}>${a}`, i: `${u}>${i}`, e: `${u}>${e}`, te: `${u}>${te}`, voiced: "gnbm".includes(row), ...special }, except);
  const put = (form: Form, change: string, to: Kind, note?: Irregular) => { if (!except.includes(form)) rule(kind, form, change, to, note); };
  put("negative-old", `${u}>${a}+ぬ`, "end");
  put("negative-old", `${u}>${a}+ざる`, "end");
  put("if-not", `${u}>${a}+ねば`, "end");
  put("without", `${u}>${a}+ず`, "end");
  put("without", `${u}>${a}+ずに`, "end");
  put("passive", `${u}>${a}+れる`, "passive");
  put("causative", `${u}>${a}+せる`, "causative");
  put("causative-short", `${u}>${a}+す`, "short causative");
  put("potential", `${u}>${e}+る`, "potential");
  put("command", `${u}>${e}`, "end");
  put("volitional", `${u}>${o}+う`, "end");
  put("volitional-short", `${u}>${o}`, "end");
  put("shall-we", `${u}>${o}+っか`, "end");
  put("if-short", row === "u" ? `${u}>い+や` : `${u}>${i}+ゃ`, "end");
}

for (const row of Object.keys(ROWS) as Row[]) godan(`v5${row}`, row);
godan("v5k-s", "k", { te: "く>っ", notes: { te: "iku" } });
// 帰ってきます is taken for coming, though 帰っていきます can be shortened to it too.
godan("going-on short", "k", { te: "く>っ", notes: { te: "iku" } }, ["polite", "want-to", "wants-to", "while", "too-much", "easy", "hard", "way-of", "start", "start-suddenly", "continue", "finish", ...COMPOUNDS, "yagaru", "looks", "command-soft", "command-na", "please-respectful", "for-me-respectful", "humble", "humble-potential", "stem"]);
godan("v5u-s", "u", { te: "う>う", notes: { te: "tou" } });
// Its ください is a request, not the stem it looks like.
godan("v5aru", "r", { i: "る>い", notes: { i: "honorific" } }, ["command", "stem"]);
rule("v5aru", "command", "る>い", "end", "honorific-command");
// てください has a name of its own.
godan("kudasaru", "r", { i: "る>い", notes: { i: "honorific" } }, ["command", "stem"]);
// いらっしゃる also drops the やっ in the middle.
rule("v5aru", "te", "しゃる>し+て", "te");
rule("v5aru", "past", "しゃる>し+た", "plain");
godan("v5r-i", "r", {}, ["negative", "negative-n", "negative-hen", "passive", "causative", "causative-short", "potential", "command-soft", "command-na", "want-to", "easy", "hard", "while", "start", "continue", "finish", "start-suddenly", ...COMPOUNDS, "yagaru", "please-respectful", "for-me-respectful", "humble", "humble-potential"]);
rule("v5r-i", "negative", "ある>ない", "nai", "aru");
// である, whose negative is the ではない of だ.
godan("dearu", "r", {}, ["negative", "negative-n", "negative-hen", "passive", "causative", "causative-short", "potential", "command", "command-soft", "command-na", "easy", "hard", "while", "start", "continue", "finish", "start-suddenly", "yagaru", "wants-to", "too-much", "way-of", "prohibition", ...COMPOUNDS, "humble", "please-respectful", "for-me-respectful", "humble-potential"]);
rule("v5r-i", "while", "る>り+ながら", "end");
// てある, whose negative is said as ていない.
godan("result", "r", {}, ["negative", "negative-n", "negative-hen", "passive", "causative", "causative-short", "potential", "command", "command-soft", "command-na", "want-to", "easy", "hard", "while", "start", "continue", "finish", "start-suddenly", "yagaru", "wants-to", "too-much", "way-of", "prohibition", ...COMPOUNDS, "please-respectful", "for-me-respectful", "humble", "humble-potential"]);
// 書かす, short for 書かせる. Its potential and command would be the 書かせ of 書かせる.
godan("short causative", "s", {}, ["causative", "causative-short", "potential", "command", "negative-hen"]);
rule(["v5r", "v5aru"], "negative", "る>ん+ない", "nai", "n");

// 課す was once 課する, and its passive still is.
rule("v5s", "passive", "す>せ+られる", "passive", "su-serareru");

/** What goes on a plain verb with お in front: お使いください, お会いする. */
const AFTER_O: Form[] = ["please-respectful", "for-me-respectful", "humble", "humble-potential"];
// Nothing but たい, ながら, そう and the like goes on ている. The 得た of 払って得た is a word of its own.
const NOT_ONGOING: Form[] = ["too-much", "easy", "hard", "way-of", "start", "start-suddenly", "continue", "finish", "yagaru", "negative-n", ...COMPOUNDS];
const ICHIDAN: Kind[] = ["v1", "v1-s", "causative", "passive", "potential", "ongoing"];
for (const kind of ICHIDAN) {
  // The 書け of 書ける and the くれ of くれる are taken for the commands they nearly always are. And nobody ends a clause in 食べてい, only in 食べており.
  verb(kind, { a: "る>", i: "る>", e: "る>れ", te: "る>" }, [...(["potential", "ongoing", "v1-s"].includes(kind) ? ["stem" as const] : []), ...(kind.startsWith("v1") ? [] : AFTER_O), ...(kind === "ongoing" ? NOT_ONGOING : [])]);
  rule(kind, "negative-old", "る>ぬ", "end");
  rule(kind, "negative-old", "る>ざる", "end");
  rule(kind, "without", "る>ず", "end");
  rule(kind, "without", "る>ずに", "end");
  rule(kind, "volitional", "る>よう", "end");
  rule(kind, "shall-we", "る>よっか", "end");
  if (kind !== "potential") rule(kind, "command-yo", "る>よ", "end");
  rule(kind, "if-not", "る>ねば", "end");
  rule(kind, "volitional-negative", "る>まい", "end");
  rule(kind, "if-short", "る>りゃ", "end");
}
rule(["v1", "v1-s", "causative", "ongoing"], "command", "る>ろ", "end");
rule("v1-s", "command", "る>", "end", "kureru");
rule(["v1", "v1-s"], "passive-potential", "る>られる", "passive");
rule("causative", "passive", "る>られる", "passive");
// 黙っていられない, cannot stay silent. Nobody makes a passive of it.
rule("ongoing", "potential", "る>られる", "passive");
rule(["v1", "v1-s", "causative"], "potential", "る>れる", "potential", "ra-dropped");
rule(["v1", "v1-s"], "causative", "る>させる", "causative");
rule(["v1", "v1-s"], "causative-short", "る>さす", "short causative");
// 信じらんない and くんない. Not the 帰れない of 帰れる, since 帰んない is always 帰らない.
rule(["passive", "v1-s"], "negative", "れる>ん+ない", "nai", "n");

/** する, and くる in kana. In kanji only the reading changes. */
verb("vs", { a: "する>し", i: "する>し", e: "する>すれ", te: "する>し", notes: { a: "suru", i: "suru", te: "suru" } }, ["negative-n", "negative-hen", ...AFTER_O]);
rule("vs", "negative-n", "する>せ+ん", "end", "suru");
rule("vs", "negative-n", "する>せ+んかった", "end", "suru");
rule("vs", "negative-hen", "する>せえ+へん", "end", "suru");
rule("vs", "negative-hen", "する>せ+えへん", "end", "suru");
rule("vs", "negative-hen", "する>し+いひん", "end", "suru");
// The する of お会いする goes no further than this.
verb("humble", { a: "する>し", i: "する>し", e: "する>すれ", te: "する>し" }, ["negative-n", "negative-hen", "while", "too-much", "easy", "hard", "way-of", "start", "start-suddenly", "continue", "finish", ...COMPOUNDS, "yagaru", "command-soft", "command-na", ...AFTER_O, "volitional-negative", "prohibition"]);
rule("humble", "volitional", "する>し+よう", "end");
for (const kind of ["vs", "vs-s"] as Kind[]) {
  rule(kind, "negative-old", "する>せ+ぬ", "end", "suru");
  rule(kind, "negative-old", "する>せ+ざる", "end", "suru");
  rule(kind, "if-not", "する>せ+ねば", "end", "suru");
  rule(kind, "without", "する>せ+ず", "end", "suru");
  rule(kind, "without", "する>せ+ずに", "end", "suru");
  rule(kind, "passive", "する>さ+れる", "passive", "suru");
  rule(kind, "causative", "する>さ+せる", "causative", "suru");
  rule(kind, "causative-short", "する>さ+す", "short causative", "suru");
  rule(kind, "volitional", "する>し+よう", "end", "suru");
  rule(kind, "volitional-short", "する>し+よ", "end", "suru");
  rule(kind, "shall-we", "する>し+よっか", "end", "suru");
  rule(kind, "command", "する>し+ろ", "end", "suru");
  rule(kind, "command", "する>せ+よ", "end", "suru");
  rule(kind, "if-short", "する>すりゃ", "end", "suru");
  rule(kind, "should", "する>す+べき", "na", "suru");
  for (const change of ["まい", "する>す+まい", "する>し+まい"]) rule(kind, "volitional-negative", change, "end", change === "まい" ? undefined : "suru");
}
// 愛する and 達する: a single kanji and する grown together, with some forms of 愛す.
verb("vs-s", { a: "する>し", i: "する>し", e: "する>すれ", te: "する>し", notes: { a: "suru", i: "suru", te: "suru" } }, ["volitional-negative", "possible"]);
rule("vs-s", "negative", "する>さ+ない", "nai", "suru");
rule("vs-s", "passive", "する>せ+られる", "passive", "suru");
rule("vs-s", "potential", "する>せる", "potential", "suru");
rule("vs-s", "potential", "する>し+える", "potential", "suru");
rule("vs-s", "if", "する>せ+ば", "end", "suru");
rule("vs-s", "volitional", "する>そう", "end", "suru");
verb("vz", { a: "ずる>じ", i: "ずる>じ", e: "ずる>ずれ", te: "ずる>じ" });
rule("vz", "negative-old", "ずる>ぜ+ぬ", "end");
rule("vz", "without", "ずる>ぜ+ず", "end");
rule("vz", "without", "ずる>ぜ+ずに", "end");
rule("vz", "passive-potential", "ずる>じ+られる", "passive");
rule("vz", "passive-potential", "ずる>ぜ+られる", "passive");
rule("vz", "causative", "ずる>じ+させる", "causative");
rule("vz", "volitional", "ずる>じ+よう", "end");
rule("vz", "command", "ずる>じ+ろ", "end");
rule("vz", "command", "ずる>ぜ+よ", "end");
for (const [cut, ko, ki, ku] of [["くる", "こ", "き", "く"], ["来る", "来", "来", "来"]] as const) {
  const [k, i] = ["kuru-ko", "kuru-ki"] as const;
  verb("vk", { a: `${cut}>${ko}`, i: `${cut}>${ki}`, e: `${cut}>${ku}れ`, te: `${cut}>${ki}`, notes: { a: k, i, te: i } }, [...AFTER_O, ...(cut === "くる" ? [] : ["prohibition", "should", "seems", "volitional-negative"] as Form[])]);
  const put = (form: Form, ending: string, to: Kind) => rule("vk", form, `${cut}>${ko}+${ending}`, to, k);
  put("negative-old", "ぬ", "end");
  put("negative-old", "ざる", "end");
  put("if-not", "ねば", "end");
  put("without", "ず", "end");
  put("without", "ずに", "end");
  put("passive-potential", "られる", "passive");
  rule("vk", "potential", `${cut}>${ko}+れる`, "potential", "ra-dropped");
  put("causative", "させる", "causative");
  put("causative-short", "さす", "short causative");
  put("volitional", "よう", "end");
  put("volitional-short", "よ", "end");
  put("shall-we", "よっか", "end");
  put("volitional-negative", "まい", "end");
  put("command", "い", "end");
  rule("vk", "if-short", `${cut}>${ku}りゃ`, "end");
}

// ふざけんな and すんな, for るな.
rule(["v1", "v5r", "v5aru"], "prohibition", "る>ん+な", "end", "n");
rule("vs", "prohibition", "する>すん+な", "end", "n");

/** Every い adjective, and what behaves as one: たい, やすい, らしい, and ない. */
for (const kind of ["adj-i", "tai", "ii", "nai"] as Kind[]) {
  // いい borrows all of these from よい. Written よい or 良い, nothing is odd about them.
  const forms = (stem: string, note?: Irregular) => {
    const on = (ending: string) => `${stem}${ending}`;
    rule(kind, "negative", on("く+ない"), "nai", note);
    rule(kind, "negative", on("く+ありません"), "masen", note);
    rule(kind, "causative", on("く+させる"), "causative", note);
    rule(kind, "past", on("かった"), "plain-i", note);
    rule(kind, "te", on("く+て"), kind === "nai" ? "te-nai" : "te-adj", note);
    rule(kind, "adverb", on("く"), "end", note);
    rule(kind, "if", on("ければ"), "end", note);
    rule(kind, "if-short", on("けりゃ"), "end", note);
    if (kind !== "nai") rule(kind, "if-short", on("きゃ"), "end", note);
    rule(kind, "tara", on("かったら"), "end", note);
    rule(kind, "tari", on("かったり"), "end", note);
    rule(kind, "probably", on("かろう"), "end", note);
    rule(kind, "noun", on("さ"), "end", note);
    rule(kind, "before-noun", on("き"), "end", note);
  };
  forms("い>");
  if (kind === "ii") forms("いい>よ", "ii");
  for (const spelled of ["すぎる", "過ぎる"]) {
    if (kind !== "nai") rule(kind, "too-much", `い>${spelled}`, "v1");
    if (kind === "ii") rule(kind, "too-much", `いい>よ${spelled}`, "v1", "ii");
  }
  if (kind !== "tai") rule(kind, "acts-like", "い>がる", "v5r");
  if (kind !== "ii") rule(kind, "looks-adj", "い>そう", "na");
  rule(kind, "seems", "らしい", "adj-i");
  rule(kind, "polite", "です", "desu");
}
rule("plain-i", "seems", "らしい", "adj-i");
rule(["plain", "plain-i"], "probably", "ろう", "end");
rule("plain-i", "polite", "です", "end");
rule("ii", "looks-adj", "いい>よ+さそう", "na", "nai-sa");
rule("ii", "looks-adj", "い>さそう", "na", "nai-sa");
rule("nai", "looks-adj", "い>さそう", "na", "nai-sa");
rule("nai", "too-much", "い>さすぎる", "v1", "nai-sa");
rule("nai", "too-much", "い>すぎる", "v1");
rule("nai", "naide", "で", "te-naide");
for (const must of ["くちゃ", "きゃ", "くては", "ければ"]) for (const [no, to] of [["いけない", "nai"], ["ならない", "nai"], ["いけません", "masen"], ["なりません", "masen"]] as const) rule("nai", "must-full", `い>${must}${no}`, to);
rule("nai", "must", "い>きゃ", "end");
rule("nai", "must", "い>くちゃ", "end");
rule("nai", "must", "い>くては", "end");
/** すごい becomes すげえ, 食いたい 食いてえ, and わるい わりい: the last two sounds run into one long one. */
const ROUGH: [ending: string, said: string][] = [
  ["かい", "け"], ["こい", "け"], ["がい", "げ"], ["ごい", "げ"], ["さい", "せ"], ["そい", "せ"], ["たい", "て"], ["とい", "て"], ["ない", "ね"], ["ばい", "べ"], ["ぽい", "ぺ"], ["まい", "め"], ["らい", "れ"], ["ろい", "れ"], ["よい", "え"],
  ["るい", "り"], ["むい", "み"], ["つい", "ち"], ["こいい", "け"],
];
for (const [ending, said] of ROUGH) for (const long of "りみち".includes(said) ? ["い", "ぃ", "ー"] : ["え", "ぇ", "ー", "ぇー", "えー"]) {
  rule(ending === "たい" ? ["tai", "adj-i"] : ending === "ない" ? ["nai", "adj-i"] : ending === "こいい" ? ["adj-i", "ii"] : "adj-i", "rough", `${ending}>${said}${long}`, "end");
}
// 痛え, with the sound that changed hidden in the kanji.
for (const long of ["え", "ぇ"]) rule("adj-i", "rough", `い>${long}`, "end");

/** 静か, whose endings are those of だ. */
rule("na", "copula", "だ", "na-da");
rule("na", "before-noun", "な", "end");
rule("na", "adverb", "に", "end");
rule("na", "noun", "さ", "end");
rule("na", "looks-adj", "そう", "na");
rule("na", "too-much", "すぎる", "v1");
rule("na", "acts-like", "がる", "v5r");
rule("taru", "before-noun", "たる", "end");
rule("taru", "adverb", "と", "end");
rule("noun", "suru-verb", "する", "vs");
for (const spelled of ["いたす", "致す"]) rule("noun", "suru-verb-humble", spelled, "v5s");
rule(["da", "na-da"], "past", "だ>だった", "plain");
rule(["da", "na-da"], "tara", "だ>だったら", "end");
rule(["da", "na-da"], "tari", "だ>だったり", "end");
rule(["da", "na-da"], "probably", "だ>だろう", "end");
rule(["da", "na-da"], "probably", "だ>だろ", "end");
rule(["da", "na-da"], "te", "だ>で", "de");
rule(["da", "na-da"], "dearu", "だ>である", "dearu");
rule("de", "te-wa", "は", "end");
rule("de", "te-mo", "も", "end");
rule(["da", "na-da"], "command", "だ>であれ", "end");
rule(["da", "na-da"], "if", "だ>なら", "end");
rule(["da", "na-da"], "if", "だ>ならば", "end");
// Of だ on its own. The な of 静かな goes on 静か itself.
rule("da", "before-noun", "だ>な", "end");
rule("da", "adverb", "だ>に", "end");
for (const spelled of ["じゃない", "ではない", "でない"]) rule(["da", "na-da"], "negative", `だ>${spelled}`, "nai");
rule(["da", "na-da"], "polite", "だ>です", "desu");
for (const spelled of ["ではありません", "じゃありません"]) rule("desu", "negative", `です>${spelled}`, "masen");
rule("desu", "past", "です>でした", "plain");
rule("desu", "tara", "です>でしたら", "end");
rule("desu", "te", "です>でして", "te");
rule("desu", "probably", "です>でしょう", "end");
rule("desu", "probably", "です>でしょ", "end");

rule("masu", "past", "ます>ました", "plain");
rule("masu", "tara", "ます>ましたら", "end");
rule("masu", "tari", "ます>ましたり", "end");
rule("masu", "te", "ます>まして", "te");
rule("masu", "negative", "ます>ません", "masen");
rule("masu", "volitional", "ます>ましょう", "end");
rule("masu", "volitional-short", "ます>ましょ", "end");
rule("masu", "shall-we", "ます>ましょっか", "end");
rule("masu", "command-polite", "ます>ませ", "end");
rule("masu", "command-polite", "ます>まし", "end");
rule("masu", "volitional-negative", "まい", "end");
rule("masen", "past", "でした", "plain");
rule("masen", "tara", "でしたら", "end");
rule("masen", "tari", "でしたり", "end");
rule("masen", "te", "で", "end");

rule("plain", "seems", "らしい", "adj-i");
rule("te-adj", "te-wa", "は", "end");
rule("te-adj", "te-wa-short", "て>ちゃ", "end");
rule(["te-adj", "te-nai"], "te-mo", "も", "end");

/** 言わないでください, 見ないでいる. */
const withoutDoing = (form: Form, endings: string, to: Kind) => { for (const ending of endings.split(" ")) rule("te-naide", form, ending, to); };
withoutDoing("ongoing", "いる 居る", "ongoing");
withoutDoing("in-advance", "おく", "v5k");
withoutDoing("for-me", "くれる", "v1-s");
withoutDoing("for-me", "くださる 下さる", "kudasaru");
withoutDoing("have-done", "もらう", "v5u");
withoutDoing("have-done", "いただく 頂く", "v5k");
withoutDoing("want-done", "ほしい 欲しい", "adj-i");
withoutDoing("please", "ください 下さい ちょうだい", "end");

/** What follows て, spelled both ways after 読んで and the like. */
const helper = (form: Form, endings: string, to: Kind, short = false) => {
  for (const ending of endings.split(" ")) for (const [te, d] of [["て", false], ["で", true]] as const) {
    const voiced = d ? ending.replace(/^./, (c) => ({ て: "で", と: "ど", ち: "じ" })[c] ?? c) : ending;
    rule("te", form, short ? `${te}>${voiced}` : voiced, to);
  }
};
helper("ongoing", "いる 居る", "ongoing");
helper("ongoing-short", "てる", "ongoing", true);
// 分かってんの: the る before の, だ and です. A negative is いない, or てへん in Kansai.
for (const [te, spoken] of [["て", "てん"], ["で", "でん"]]) rule("te", "ongoing-short", `${te}>${spoken}`, "end", "n");
helper("ongoing-humble", "おる", "v5r");
helper("ongoing-humble", "とる", "v5r", true);
helper("ongoing-respectful", "いらっしゃる", "v5aru");
helper("ongoing-respectful", "てらっしゃる", "v5aru", true);
helper("result", "ある", "result");
helper("completely", "しまう 仕舞う", "v5u");
helper("completely-short", "ちゃう ちまう", "v5u", true);
helper("in-advance", "おく 置く", "v5k");
helper("in-advance-short", "とく", "v5k", true);
helper("try", "みる 見る", "v1");
helper("going-on", "いく 行く", "v5k-s");
helper("going-on-short", "てく", "going-on short", true);
helper("coming", "くる 来る", "vk");
helper("for-me", "くれる 呉れる", "v1-s");
helper("for-me", "くださる 下さる", "kudasaru");
helper("for-others", "あげる 上げる さしあげる 差し上げる", "v1");
helper("for-others", "やる", "v5r");
helper("have-done", "もらう 貰う", "v5u");
helper("have-done", "いただく 頂く", "v5k");
helper("want-done", "ほしい 欲しい", "adj-i");
helper("yagaru", "やがる", "v5r");
helper("please", "ください 下さい ちょうだい", "end");
helper("te-wa", "は", "end");
helper("te-wa-short", "ちゃ", "end", true);
for (const [no, to] of [["いけない", "nai"], ["ならない", "nai"], ["いけません", "masen"], ["なりません", "masen"]] as const) {
  helper("must-not", `は${no}`, to);
  helper("must-not", `ちゃ${no}`, to, true);
}
helper("te-mo", "も", "end");

/** The letters a form can still lose to whatever follows it. */
const LOOSE: Partial<Record<Kind, number>> = { tai: 2, vs: 2, "vs-s": 2, vz: 2, vk: 2, v5aru: 3, kudasaru: 1, "v5r-i": 2, passive: 2, potential: 2, "v1-s": 2, ongoing: 1, ii: 2, nai: 2, masu: 2, desu: 2, "plain-i": 0, da: 1, "na-da": 1, te: 1, "te-adj": 1, "te-nai": 0, "te-naide": 0, humble: 2, de: 0, na: 0, taru: 0, noun: 0, plain: 0, end: 0, masen: 0 };
const LONGEST_CHAIN = 10;

/** Endings with a dictionary entry of their own, and one verb JMdict files as regular. */
const AUXILIARIES: Record<string, Kind> = { ます: "masu", です: "desu", だ: "da", たい: "tai", らしい: "adj-i", ない: "nai", ござる: "v5aru", 御座る: "v5aru" };

/** Adjectives that only happen to end in ない. They become 少なそう and 少なすぎる, never 少なさそう. */
const NOT_NEGATIVE = ["少ない", "すくない", "危ない", "あぶない", "きたない", "幼ない", "おさない", "切ない", "せつない", "はかない"];

/** JMdict's name for how an entry's word changes. None for a word that does not, or that only changes the way it did centuries ago. */
export function kindOf(pos: string, term: string): Kind | null {
  if (AUXILIARIES[term]) return AUXILIARIES[term];
  if (/^v5[kgstnbmru]$/.test(pos) || pos === "v5k-s" || pos === "v5u-s" || pos === "v5aru" || pos === "v5r-i" || pos === "v1" || pos === "v1-s" || pos === "vk" || pos === "vz") return pos as Kind;
  if (pos === "vn") return "v5n";
  if (pos === "vs-i") return "vs";
  if (pos === "vs-s") return "vs-s";
  if (pos === "vs") return "noun";
  // Any noun of doing takes する, though JMdict marks only some: お話しする, 扱いされる. One kanji alone is more likely part of a verb such as 罰する.
  if (pos === "n" && [...term].length > 1) return "noun";
  if (pos === "adj-ix") return "ii";
  if (pos === "adj-i" || pos === "aux-adj") return /(ない|無い)$/.test(term) && !NOT_NEGATIVE.includes(term) ? "nai" : "adj-i";
  if (pos === "adj-na") return "na";
  if (pos === "adj-t") return "taru";
  return null;
}

/** Whether an entry's word has any forms at all. */
export const conjugates = (term: string, partsOfSpeech: string[]) => partsOfSpeech.some((p) => kindOf(p, term) !== null);

/**
 * `term` with the given forms put on, one after another, or null where one
 * cannot follow another. Of several rules for a form, the first that `fits`.
 */
export function follow(term: string, kind: Kind, forms: Form[], fits: (rule: Rule, kind: Kind, word: string) => boolean): Step[] | null {
  const steps: Step[] = [];
  let word = term;
  for (const form of forms) {
    const r = RULES.get(kind)?.find((r) => r.form === form && word.endsWith(r.cut) && fits(r, kind, word));
    if (!r) return null;
    const from = word.length - r.cut.length;
    word = word.slice(0, from) + r.sound + r.add;
    steps.push({ form, text: word, from, cut: r.cut, sound: r.sound, add: r.add, note: r.note });
    kind = r.to;
  }
  return steps;
}

/** Every way from `term` to `text`. */
export function ways(text: string, term: string, partsOfSpeech: string[]): Step[][] {
  const found: Step[][] = [];
  const kinds = new Set(partsOfSpeech.map((p) => kindOf(p, term)).filter((k) => k !== null));
  const build = (word: string, kind: Kind, steps: Step[]) => {
    if (word === text && steps.length) found.push(steps);
    if (steps.length >= LONGEST_CHAIN) return;
    for (const r of RULES.get(kind) ?? []) {
      if (!word.endsWith(r.cut)) continue;
      const from = word.length - r.cut.length;
      const next = word.slice(0, from) + r.sound + r.add;
      // What nothing can change anymore has to be there in the text already.
      if (!text.startsWith(next.slice(0, Math.max(0, next.length - (LOOSE[r.to] ?? 1))))) continue;
      build(next, r.to, [...steps, { form: r.form, text: next, from, cut: r.cut, sound: r.sound, add: r.add, note: r.note }]);
    }
  };
  for (const kind of kinds) build(term, kind, []);
  return found;
}

/** Which step each letter of the finished word came from. What the word's own ending turned into still belongs to the word. */
function piecesOf(term: string, steps: Step[]): Piece[] {
  let owner: (Form | null)[] = [...term].map(() => null);
  for (const s of steps) {
    const kept = owner.slice(0, s.from);
    const own = owner[s.from] ?? kept.at(-1) ?? null;
    owner = [...kept, ...[...s.sound].map(() => own), ...[...s.add].map(() => s.form)];
  }
  const text = [...steps.at(-1)!.text];
  const pieces: Piece[] = [];
  let last = -1;
  text.forEach((c, i) => {
    if (last >= 0 && owner[i] === owner[i - 1]) pieces[last]!.text += c;
    else { pieces.push({ text: c, form: owner[i]! }); last++; }
  });
  return pieces;
}

/** Whether what stands around a word rules a reading out that its letters alone allow. */
function misread(steps: Step[], partsOfSpeech: string[], before: string, after: string): boolean {
  if (steps.some((s) => AFTER_O.includes(s.form)) && !/[おご御]$/.test(before)) return true;
  // Something was done and stays done, so it takes a verb with an object. The ある of 必要に応じてある程度 is another word.
  if (steps.some((s) => s.form === "result") && partsOfSpeech.includes("vi") && !partsOfSpeech.includes("vt")) return true;
  // The まと of 恐怖の的 in kana is a noun, not 待とう cut short.
  if (steps.at(-1)!.form === "volitional-short" && /^[でをがのには]/.test(after)) return true;
  if (steps.at(-1)!.form !== "negative-n") return false;
  // The old volitional, "about to": 泣かんばかり, 言わんとする. And 食べんの is as likely 食べるの as 食べないの.
  return /^(ばかり|と[すし]|がため|がごと)/.test(after) || (steps.at(-1)!.cut === "る" && !steps.at(-1)!.sound && /^(の|だ|です|じゃ|す|な)/.test(after));
}

/**
 * How `text` is made from `term`, or null when it is the word itself or cannot
 * be explained for certain. `before` and `after` are what it was said between.
 */
export function conjugation(text: string, term: string, partsOfSpeech: string[], before = "", after = ""): Conjugation | null {
  if (text === term) return null;
  const all = ways(text, term, partsOfSpeech);
  const distinct = [...new Map(all.map((steps) => [steps.map((s) => `${s.form}:${s.text}`).join(), steps])).values()];
  if (distinct.length !== 1) return null;
  const steps = distinct[0]!;
  if (misread(steps, partsOfSpeech, before, after)) return null;
  return { term, steps, pieces: piecesOf(term, steps) };
}
