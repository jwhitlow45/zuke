import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { playsAgain, playsAlone, soundsOn, type CardSound } from "../lib/cardAudio";

const sound = (url: string, front = false): CardSound => ({ url, say: null, lang: "", front });
const names = (sounds: CardSound[] | null) => sounds && sounds.map((s) => s.url).join(" ");

describe("the audio of a card", () => {
  // As in Anki, the back has the sound of the front marked as such, and here the same file once more.
  const sounds = { front: [sound("word")], back: [sound("word", true), sound("word"), sound("sentence")] };
  const card = { autoplay: true, replays: true };

  it("plays with the side it is on, unless the deck says otherwise", () => {
    const usual = { ...card, play: "usual" } as const;
    assert.deepEqual([names(playsAlone("front", usual, sounds)), names(playsAlone("back", usual, sounds))], ["word", "word sentence"]);
    assert.deepEqual([names(playsAgain("back", usual, sounds)), names(playsAgain("back", { ...usual, replays: false }, sounds))], ["word word sentence", "word sentence"]);
    assert.equal(playsAlone("front", { ...usual, autoplay: false }, sounds), null);
  });

  it("lets the sound of a question finish when the answer has none of its own", () => {
    assert.equal(playsAlone("back", { ...card, play: "usual" }, { front: [sound("word")], back: [sound("word", true)] }), null);
  });

  it("plays all of it once before the answer, and lets it finish when the answer shows", () => {
    // Chosen for the deck here, it plays even where Anki is set not to.
    const before = { autoplay: false, replays: false, play: "before" } as const;
    assert.deepEqual([names(playsAlone("front", before, sounds)), playsAlone("back", before, sounds)], ["word sentence", null]);
    assert.deepEqual([names(playsAgain("front", before, sounds)), names(playsAgain("back", before, sounds))], ["word sentence", "word sentence"]);
  });

  it("plays all of it once after the answer", () => {
    const after = { ...card, play: "after" } as const;
    assert.deepEqual([playsAlone("front", after, sounds), names(playsAlone("back", after, sounds))], [null, "word sentence"]);
    assert.equal(names(playsAgain("front", after, sounds)), "word");
  });

  it("has one button for each sound, those of the question first, wherever they are on the card", () => {
    const mixed = { front: [sound("word")], back: [sound("sentence"), sound("word"), sound("slow"), sound("sentence")] };
    assert.deepEqual([names(soundsOn("front", "usual", mixed)), names(soundsOn("back", "usual", mixed))], ["word", "word sentence slow"]);
    // Played with the question, they can be played again there too.
    assert.equal(names(soundsOn("front", "before", mixed)), "word sentence slow");
  });
});
