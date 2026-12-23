import type { Token } from "./japaneseWords";

/**
 * Which meaning of a particle is meant, told from the words around it. JMdict
 * lists up to 25 meanings for one, in an order that says nothing about the
 * sentence. Only what the grammar settles is answered: から after a verb is
 * because, and after a て form after. Where only the situation could tell, as
 * for the て that joins, nothing is said.
 *
 * Each meaning is a part of the text of JMdict's entry, so one that is worded
 * anew there is not found, rather than mistaken for another.
 */
const MEANINGS = {
  "ga-subject": [2028930, "indicates the subject"], "ga-but": [2028930, "but"], "ga-lead-in": [2028930, "used after an introductory remark"], "ga-soft": [2028930, "softens a statement"], "ga-regardless": [2028930, "regardless of"],
  "kara-start": [1002980, "indicates starting location or time"], "kara-because": [1002980, "after a verb or i-adjective"], "kara-after": [1002980, "after the -te form"], "kara-made": [1002980, "indicates constituency"], "kara-person": [1002980, "indicates origin of action"], "kara-now-that": [1002980, "now that"],
  "ni-at": [2028990, "indicates place or time"], "ni-to": [2028990, "indicates direction"], "ni-purpose": [2028990, "indicates purpose"], "ni-target": [2028990, "marks the target of an action"], "ni-outcome": [2028990, "marks the outcome of a change"],
  "ni-by": [2028990, "origin of action"], "ni-per": [2028990, "per"], "ni-manner": [2028990, "indicates manner of action"], "ni-decision": [2028990, "marks the item of a decision"], "ni-honorific": [2028990, "forms a honorific verb"],
  "de-place": [2028980, "indicates location of action"], "de-means": [2028980, "indicates means of action"], "de-so": [2028980, "so"],
  "to-quote": [1008490, "used for quoting"], "to-if": [1008490, "marks hypothetical condition"], "to-when": [1008490, "indicates natural or certain outcome"], "to-moment": [1008490, "as soon as"], "to-and": [1008490, "and"], "to-with": [1008490, "with"], "to-compared": [1008490, "marks the thing being compared to"], "to-outcome": [1008490, "marks the outcome of a change"],
  "ka-question": [2028970, "indicates a question"], "ka-embedded": [2028970, "indicates an embedded question"], "ka-or": [2028970, "as ...か...（か）"], "ka-some": [2028970, "after an interrogative"], "ka-amount": [2028970, "indicates a rough amount"],
  "no-possessive": [1469800, "indicates possessive"], "no-nominalizer": [1469800, "nominalizes verbs"], "no-question": [1469800, "indicates question"],
  "mo-both": [2028940, "both A and B"], "mo-even": [2028940, "used for emphasis"], "mo-even-if": [2028940, "even if"],
  "o-object": [2029010, "indicates direct object"], "o-through": [2029010, "indicates an area traversed"], "o-from": [2029010, "indicates point of departure"], "o-time": [2029010, "indicates time (period)"],
  "tte-quote": [2086960, "casual quoting particle"], "tte-as-for": [2086960, "equiv. of は topic marker"], "tte-said": [2086960, "abbr. of という"],
  "noni-although": [1009980, "although"], "noni-in-order": [1009980, "in order to"], "noni-if-only": [1009980, "if only"],
  "made-until": [1525680, "until (a time)"], "made-to": [1525680, "to (a place or person)"],
  "yori-than": [1013190, "than"], "yori-more": [1013190, "more"],
  "sa-assertion": [2029120, "indicates assertion"], "sa-er": [2029120, "er"], "sa-hearsay": [2029120, "indicates hearsay"],
  "na-do-not": [2029110, "prohibitive"], "kedo-but": [1004200, "but"], "kedo-though": [1004200, "sentence-final"],
} satisfies Record<string, [entry: number, text: string]>;

export type Meaning = keyof typeof MEANINGS;

const set = (words: string) => new Set(words.split(" "));
const SAYING = set("思う 言う いう 考える 聞く 書く 答える 信じる 感じる 叫ぶ 申す おっしゃる 仰る 述べる 主張 期待 予想 おもう みなす 見なす");
/** More that can be said or thought, where と could still be when or if. */
const REPORTING = set("分かる わかる 知る 気づく 気付く 決める 約束 伝える 教える 聞こえる 見える 認める 報じる 報告 発表 説明 判断 理解 想像 確信 仮定 心配 後悔 誓う 疑う 告げる 知らせる 付け加える 見なす 願う 祈る 望む 示す 証明 保証 噂 うわさ 記録 断言 指摘 訴える 話 呼ぶ 知らす 提案 脅す 尊敬 命じる 命令 勧める 頼む 言い張る 悟る 決心 決意 見積もる 見積る 判明 非難 尋ねる たずねる 熱望 電報 電話 錯覚 判決 予想 予測 予言 期待 恐れる 答える 返事 叫ぶ 宣言 誓約 自慢 批判 評価 推測 推定 結論 警告 忠告 注意 助言 文句 不平 感心 納得 同意 賛成 反対 強調 申し出る 申し込む 書く 記す 述べる 語る 読む 噂する 覚悟 自信 自覚 固執 弁解 言い訳 抗議 要求 要請 伝言 手紙 知らせ 打ち明ける 白状 認識 解釈 見込む 言明 明言 限る うぬぼれる 気がつく きめる 心 みなす 見る 見られる 感じ 感じる 意識 評判 信じる 名乗る 呼ばれる 認定 診断 想定 勘違い 誤解 覚える 思える 思い 考え 意見 見解 噂話 主張 証言 供述 判定 約する 定める 規定 指示 決定 決まる 固い 堅い 言える いえる 力説 説く こぼす 誤認 踏む みる みられる 結論づける 結論付ける ささやく つぶやく 呟く 愚痴 ぼやく 嘆く 励ます 慰める 褒める ほめる けなす 責める 叱る 怒鳴る どなる 歌う うたう 聞く きく 伺う 気 思い込む 思いこむ 思い出す 夢見る 占う 論じる 唱える 称する 訳す 訳 意味 示唆 暗示 ほのめかす 匂わせる 口 声 耳 話す 名付ける 名づける 書ける 読める 触れる 記述 引用 公表 表明 通知 連絡 広告 宣伝 報道 確認 確かめる 証す 突き止める 発見 見抜く 見破る 察する 踏まえる 前提 条件 位置付ける ごまかす 感づく 勘づく にらむ 睨む お願い 思わず");
const GOING = set("行く いく 来る くる 帰る 戻る 向かう 着く 到着 入る はいる 乗る のる 登る のぼる 届く 送る 移る 引っ越す 寄る 参る いらっしゃる 近づく 上がる");
const BEING = set("ある 有る いる 居る 住む すむ 泊まる 残る 座る 立つ 並ぶ おる 存在 滞在 暮らす 勤める");
const TELLING = set("言う 話す 伝える 教える 見せる 会う 出会う あげる 上げる くれる 頼む 答える 渡す 返す 相談 貸す 与える 尋ねる 謝る 紹介 電話 知らせる 話しかける 手伝う");
const RECEIVING = set("もらう 貰う いただく 頂く 教わる 習う 借りる 聞く");
/** What someone does to someone: 先生に叱られる. Things are written on and put on, too: 石に書かれている. */
const DONE_BY = set("だます 騙す 叱る しかる 怒る 殺す 殴る なぐる 打つ 蹴る 褒める ほめる 好く 好む 嫌う 笑う 言う いう 呼ぶ 襲う 噛む 刺す 盗む 奪う 起こす 誘う 頼む 追う 救う 使う 振る 抱く 守る 囲む 憎む 疑う 知る 雇う 轢く 引く 押す 踏む 飼う 送る 邪魔 尊敬 誤解 批判 招待 逮捕 紹介 影響 支配 説得");
const LEAVING = set("出る 離れる 去る 卒業 発つ 出発 退学 退職 退く 逃げ出す 抜け出す 飛び出す");
const PASSING = set("歩く 走る 通る 渡る 飛ぶ 曲がる 登る 散歩 横切る 通り抜ける 泳ぐ 横断 通過 旅行 歩き回る さまよう 下る 回る まわる 流れる");
/** With these を is a place left, passed or gone beyond, or time gone by. Which one takes more than the verb to tell. */
const MOVING = set("越える 過ぎる すぎる 抜ける 外れる 動く 進む 戻る 上がる 下りる 超える たつ 行く 来る 経る 巡る");
/** Gone down, not got off. */
const SLOPES = set("階段 坂 山 道 坂道 がけ 崖 丘 はしご");
const PLACES = set("ここ そこ あそこ どこ こちら そちら あちら 家 うち 学校 大学 高校 会社 部屋 店 お店 駅 公園 図書館 国 町 街 村 外 海 山 川 病院 教室 東京 日本 アメリカ 京都 大阪 台所 庭 空港 ホテル レストラン 銀行 警察 事務所 工場 世界 近所 田舎 都会 海外 中国 イギリス フランス 図書室 市場 スーパー コンビニ カフェ 喫茶店 動物園 映画館 美術館 劇場 食堂 寮 アパート 会場 島 森 湖 通り 道 道路 屋上 地下 現地 店内 国内 県 市 区");
const TOOLS = set("車 電車 バス 自転車 飛行機 タクシー 船 地下鉄 新幹線 バイク 電話 メール 手紙 手 箸 ペン 鉛筆 ナイフ フォーク はさみ 日本語 英語 中国語 韓国語 フランス語 ドイツ語 スペイン語 現金 カード パソコン 携帯 スマホ ネット インターネット 徒歩 ひらがな カタカナ 漢字 ローマ字 言葉");
const MOMENTS = set("時 日 月 年 分 秒 曜日 週 週間 朝 昼 夜 晩 夕方 午前 午後 夏 冬 春 秋 前 後 頃 ころ とき 時間 時代 世紀 年代 週末 月末 年末 昨日 今日 明日 今 昔 今朝 今夜 昨夜 最初 最後 先週 来週 今週 去年 来年 今年 先月 来月 今月 子供 小さい頃 夏休み 冬休み 誕生日 月曜日 火曜日 水曜日 木曜日 金曜日 土曜日 日曜日 クリスマス");
const PEOPLE = set("私 僕 俺 君 彼 彼女 あなた 誰 だれ 人 友達 友人 先生 父 母 兄 弟 姉 妹 親 両親 子供 妻 夫 息子 娘 学生 生徒 医者 社長 上司 みんな 皆 家族 彼ら 私たち さん くん 君 ちゃん 様 達 たち ら 氏 警察 犬 猫");
const ASKING = set("何 なに 誰 だれ どなた どこ いつ どれ どちら いくつ いくら なぜ どう どんな どの なん どうして どっち 何故");
const WONDERING = set("分かる わかる 知る どうか 教える 尋ねる 覚える 忘れる 疑問 決める 考える 確かめる 聞く 見る 説明 想像");
const OF_WHAT = set("人 感じ こと 事 やつ もの 物 名前 意味 話 言葉 ところ 子 曲 映画 本 店 訳 わけ 単語");

const verbal = (t: Token | undefined) => t !== undefined && ["動詞", "形容詞", "助動詞"].includes(t.pos);
/** A word that can end a sentence: 食べる, 食べた, 寒い, です. */
const whole = (t: Token | undefined) => verbal(t) && t!.form === "基本形";
/** た, and the だ of 死んだ, which is not the だ of 本だ. */
const past = (t: Token | undefined) => t?.type === "特殊・タ";
const nominal = (t: Token | undefined) => t !== undefined && t.pos === "名詞";
const mark = (t: Token | undefined) => t === undefined || t.pos === "記号";
const word = (t: Token) => (t.base === "*" ? t.surface : t.base);

/** What the particle at `at` means here, more than one where the sentence allows both. Empty where the words around it do not settle it. */
export function meantHere(tokens: Token[], at: number): Meaning[] {
  const t = tokens[at]!;
  const [prev, next] = [tokens[at - 1], tokens[at + 1]];
  if (t.pos !== "助詞" && !(t.surface === "の" && t.detail === "非自立") && !(t.surface === "で" && t.pos === "接続詞")) return [];
  if (!prev && t.surface !== "で") return [];
  const ends = mark(next);
  const stops = next !== undefined && /^[。.!?！？]/.test(next.surface);
  const asked = next !== undefined && /^[?？]/.test(next.surface);
  const isOf = (words: Set<string>, token: Token | undefined) => token !== undefined && (words.has(word(token)) || words.has(token.surface));
  /** The verb that follows, past an adverb: the 行く of 学校にすぐ行く. */
  const verb = [next, next?.pos === "副詞" ? tokens[at + 2] : undefined].find((n) => n?.pos === "動詞" || (n?.pos === "名詞" && n.detail === "サ変接続"));
  /** The verb after a thing it is done to: the あげる of 友達に本をあげる. */
  const object = !verb && nominal(next) ? tokens.slice(at + 2, at + 5) : [];
  const handed = object[0]?.surface === "を" && object[1]?.pos === "動詞" ? object[1] : undefined;
  const passive = verb && verb.type.startsWith("五段") && tokens[tokens.indexOf(verb) + 1]?.base === "れる";
  switch (t.surface) {
    case "が":
      if (nominal(prev) || prev!.pos === "助詞") return stops ? [] : ["ga-subject"];
      // 行こうが行くまいが, whether or not. After だろう and でしょう it is but.
      if (["う", "よう", "まい"].includes(prev!.surface)) return ["だ", "です", "ます"].includes(tokens[at - 2]?.base ?? "") ? ["ga-but"]
        : tokens.some((n, i) => (i !== at && n.surface === "が" && ["う", "よう", "まい"].includes(tokens[i - 1]?.surface ?? "")) || (i < at && isOf(ASKING, n))) ? ["ga-regardless"] : [];
      if (!whole(prev)) return [];
      if (ends && !(next && /^[、,]/.test(next.surface))) return stops || !next ? ["ga-soft"] : [];
      // 話があるんですが leads up to something, as 先ほど言いましたが and でしたがどうでしたか do. It takes nothing back.
      if (["ん", "の"].includes(tokens[at - 2]?.surface ?? "")) return [];
      return isOf(ASKING, next) || tokens.slice(Math.max(0, at - 4), at).some((n) => ["申す", "失礼", "言う", "話す", "話", "すみません"].includes(word(n))) ? ["ga-lead-in"] : ["ga-but"];
    case "けど": case "けれど": case "けれども":
      return whole(prev) ? (stops || !next ? ["kedo-though"] : ["kedo-but"]) : [];
    case "から":
      if (prev!.pos === "助詞" && prev!.detail === "接続助詞" && ["て", "で"].includes(prev!.surface)) return ["kara-after"];
      if (whole(prev)) return next?.surface === "に" ? (tokens[at + 2]?.surface === "は" ? ["kara-now-that"] : []) : ends || next?.surface === "と" || next?.surface === "って" || next?.surface === "こそ" ? (next && /^[、,]/.test(next.surface) ? ["kara-because"] : []) : ["kara-because"];
      if (!nominal(prev)) return [];
      if (["作る", "つくる", "できる", "出来る", "成る", "なる"].includes(verb ? word(verb) : "")) return isOf(PLACES, prev) || isOf(MOMENTS, prev) || isOf(PEOPLE, prev) ? [] : ["kara-made"];
      if (isOf(PEOPLE, prev)) return isOf(RECEIVING, verb ?? handed) || passive ? ["kara-person"] : [];
      if (isOf(PLACES, prev) || isOf(MOMENTS, prev) || ["地域", "副詞可能"].includes(prev!.kind) || tokens.slice(at + 1, at + 5).some((n) => n.surface === "まで")) return ["kara-start"];
      return [];
    case "に": {
      if (t.detail !== "格助詞" && t.detail !== "副詞化") return [];
      const goes = isOf(GOING, verb);
      if (prev!.pos === "動詞" && prev!.form.startsWith("連用")) {
        if (word(verb ?? t) === "なる" && ["お", "ご"].includes(tokens[at - 2]?.surface ?? "")) return ["ni-honorific"];
        return goes || ["出かける", "出る"].includes(verb ? word(verb) : "") ? ["ni-purpose"] : [];
      }
      if (!nominal(prev) || ["の", "気", "絶対", "一緒"].includes(prev!.surface)) return [];
      if (next?.pos === "動詞" && word(next) === "なる") return tokens[at - 2]?.surface === "お" || tokens[at - 2]?.surface === "ご" || /^[おご]/.test(prev!.surface) ? [] : ["ni-outcome"];
      if (next?.pos === "動詞" && word(next) === "する") return ["こと", "これ", "それ", "あれ", "どれ", "何", "どちら", "どっち"].includes(prev!.surface) ? ["ni-decision"] : [];
      if (prev!.detail === "形容動詞語幹") return next?.pos === "動詞" && !isOf(BEING, next) && !["あう", "会う", "遭う", "戻す", "陥る"].includes(word(next)) ? ["ni-manner"] : [];
      if (prev!.detail === "非自立" || ["ため", "よう", "おかげ", "代わり", "ほか", "他"].includes(prev!.surface)) return [];
      if (next?.detail === "数") return ["日", "週", "月", "年", "週間", "年間", "度", "つき", "か月", "ヶ月", "カ月"].includes(prev!.surface) ? ["ni-per"] : [];
      if (isOf(MOMENTS, prev) && !isOf(GOING, next) && !["備える", "なる", "する"].includes(next ? word(next) : "")) return ["ni-at"];
      if (goes) return prev!.detail !== "サ変接続" ? ["ni-to"] : isOf(set("行く いく 来る くる 参る いらっしゃる"), verb) ? ["ni-purpose"] : [];
      if (passive && isOf(DONE_BY, verb) && !isOf(PLACES, prev) && !["次", "最後", "最初", "間", "上", "中"].includes(prev!.surface)) return ["ni-by"];
      if (isOf(PEOPLE, prev)) return isOf(TELLING, verb ?? handed) ? ["ni-target"] : isOf(set("もらう 貰う 教わる 習う 借りる"), verb ?? handed) ? ["ni-by"] : [];
      return isOf(BEING, next) ? ["ni-at"] : [];
    }
    case "で":
      if (t.pos === "接続詞") return mark(prev) || prev!.pos === "感動詞" ? ["de-so"] : [];
      if (t.detail !== "格助詞" || !nominal(prev) || ["は", "も", "ある", "ない", "なく"].includes(next?.surface ?? "") || (next && ["ある", "ない", "ござる"].includes(word(next)))) return [];
      if (isOf(TOOLS, prev)) return ["de-means"];
      return isOf(PLACES, prev) || prev!.kind === "地域" ? ["de-place"] : [];
    case "と":
      if (isOf(SAYING, verb) && !(isOf(PEOPLE, prev) && !["思う", "言う"].includes(word(verb!)))) return ["to-quote"];
      // Not the と of 食べようとする, to try to.
      if (["う", "よう", "まい"].includes(prev!.surface)) return [];
      if (whole(prev)) {
        const comma = next !== undefined && /^[、,]/.test(next.surface);
        if ((ends && !comma) || ["助詞", "接続詞"].includes(next!.pos) || next!.surface === "で") return [];
        // Nothing that has happened can be a condition, so past た it is what was said or thought: 終わったと父が教えてくれた.
        if (past(prev)) return comma || word(next!) === "する" ? [] : ["to-quote"];
        // 話によると is according to it. And 来ると私に約束した was said, though that verb is far off.
        // A polite one ends what somebody says more often than it sets a condition.
        if (["よる", "ます", "です"].includes(prev!.base) || tokens.slice(at + 1, at + 10).some((n) => isOf(SAYING, n) || isOf(REPORTING, n))) return [];
        // 率直に言うと is if I may say so.
        if (["ない", "言う"].includes(prev!.base) || ["いけ", "いけない"].includes(next!.surface)) return ["to-if"];
        // What came of it has happened, so there is no if about it: ネジを回すと水が吹き出した.
        const end = tokens.findIndex((n, i) => i > at && /^[。.!?！？]/.test(n.surface));
        const happened = end > 0 && past(tokens[end - 1]);
        // Only something done brings that about. A state before it is most often what somebody thought: 天才だと錯覚していた.
        // The と of 〜と同時に and 〜と同様 joins, and とする supposes.
        if (["同時", "同時に", "同様", "同様に", "する", "共", "とも"].includes(word(next!))) return [];
        const state = prev!.pos !== "動詞" || ["ある", "いる", "できる"].includes(prev!.base);
        // An explaining のだ is what somebody says, and never a condition.
        if (state && (happened || (prev!.base === "だ" && ["の", "ん"].includes(tokens[at - 2]?.surface ?? "")) || (prev!.base === "ある" && tokens[at - 2]?.surface === "で"))) return [];
        return happened ? ["to-moment"] : ["to-when", "to-if"];
      }
      if (!nominal(prev)) return [];
      if (next && ["同じ", "違う", "比べる", "似る", "異なる", "等しい", "比較", "違い"].includes(word(next))) return ["to-compared"];
      if (next?.pos === "動詞" && word(next) === "なる") return ["to-outcome"];
      if (verb && isOf(set("話す 会う 結婚 別れる 付き合う 遊ぶ 行く いく 住む 戦う 喧嘩 話 踊る 暮らす 相談 握手 離婚 婚約 約束 食事 競争"), verb)) return ["to-with"];
      if (next?.surface === "一緒" || next?.surface === "いっしょ" || next?.surface === "共に" || next?.surface === "ともに") return ["to-with"];
      // 中国と外交関係がある is with China. Two things that something is done to, or that are something, are "and".
      return nominal(next) && !["副詞可能", "サ変接続", "形容動詞語幹"].includes(next!.detail) && !isOf(PEOPLE, prev) && prev!.kind !== "人名" && prev!.kind !== "組織" && ["を", "は", "で", "や", "など", "と"].includes(tokens.slice(at + 2).find((n) => n.pos !== "名詞")?.surface ?? "") ? ["to-and"] : [];
    case "か":
      if (nominal(prev) && prev!.detail === "代名詞" && isOf(ASKING, prev) && !stops) return ["ka-some"];
      if (prev!.detail === "接尾" && tokens.slice(Math.max(0, at - 4), at).some((n) => n.surface === "何" || n.surface === "幾")) return stops ? [] : ["ka-amount"];
      if (["ん", "う", "よう"].includes(prev!.surface) || prev!.base === "ない") return [];
      if ((isOf(WONDERING, next) && !["です", "ます"].includes(prev!.base)) || (next?.surface === "どう" && tokens[at + 2]?.surface === "か")) return ["ka-embedded"];
      if (asked) return ["ka-question"];
      // What he will buy, in 何を買うか決めた. A polite か ends its sentence, even where captions show no mark.
      if (whole(prev) && !["です", "ます"].includes(prev!.base) && !ends && !["ね", "な", "よ", "の", "と", "も"].includes(next!.surface) && tokens.slice(Math.max(0, at - 8), at).some((n) => isOf(ASKING, n))) return ["ka-embedded"];
      return nominal(prev) && nominal(next) && !["非自立", "形容動詞語幹", "代名詞", "特殊"].includes(prev!.detail) && !isOf(ASKING, prev) && !isOf(ASKING, next) ? ["ka-or"] : [];
    case "の":
      if (verbal(prev)) return asked ? ["no-question"] : next?.pos === "助詞" && ["が", "は", "を", "も", "に"].includes(next.surface) ? ["no-nominalizer"] : [];
      return nominal(prev) && nominal(next) && !["形容動詞語幹", "サ変接続", "非自立"].includes(next!.detail) ? ["no-possessive"] : [];
    case "も": {
      if (prev!.pos === "助詞" && ["て", "で"].includes(prev!.surface) && prev!.detail === "接続助詞") return ["いい", "良い", "よい", "よろしい", "構う", "かまう", "大丈夫"].includes(next ? word(next) : "") ? [] : ["mo-even-if"];
      if (!nominal(prev)) return [];
      const other = [...tokens.keys()].some((i) => i !== at && Math.abs(i - at) <= 4 && tokens[i]!.surface === "も" && tokens[i]!.pos === "助詞" && nominal(tokens[i - 1]) && !tokens.slice(Math.min(i, at) + 1, Math.max(i, at)).some((n) => n.pos === "動詞" || n.pos === "記号"));
      if (other) return ["mo-both"];
      return prev!.detail === "接尾" && tokens[at - 2]?.detail === "数" && prev!.kind === "助数詞" ? ["mo-even"] : [];
    }
    case "を": {
      const does = verb ?? undefined;
      if (!does) return [];
      if (tokens.slice(tokens.indexOf(does) + 1, tokens.indexOf(does) + 3).some((n) => ["せる", "させる"].includes(n.base))) return [];
      if (isOf(MOVING, does)) return [];
      if (word(does) === "降りる") return isOf(SLOPES, prev) ? ["o-through"] : ["o-from"];
      if (isOf(LEAVING, does)) return ["o-from"];
      if (isOf(PASSING, does)) return ["o-through"];
      return isOf(set("過ごす すごす"), does) ? ["o-time"] : ["o-object"];
    }
    case "って":
      if (isOf(SAYING, next)) return ["tte-quote"];
      // 意味わかんない makes no sense, whatever って follows.
      if (nominal(prev) && isOf(OF_WHAT, next)) return next!.surface === "意味" && !["助詞", "助動詞"].includes(tokens[at + 2]?.pos ?? "") ? [] : ["tte-said"];
      return nominal(prev) && next && (next.pos === "形容詞" || isOf(ASKING, next) || next.detail === "形容動詞語幹") ? ["tte-as-for"] : [];
    case "のに":
      if (prev!.pos === "動詞" && prev!.form === "基本形") return next && ["時間", "必要", "便利", "使う", "かかる", "役立つ", "十分", "最適"].includes(word(next)) ? ["noni-in-order"] : [];
      if (["いい", "良い", "よい"].includes(prev!.base)) return ends || ["な", "なあ", "なぁ", "ね", "と"].includes(next!.surface) ? ["noni-if-only"] : [];
      // The の and に of 終わったのに気がつく and するのに違いない are two.
      return !ends && next!.pos !== "助詞" && !["気", "違い", "ちがい", "違いない"].includes(next!.surface) && (whole(prev) || prev!.surface === "な") ? ["noni-although"] : ends && next && /^[、,]/.test(next.surface) ? ["noni-although"] : [];
    case "まで":
      if (prev!.pos === "動詞" && prev!.form === "基本形") return ["made-until"];
      if (!nominal(prev)) return [];
      return isOf(MOMENTS, prev) ? ["made-until"] : isOf(PLACES, prev) || prev!.kind === "地域" ? ["made-to"] : [];
    case "より":
      if (next && (next.pos === "形容詞" || next.detail === "形容動詞語幹" || next.pos === "副詞")) return nominal(prev) ? ["yori-than"] : ["は", "に", "を", "が"].includes(prev!.surface) || mark(prev) ? ["yori-more"] : [];
      return next && ["も", "ほう", "方"].includes(next.surface) ? ["yori-than"] : [];
    case "さ":
      if (t.detail !== "終助詞") return [];
      if (stops || !next) return prev!.surface === "って" ? ["sa-hearsay"] : ["sa-assertion"];
      return prev!.surface !== "の" && (prev!.pos === "助詞" || prev!.pos === "接続詞" || prev!.pos === "フィラー") ? ["sa-er"] : [];
    case "な":
      return t.detail === "終助詞" && prev!.pos === "動詞" && prev!.form === "基本形" && next && (next.surface === "よ" || /^[!！]/.test(next.surface)) ? ["na-do-not"] : [];
  }
  return [];
}

/** The meanings of a dictionary entry with the ones that fit first, and how many those are. */
export function fittingFirst<S extends { glosses: string[]; notes: string[] }>(entry: number, senses: S[], meanings: Meaning[]): { senses: S[]; fitting: number } {
  const fitting = meanings.flatMap((m) => {
    const [id, text] = MEANINGS[m];
    // A short one such as "if" is a whole gloss, not a part of some other.
    return id === entry ? senses.filter((s) => [...s.glosses, ...s.notes].some((t) => (text.length <= 7 ? t === text : t.includes(text)))).slice(0, 1) : [];
  });
  return { senses: [...fitting, ...senses.filter((s) => !fitting.includes(s))], fitting: fitting.length };
}
