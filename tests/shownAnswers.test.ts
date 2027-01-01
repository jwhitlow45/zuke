import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canHide, isLast, nearestAnswer, shownAnswers } from "../lib/shownAnswers";

const named = (...labels: string[]) => labels.map((label) => ({ label }));
/** As each app has them, with the lowest one that says the card was known. */
const ANKI = { answers: named("Again", "Hard", "Good", "Easy"), known: 2, usual: 3 }, JPDB = { answers: named("Nothing", "Something", "Hard", "Okay", "Easy"), known: 3, usual: 4 }, WANIKANI = { answers: named("Neither", "Meaning", "Reading", "Both"), known: 4 };
const shown = ({ answers, known }: { answers: { label: string }[]; known: number }, ...hidden: string[]) => shownAnswers(answers, known, hidden);

describe("the answers that have a button", () => {
  it("are all of them until some are turned off", () => {
    assert.deepEqual([shown(ANKI), shown(ANKI, "Hard", "Easy"), shown(JPDB, "Something", "Hard", "Easy"), shown(WANIKANI, "Meaning", "Reading")], [[1, 2, 3, 4], [1, 3], [1, 4], [1, 4]]);
  });

  it("always have one for a card that was not known, and one for a card that was", () => {
    assert.deepEqual([shown(ANKI, "Again"), shown(ANKI, "Hard", "Good", "Easy"), shown(JPDB, "Nothing", "Something"), shown(WANIKANI, "Both")], [[1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4, 5], [1, 2, 3, 4]]);
    assert.deepEqual([1, 2, 3, 4].map((place) => isLast([1, 2, 3, 4], ANKI.known, place)), [true, false, false, false]);
    assert.deepEqual([1, 3].map((place) => isLast([1, 3], ANKI.known, place)), [true, true]);
    assert.deepEqual([1, 2, 4, 5].map((place) => isLast([1, 2, 4, 5], JPDB.known, place)), [false, false, false, false]);
    assert.deepEqual([1, 2, 4].map((place) => isLast([1, 2, 4], WANIKANI.known, place)), [false, false, true]);
  });

  it("go by the names of the app that is open", () => {
    assert.deepEqual(shown(ANKI, "Okay", "Something"), [1, 2, 3, 4]);
    // A card of WaniKani without a reading has two, and one of a lesson too.
    for (const two of [named("Wrong", "Right"), named("Not yet", "Learned")]) assert.deepEqual([canHide(two), shownAnswers(two, 2, ["Wrong", "Right", "Learned"])], [false, [1, 2]]);
  });
});

describe("the answer of the space bar", () => {
  it("is the usual one as long as it has a button", () => {
    assert.deepEqual([nearestAnswer(shown(ANKI), ANKI.known, ANKI.usual), nearestAnswer(shown(ANKI, "Hard"), ANKI.known, ANKI.usual), nearestAnswer(shown(JPDB, "Hard"), JPDB.known, JPDB.usual), nearestAnswer([1, 2], 2, 2)], [3, 3, 4, 2]);
  });

  it("is otherwise the nearest that says the card was known, never one that says it was not", () => {
    assert.deepEqual([nearestAnswer(shown(ANKI, "Good"), ANKI.known, ANKI.usual), nearestAnswer(shown(ANKI, "Hard", "Good"), ANKI.known, ANKI.usual), nearestAnswer(shown(JPDB, "Okay", "Hard"), JPDB.known, JPDB.usual), nearestAnswer(shown(ANKI, "Good", "Easy"), ANKI.known, ANKI.usual)], [2, 4, 5, 2]);
  });
});
