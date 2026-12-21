import type { NewEntry } from "../entries";
import { plural } from "../format";
import { languageName, normalizeLanguage } from "../languages";
import { requestJson } from "../net";
import { dayStart, localDay } from "../time";
import { cardFields, type CardField, type SavedWord } from "../cards";
import { AUTOMATIC, str, WordRefused, type Connection, type PollResult, type Source } from "./types";

/**
 * Anki, through the AnkiConnect add-on.
 *
 * AnkiConnect only answers while Anki is open on a computer, but Anki syncs its
 * full review history, so reviews done on a phone arrive the next time the
 * desktop app opens. Nothing is lost in between.
 */

async function call<T>(c: Connection, action: string, params: Record<string, unknown> = {}): Promise<T> {
  const reply = await requestJson<{ result: T; error: string | null }>(str(c.config, "url"), {
    allowPrivate: c.allow_private,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, version: 6, params, ...(c.secret ? { key: c.secret } : {}) }),
    timeoutMs: 30_000,
  });
  if (reply.error) throw new Error(`Anki: ${reply.error}`);
  return reply.result;
}

/** reviewTime, cardID, usn, buttonPressed, newInterval, previousInterval, newFactor, reviewDuration, reviewType */
type Review = [number, number, number, number, number, number, number, number, number];

/** How far back to recount. Reviews made on a phone can arrive days late. */
const RECOUNT_DAYS = 14;

export const deckMap = (config: Record<string, unknown>): Record<string, string> => {
  const decks: Record<string, string> = {};
  if (config.decks && typeof config.decks === "object") {
    for (const [deck, language] of Object.entries(config.decks)) {
      const code = normalizeLanguage(String(language));
      if (code) decks[deck] = code;
    }
  }
  return decks;
};

const NOTE_TYPE = "Zuke";
const NOTE_FIELDS = ["Word", "Reading", "Meaning", "Sentence", "Source", "Picture"];

/** The sentence is the question, because that is how the word was met. */
const createNoteType = (c: Connection) =>
  call(c, "createModel", {
    modelName: NOTE_TYPE,
    inOrderFields: NOTE_FIELDS,
    css: ".card { font: 22px system-ui, sans-serif; text-align: center; line-height: 1.6; max-width: 32em; margin: 0 auto; padding: 12px }\n.word { font-size: 40px; font-weight: 700 }\n.quiet { opacity: .65; font-size: 18px }\nb { color: #4a5bd0 }\n.nightMode b { color: #8b99f5 }\nimg { max-width: 100%; border-radius: 12px }",
    cardTemplates: [{ Name: "Recognize", Front: '<div class="word">{{Word}}</div>\n<div>{{Sentence}}</div>', Back: '{{FrontSide}}\n<hr id="answer">\n<div>{{Reading}}</div>\n<div>{{Meaning}}</div>\n{{Picture}}\n<div class="quiet">{{Source}}</div>' }],
  });

/** What people call these fields in the note types they already have. */
const FIELD_NAMES: Record<CardField, RegExp> = {
  word: /^(word|expression|vocab(ulary)?|term|target ?word|kanji|hanzi|front|key)$/i,
  reading: /^((word|expression|vocab) ?reading|reading|kana|pinyin|pronunciation|romanization)$/i,
  meaning: /^(meaning|(main|primary)? ?definitions?|glossary|english|translation|(word|vocab) ?meaning|back)$/i,
  sentence: /^(sentence|context|example( ?sentence)?|expression ?sentence)$/i,
  source: /^(source|misc ?info|notes?|reference)$/i,
  picture: /^(picture|image|screenshot|photo)$/i,
};

/** Fills somebody's own note type by the names of its fields. Null when its first field is not one of ours, since Anki refuses a note without it. */
export function fillFields(names: string[], word: SavedWord): Record<string, string> | null {
  const values = cardFields(word);
  const filled: Record<string, string> = {};
  const placed = new Set<CardField>();
  for (const name of names) {
    const role = (Object.keys(FIELD_NAMES) as CardField[]).find((r) => !placed.has(r) && FIELD_NAMES[r].test(name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ").trim()));
    if (!role) continue;
    placed.add(role);
    filled[name] = values[role];
  }
  if (!names[0] || !filled[names[0]]) return null;
  // A plain front and back card has nowhere else to put these.
  const back = names.find((n) => filled[n] === values.meaning);
  if (back) filled[back] = [placed.has("reading") ? "" : values.reading, values.meaning, placed.has("sentence") ? "" : values.sentence].filter(Boolean).join("<br><br>");
  return filled;
}

export const anki: Source = {
  intervalSeconds: 300,

  async test(c) {
    const [decks, noteTypes] = await Promise.all([call<string[]>(c, "deckNames"), call<string[]>(c, "modelNames")]);
    decks.sort();
    return {
      message: `Connected. Found ${plural(decks.length, "deck")}.`, decks,
      wordDecks: [{ id: AUTOMATIC, name: "Zuke deck for each language" }, ...decks.map((d) => ({ id: d, name: d }))],
      noteTypes: noteTypes.filter((n) => n !== NOTE_TYPE).sort(),
    };
  },

  async poll(c, { timezone, dayStartHour }) {
    const chosen = deckMap(c.config);
    if (Object.keys(chosen).length === 0) return {};
    const all = await call<string[]>(c, "deckNames");
    const since = c.state.synced ? dayStart(new Date(Date.now() - RECOUNT_DAYS * 86400_000), timezone, dayStartHour).getTime() : 0;
    const totals = new Map<string, { deck: string; language: string; first: number; ms: number; reviews: number }>();

    for (const deck of all) {
      // AnkiConnect reports a deck without its subdecks, so each is asked for
      // separately and credited to the nearest parent the user chose.
      const parent = Object.keys(chosen)
        .filter((d) => deck === d || deck.startsWith(`${d}::`))
        .sort((a, b) => b.length - a.length)[0];
      if (!parent) continue;
      for (const review of await call<Review[]>(c, "cardReviews", { deck, startID: Math.max(0, since - 1) })) {
        const key = `${parent}:${localDay(new Date(review[0]), timezone, dayStartHour)}`;
        const total = totals.get(key) ?? { deck: parent, language: chosen[parent]!, first: review[0], ms: 0, reviews: 0 };
        total.first = Math.min(total.first, review[0]);
        total.ms += review[7];
        total.reviews += 1;
        totals.set(key, total);
      }
    }

    const entries: NonNullable<PollResult["entries"]> = [...totals].map(([key, t]) => {
      const entry: NewEntry = {
        status: "logged",
        language: t.language,
        language_reason: `You set the deck "${t.deck}" to this language.`,
        category: "study",
        title: "Anki reviews",
        series: t.deck,
        source: "anki",
        occurred_at: new Date(t.first),
        seconds: t.ms / 1000,
        units: t.reviews,
        unit_name: "reviews",
        connection_id: c.id,
        external_id: `anki:${c.id}:${key}`,
      };
      return { entry, onDuplicate: "set" };
    });
    return { entries, state: { synced: true } };
  },

  async send(c, word) {
    const wanted = str(c.config, "wordDeck");
    const deck = wanted === AUTOMATIC ? `Zuke::${languageName(word.language)}` : wanted;
    const noteType = str(c.config, "noteType") || NOTE_TYPE;
    if (noteType === NOTE_TYPE && !(await call<string[]>(c, "modelNames")).includes(NOTE_TYPE)) await createNoteType(c);
    // Does nothing when the deck exists.
    await call(c, "createDeck", { deck });
    const fields = fillFields(await call<string[]>(c, "modelFieldNames", { modelName: noteType }), word);
    if (!fields) throw new WordRefused(`The first field of "${noteType}" is not one Zuke recognizes. Choose another note type.`);
    try {
      await call(c, "addNote", { note: { deckName: deck, modelName: noteType, fields, tags: ["zuke"], options: { allowDuplicate: false, duplicateScope: "deck" } } });
    } catch (err) {
      // Already having the card is as good as adding it.
      if (!/duplicate/i.test((err as Error).message)) throw err;
    }
  },
};
