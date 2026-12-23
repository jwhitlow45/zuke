import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tokenizeLines } from "../lib/japaneseWords.ts";
import { fittingFirst, meantHere } from "../lib/particles.ts";

/** The meanings of the particle right after the bar. */
async function meant(marked: string) {
  const at = marked.indexOf("|");
  const tokens = await tokenizeLines(marked.replace("|", ""), []);
  return meantHere(tokens, tokens.findIndex((t) => t.start === at)).join();
}

describe("what a particle means where it stands", () => {
  const cases: Record<string, Record<string, string>> = {
    "after a noun or after a verb": {
      "彼|が来た": "ga-subject", "行ったが、|誰もいなかった": "", "行きたい|が行けない": "ga-but", "先ほども言いました|が日本では": "ga-lead-in", "聞きたいことがあるんです|が、": "", "お願いしたいのです|が。": "ga-soft",
      "東京|から来た": "kara-start", "寒い|から行かない": "kara-because", "食べて|から寝る": "kara-after", "牛乳|から作る": "kara-made", "友達|から借りた": "kara-person", "見る|からに": "",
      "食べる|のが好き": "no-nominalizer", "私|の本": "no-possessive", "どうした|の？": "no-question",
      "駅|まで歩く": "made-to", "明日|まで待つ": "made-until", "終わる|まで待つ": "made-until",
    },
    "by the verb that follows": {
      "学校|に行く": "ni-to", "食べ|に行く": "ni-purpose", "医者|になる": "ni-outcome", "東京|に住んでいる": "ni-at", "3時|に起きる": "ni-at", "先生|に叱られた": "ni-by", "友達|に本をあげる": "ni-target", "週|に2回": "ni-per", "行くこと|にした": "ni-decision", "静か|に歩く": "ni-manner",
      "家|を出る": "o-from", "公園|を歩く": "o-through", "階段|を降りる": "o-through", "電車|を降りる": "o-from", "休日|を過ごす": "o-time", "本|を読む": "o-object", "子供|を行かせる": "",
      "いい|と思う": "to-quote", "終わった|と父が教えてくれた": "to-quote", "春になる|と咲く": "to-when,to-if", "急がない|と遅れる": "to-if", "駅に着く|とすぐ雨が降った。": "to-moment", "率直に言う|と、君は古い。": "to-if", "自分は天才だ|と錯覚していた。": "", "暑い|と腐りやすい": "to-when,to-if", "厳しい|と同時に優しい": "", "友達が死んだ|と聞いた": "to-quote", "来る|と約束した": "", "友達|と話す": "to-with", "私の|と同じ": "to-compared", "父|と同じ": "to-compared", "塩|と砂糖を混ぜる": "to-and", "中国|と関係がある": "",
      "学校|で勉強する": "de-place", "電車|で行く": "de-means", "彼は学生|で、": "",
    },
    "in pairs, with numbers, and with question words": {
      "父|も母も元気": "mo-both", "3時間|も待った": "mo-even", "雨が降って|も行く": "mo-even-if", "食べて|もいい": "", "私|も行く": "",
      "誰|か来た": "ka-some", "何人|かいる": "ka-amount", "コーヒー|か紅茶": "ka-or", "何を買う|か決めた": "ka-embedded", "行きます|か？": "ka-question",
    },
    "as people speak": {
      "これ|って何？": "tte-as-for", "行く|って言ってた": "tte-quote", "田中|って人": "tte-said", "動物|って意味わかんない": "", "なんか|さ、昨日": "sa-er", "そんなもの|さ。": "sa-assertion", "大丈夫|さ。": "",
      "行く|な！": "na-do-not", "疲れた|のに眠れない": "noni-although", "行けばいい|のに。": "noni-if-only", "買う|のに必要": "noni-in-order", "行きたい|けど時間がない": "kedo-but", "行きたいんだ|けど。": "kedo-though",
    },
  };
  for (const [how, of] of Object.entries(cases)) {
    it(`tells it ${how}`, async () => assert.deepEqual(Object.fromEntries(await Promise.all(Object.keys(of).map(async (c) => [c, await meant(c)]))), of));
  }

  it("puts the meaning first in the entry it belongs to, and leaves any other as it was", () => {
    const senses = [{ glosses: ["from"], notes: ["indicates starting location or time"] }, { glosses: ["because", "since"], notes: ["after a verb or i-adjective; だ～ after a noun"] }];
    assert.deepEqual(fittingFirst(1002980, senses, ["kara-because"]), { senses: [senses[1], senses[0]], fitting: 1 });
    assert.deepEqual(fittingFirst(1, senses, ["kara-because"]), { senses, fitting: 0 });
    // Worded anew in a later JMdict, it is not found rather than guessed at.
    assert.deepEqual(fittingFirst(1002980, senses, ["kara-after"]), { senses, fitting: 0 });
    // The gloss "if", not the "if" in some other meaning.
    const to = [{ glosses: ["as if"], notes: [] }, { glosses: ["with"], notes: ["indicates target of action"] }, { glosses: ["and"], notes: [] }];
    assert.equal(fittingFirst(1008490, to, ["to-and"]).senses[0], to[2]);
  });
});
