import assert from "node:assert/strict";
import { it } from "node:test";
import { cardLines } from "../lib/cardLines";

it("says what a card asks and answers in plain lines, however its deck writes it", () => {
  const front = `<style>.card { color: red; }</style><div class="word">食べる</div>`;
  assert.deepEqual(cardLines(front, `${front}<hr id=answer><div>たべる</div><div>to eat&nbsp;&amp; drink</div><p>パンを食べる。<br>I eat bread.</p>`),
    { title: "食べる", reading: "たべる", answer: "to eat & drink", rest: "パンを食べる。 · I eat bread." });
});

it("takes the reading from the kana above the kanji too", () => {
  const back = `<div><ruby>飲<rt>の</rt></ruby>む</div><div>drink</div><!-- a note --><script>var x = "<div>no</div>";</script>`;
  assert.deepEqual(cardLines("<div>飲む</div>", back), { title: "飲む", reading: "のむ", answer: "drink", rest: "" });
  // A question in kana already, and an answer with several ways to read it.
  assert.equal(cardLines("もっと", "もっと<hr>more").reading, null);
  assert.equal(cardLines("明日", "明日<br>あした、あす<br>tomorrow").reading, "あした、あす");
});

it("shows the rest of a long question, and has no lines for pictures and addresses", () => {
  assert.deepEqual(cardLines("〜けど<br>高いけど、買います。", "〜けど<br>高いけど、買います。<hr>But<br>https://example.com/watch?v=1"), { title: "〜けど", reading: null, answer: "But", rest: "高いけど、買います。" });
  assert.deepEqual(cardLines(`<img src="cat.jpg">`, `<img src="cat.jpg"><hr>猫`), { title: null, reading: null, answer: "猫", rest: "" });
});

it("is quick with a card made to be slow", () => {
  const started = performance.now();
  for (const bit of ["<", "<!--", "<ruby>", "<ruby><rt>", "&#", "<style>", "<br", " "]) cardLines(bit.repeat(200_000), bit.repeat(200_000));
  assert.ok(performance.now() - started < 4000);
});
