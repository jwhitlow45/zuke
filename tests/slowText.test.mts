import assert from "node:assert/strict";
import { test } from "node:test";
import { saysOnly } from "../lib/cards";
import { plainReading } from "../lib/cardWords";
import { spread } from "../lib/furigana";
import { plainWords } from "../lib/learned";
import { placeFor } from "../lib/sources/ankiVoices";
import { readCard } from "../lib/sources/mochiCards";
import { join, type Connection } from "../lib/sources/types";
import { readJson3 } from "../lib/transcripts";
import { withoutForm } from "../lib/wordForm";
import { fromPage } from "../lib/wordCard";

/** Everybody waits while one text is read, and anybody can write one. Each of these took from seconds to hours with an expression that starts over at every letter. */
const LONG = 400_000;
const many = (piece: string) => piece.repeat(Math.ceil(LONG / piece.length));

function atOnce(name: string, read: (text: string) => unknown, ...texts: string[]) {
  test(name, async () => {
    for (const text of texts) {
      const from = performance.now();
      await read(text);
      const ms = performance.now() - from;
      assert.ok(ms < 1500, `${JSON.stringify(text.slice(0, 20))} took ${Math.round(ms)} ms`);
    }
  });
}

atOnce("a card full of marks that never close is read at once", plainWords, ...["<", "<rt>", "<style>", "[sound:", "[", "(", "【", "漢[", " ", "~", "<rt"].map((m) => `a${many(m)}b`));
atOnce("so are its reading, its sentence, and the form on it", (text) => { plainReading(text); saysOnly(text); withoutForm(text); }, ...["(", " ", "<", '<div class="zuke-form"', "&nbsp;"].map((m) => `a${many(m)}b`));
atOnce("so is a card of Mochi", (content) => readCard({} as Connection, { id: "1", content }), ...["[", "![", "[a](", "![](", "\n", "\n ", "@media/", "\n---", "-"].map((m) => `a${many(m)}b`));
atOnce("so is a template of Anki", (Back) => placeFor({ Card: { Front: "{{Word}}", Back } }, [{ name: "Notes", value: many("<") }]), ...["{", "{{", "{{#", "{{#a}}", "{{#Notes}}{{^Notes}}", "{{ ", "<!--", "<script>", "{{#a}}{{/b}}", " "].map((m) => `a${many(m)}b`));
atOnce("so is the title of a page", (page) => fromPage({ url: "https://tver.jp/1", page }), `a${many(" ")}b`, `a${many(" - ")}b`);
atOnce("so is a caption", (utf8) => readJson3({ events: [{ segs: [{ utf8 }] }] }), `a${many(" ")}b`, `a${many("\n")}b`);
atOnce("so is an address", (base) => join(base, "/x"), `${many("/")}x`);
atOnce("a long reading is divided at once", (kana) => spread("漢の字の漢の字の漢の字の漢の字!", kana), many("の"), `${many("の")}!`, many("あ"));

test("cutting takes out what the expressions took out", async () => {
  assert.deepEqual(plainWords('<ruby>食<rp>(</rp><rt class="x">た</rt><rp>)</rp></ruby>べる [sound:a.mp3]<br>読[よ]む（よむ）、~書く。'), ["食べる", "読む", "書く"]);
  assert.equal(plainReading("xíng (xing²)"), "xíng");
  assert.equal(saysOnly('<span lang="ja">今日は</span>&nbsp;<b>いい</b> 天気 a < b'), "今日は いい 天気 a < b");
  assert.deepEqual((await readCard({} as Connection, { id: "1", content: "# 食べる ![](@media/a.mp3)\n\n---\n\n- [to eat](https://example.com)\n- 1 < 2" })).fields.map((f) => f.trim()), ["食べる", "to eat\n1 < 2"]);
  assert.equal(join("http://a.example/x//", "/y"), "http://a.example/x/y");
  assert.deepEqual(readJson3({ events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: " あ \n い\n\nう " }] }] })[0]!.text, "あ い う");
});
