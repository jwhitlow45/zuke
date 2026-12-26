import type { NewEntry } from "../entries";
import { plural } from "../format";
import { normalizeLanguage } from "../languages";
import { requestJson } from "../net";
import { dayStart, localDay } from "../time";
import { cardFields, escapeHtml, played, saysOnly, sentenceHtml, swapAudio, type CardField, type SavedWord } from "../cards";
import { formHtml, hasForm, withoutForm } from "../wordForm";
import { ankiStudy, findAnkiServer } from "./ankiServer";
import { ankiVoices, placeForText, type Templates } from "./ankiVoices";
import { AUTOMATIC, join, str, WordRefused, type Connection, type DeckShelf, type LearnedCard, type PollResult, type Source } from "./types";

/**
 * Anki, through the AnkiConnect add-on.
 *
 * AnkiConnect only answers while Anki is open on a computer, but Anki syncs its
 * full review history, so reviews done on a phone arrive the next time the
 * desktop app opens. Nothing is lost in between. An Anki on a server is always
 * open: see `ankiServer.ts`.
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

/** Only newer versions of the add-on can rename a deck, through a second, stricter way of asking. */
async function renameDeck(c: Connection, from: string, to: string): Promise<void> {
  const reply = await requestJson<{ jsonrpc?: string; error?: { message: string } | null }>(join(str(c.config, "url"), "/api/v1"), {
    allowPrivate: c.allow_private,
    method: "POST",
    headers: { "Content-Type": "application/json", ...(c.secret ? { Authorization: `Bearer ${c.secret}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "decks.update", params: { deck: { name: from }, name: to } }),
  });
  // An older one ignores the address and answers in its usual way.
  if (!reply.jsonrpc) throw new Error("This version of AnkiConnect cannot rename decks. Update the add-on, or rename it in Anki.");
  if (reply.error) throw new Error(`Anki: ${reply.error.message}`);
}

type Stats = { deck_id: number; total_in_deck?: number; new_count: number; learn_count: number; review_count: number };

const shelf: DeckShelf = {
  async list(c) {
    const ids = await call<Record<string, number>>(c, "deckNamesAndIds");
    const stats = await call<Record<string, Stats>>(c, "getDeckStats", { decks: Object.keys(ids) });
    return Object.entries(ids).map(([name, id]) => {
      const s = stats[id];
      // The deck every collection starts with has no numbers while it is empty, and Anki brings it back when it is deleted.
      return { id: name, name, key: String(id), cards: s ? (s.total_in_deck ?? null) : 0, due: s && s.new_count + s.learn_count + s.review_count, builtIn: id === DEFAULT_DECK };
    });
  },
  create: (c, name) => call(c, "createDeck", { deck: name }),
  rename: renameDeck,
  remove: (c, name) => call(c, "deleteDecks", { decks: [name], cardsToo: true }),
};

/** reviewTime, cardID, usn, buttonPressed, newInterval, previousInterval, newFactor, reviewDuration, reviewType */
type Review = [number, number, number, number, number, number, number, number, number];

/** How far back to recount. Reviews made on a phone can arrive days late. */
const RECOUNT_DAYS = 14;

/** Decks whose whole past has been read. Kept as `true` before single decks could be added later. */
const readBefore = (c: Connection, chosen: string[]) => (Array.isArray(c.state.synced) ? (c.state.synced as string[]) : c.state.synced ? chosen : []);

/** Anki names a deck inside another one "Parent::Child". */
export const isInside = (deck: string, parent: string) => deck.startsWith(`${parent}::`);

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

/** The nearest deck around this one that has a language, which it follows until it gets one of its own. */
export const deckAround = (deck: string, languages: Record<string, string>): string | null =>
  Object.keys(languages).filter((name) => isInside(deck, name)).sort((a, b) => b.length - a.length)[0] ?? null;

/** The deck every collection starts with has this id in all of them, so it says nothing about being the same deck. */
const DEFAULT_DECK = 1;

/** Chosen decks that go by another name now. Taken for new ones, their whole past would be logged a second time. Decks inside others come first, since each takes along what is inside it. */
function renamedDecks(c: Connection, chosen: string[], ids: Record<string, number>): { from: string; to: string }[] {
  const before = (c.state.ids ?? {}) as Record<string, number>;
  const names = new Map(Object.entries(ids).map(([name, id]) => [id, name]));
  return chosen
    .filter((name) => !(name in ids) && before[name] !== DEFAULT_DECK && names.has(before[name]!))
    .sort((a, b) => b.length - a.length)
    .map((name) => ({ from: name, to: names.get(before[name]!)! }));
}

const NOTE_TYPE = "Zuke";
const NOTE_FIELDS = ["Word", "Reading", "Meaning", "Sentence", "Source", "Picture", "Audio"];

/** The sentence is the question, because that is how the word was met. */
const createNoteType = (c: Connection) =>
  call(c, "createModel", {
    modelName: NOTE_TYPE,
    inOrderFields: NOTE_FIELDS,
    css: ".card { font: 22px system-ui, sans-serif; text-align: center; line-height: 1.6; max-width: 32em; margin: 0 auto; padding: 12px }\n.word { font-size: 40px; font-weight: 700 }\n.quiet { opacity: .65; font-size: 18px }\nb { color: #4a5bd0 }\n.nightMode b { color: #8b99f5 }\nimg { max-width: 100%; border-radius: 12px }",
    cardTemplates: [{ Name: "Recognize", Front: '<div class="word">{{Word}}</div>\n<div>{{Sentence}}</div>', Back: '{{FrontSide}}\n<hr id="answer">\n<div>{{Reading}} {{Audio}}</div>\n<div>{{Meaning}}</div>\n{{Picture}}\n<div class="quiet">{{Source}}</div>' }],
  });

/** What people call these fields in the note types they already have. */
const FIELD_NAMES: Record<CardField, RegExp> = {
  word: /^(word|expression|vocab(ulary)?|term|target ?word|kanji|hanzi|front|key)$/i,
  reading: /^((word|expression|vocab) ?reading|reading|kana|pinyin|pronunciation|romanization)$/i,
  meaning: /^(meaning|(main|primary)? ?definitions?|glossary|english|translation|(word|vocab) ?meaning|back)$/i,
  sentence: /^(sentence|context|example( ?sentence)?|expression ?sentence)$/i,
  source: /^(source|misc ?info|notes?|reference)$/i,
  picture: /^(picture|image|screenshot|photo)$/i,
  audio: /^((sentence|context|example) ?audio|audio|sound)$/i,
};

/** Fills somebody's own note type by the names of its fields. Null when its first field is not one of ours, since Anki refuses a note without it. */
export function fillFields(names: string[], word: SavedWord, audio = ""): Record<string, string> | null {
  const values = cardFields(word, audio);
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
  // No field for sound: with the picture, which is on the back too. That is so for Zuke's own note type from before it
  // had one. Adding a field to a note type makes Anki give up the changes of every other device at the next sync.
  const beside = placed.has("audio") ? undefined : (names.find((n) => FIELD_NAMES.picture.test(n) && n in filled) ?? back);
  if (audio && beside) filled[beside] += audio;
  return filled;
}

/** Text in the way Anki searches for it, letter by letter. */
const exactly = (text: string) => text.replace(/([\\"*_:])/g, "\\$1");
/** The colons between a deck and the one inside it stay as they are. */
const inDeck = (deck: string) => `"deck:${deck.replace(/([\\"*_])/g, "\\$1")}"`;

/** Anki leaves this long or longer until it asks again, which it does once somebody remembered a word overnight. */
const REMEMBERED_DAYS = 3;
const NOTES_AT_ONCE = 250;

/** Notes Zuke made for a word. Its tag keeps apart the ones somebody made on their own. */
async function notesFor(c: Connection, noteType: string, word: string): Promise<number[]> {
  // A note type that was deleted took its notes along.
  if (!(await call<string[]>(c, "modelNames")).includes(noteType)) return [];
  const [first] = await call<string[]>(c, "modelFieldNames", { modelName: noteType });
  return call<number[]>(c, "findNotes", { query: `tag:zuke "note:${exactly(noteType)}" "${exactly(first ?? "")}:${exactly(word)}"` });
}

export const anki: Source = {
  intervalSeconds: 300,
  decks: shelf,
  study: ankiStudy,
  voices: ankiVoices(call, inDeck),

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
    if (Object.keys(chosen).length === 0) return { state: { synced: [], ids: {}, ankiweb: await findAnkiServer(c) } };
    const ids = await call<Record<string, number>>(c, "deckNamesAndIds");
    const renamed = renamedDecks(c, Object.keys(chosen), ids);
    if (renamed.length) return { renamed };
    const all = Object.keys(ids);
    const present = Object.keys(chosen).filter((d) => all.includes(d));
    const known = readBefore(c, present);
    const changed = [...present.filter((d) => !known.includes(d)), ...known.filter((d) => !chosen[d])];
    // Reviews in a deck count for the nearest chosen one around it, so a change in there moves them in or out.
    const isWhole = (deck: string) => !known.includes(deck) || changed.some((d) => isInside(d, deck));
    const recent = dayStart(new Date(Date.now() - RECOUNT_DAYS * 86400_000), timezone, dayStartHour).getTime();
    const removed = Date.parse(str(c.state, "removed")) || 0;
    const totals = new Map<string, { deck: string; language: string; first: number; ms: number; reviews: number }>();
    /** Where the same reviews may have counted before the change. */
    const elsewhere = new Set<string>();

    for (const deck of all) {
      // AnkiConnect reports a deck without its subdecks, so each is asked for
      // separately and credited to the nearest parent the user chose.
      const parent = present.filter((d) => deck === d || isInside(deck, d)).sort((a, b) => b.length - a.length)[0];
      if (!parent) continue;
      const others = changed.length ? [...known, ...all].filter((d) => d !== parent && (d === deck || isInside(deck, d))) : [];
      for (const review of await call<Review[]>(c, "cardReviews", { deck, startID: Math.max(0, (isWhole(parent) ? 0 : recent) - 1) })) {
        const day = localDay(new Date(review[0]), timezone, dayStartHour);
        const key = `${parent}:${day}`;
        const total = totals.get(key) ?? { deck: parent, language: chosen[parent]!, first: review[0], ms: 0, reviews: 0 };
        total.first = Math.min(total.first, review[0]);
        total.ms += review[7];
        total.reviews += 1;
        totals.set(key, total);
        for (const other of others) elsewhere.add(`${other}:${day}`);
      }
    }

    const entries: NonNullable<PollResult["entries"]> = [...totals].map(([key, t]) => {
      const entry: NewEntry = {
        status: "logged",
        language: t.language,
        language_reason: `The deck "${t.deck}" is set to this language.`,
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
      // Anki forgets the reviews of a deleted card. The time was still spent.
      return { entry, onDuplicate: t.first < removed && !isWhole(t.deck) ? "grow" : "set" };
    });
    return { entries, gone: [...elsewhere].filter((key) => !totals.has(key)).map((key) => `anki:${c.id}:${key}`), state: { ankiweb: await findAnkiServer(c), synced: present, ids: { ...(c.state.ids as Record<string, number> | undefined), ...Object.fromEntries(present.map((d) => [d, ids[d]!])) } } };
  },

  async learned(c, languages, had) {
    const decks = deckMap(c.config), wanted = Object.keys(decks).filter((d) => languages.includes(decks[d]!));
    if (wanted.length === 0) return { cards: [], added: [] };
    // A search for a deck finds the ones inside it too, which can have another language.
    const others = Object.keys(decks).filter((d) => !wanted.includes(d) && wanted.some((w) => isInside(d, w)));
    const query = `(${wanted.map(inDeck).join(" OR ")}) ${others.map((d) => `-${inDeck(d)}`).join(" ")} prop:ivl>=${REMEMBERED_DAYS}`;
    const cards = [...new Set(await call<number[]>(c, "findNotes", { query }))].map(String);
    const missing = cards.filter((id) => !had.has(id)), added: LearnedCard[] = [];
    for (let i = 0; i < missing.length; i += NOTES_AT_ONCE) {
      const notes = await call<{ noteId?: number; modelName: string; fields: Record<string, { value: string; order: number }> }[]>(c, "notesInfo", { notes: missing.slice(i, i + NOTES_AT_ONCE).map(Number) });
      for (const n of notes) if (n.noteId) added.push({ card: String(n.noteId), kind: n.modelName, fields: Object.values(n.fields).sort((a, b) => a.order - b.order).map((f) => withoutForm(f.value)) });
    }
    return { cards, added };
  },

  async send(c, word, deck, { making, readOtherwise, audio }) {
    const noteType = str(c.config, "noteType") || NOTE_TYPE;
    if (noteType === NOTE_TYPE && !(await call<string[]>(c, "modelNames")).includes(NOTE_TYPE)) await createNoteType(c);
    if (!(await call<string[]>(c, "deckNames")).includes(deck)) {
      await making(deck);
      await call(c, "createDeck", { deck });
    }
    const sound = await audio();
    const file = `zuke-${word.id}.mp3`;
    const fields = fillFields(await call<string[]>(c, "modelFieldNames", { modelName: noteType }), word, played(word, sound && file));
    if (!fields) throw new WordRefused(`The first field of "${noteType}" is not one Zuke recognizes. Choose another note type.`);
    if (sound) await call(c, "storeMediaFile", { filename: file, data: sound.toString("base64") });
    const add = async (allowDuplicate: boolean) => String(await call<number>(c, "addNote", { note: { deckName: deck, modelName: noteType, fields, tags: ["zuke"], options: { allowDuplicate, duplicateScope: "deck" } } }));
    try {
      return await add(false);
    } catch (err) {
      // Already having the card is as good as adding it.
      if (!/duplicate/i.test((err as Error).message)) throw err;
      const there = (await notesFor(c, noteType, escapeHtml(word.word))).map(String);
      const own = there.find((id) => !readOtherwise.includes(id));
      // Anki tells notes apart by the word alone.
      return own ?? (there.length ? add(true) : null);
    }
  },

  async changeAudio(c, word, card, sound) {
    type Note = { noteId?: number; fields: Record<string, { value: string; order: number }> };
    const change = async () => {
      const [note] = await call<Note[]>(c, "notesInfo", { notes: [Number(card)] });
      // A deleted one comes back empty.
      if (!note?.noteId) return null;
      const names = Object.keys(note.fields).sort((a, b) => note.fields[a]!.order - note.fields[b]!.order), mark = "\0";
      const filled = fillFields(names, word, mark), place = names.find((n) => filled?.[n]?.includes(mark)) ?? null;
      return swapAudio(Object.fromEntries(names.map((n) => [n, note.fields[n]!.value])), word, sound !== null, place);
    };
    if (!(await change())) return;
    const file = `zuke-${word.id}.mp3`;
    if (sound) await call(c, "storeMediaFile", { filename: file, data: sound.toString("base64") });
    // Read again, so that nothing somebody wrote in the meantime is lost.
    const fields = await change();
    if (fields) await call(c, "updateNoteFields", { note: { id: Number(card), fields } });
    if (!sound && !(await call<number[]>(c, "findNotes", { query: `"${file}"` })).length) await call(c, "deleteMediaFile", { filename: file });
  },

  async addForm(c, word, card, form) {
    type Note = { noteId?: number; modelName: string; fields: Record<string, { value: string; order: number }> };
    const read = async () => { const [note] = await call<Note[]>(c, "notesInfo", { notes: [Number(card)] }); return note?.noteId ? note : null; };
    const kind = (await read())?.modelName;
    if (!kind) return;
    const templates = await call<Templates>(c, "modelTemplates", { modelName: kind });
    // Read again, so that nothing somebody wrote in the meantime is lost.
    const note = await read();
    if (note?.modelName !== kind) return;
    const fields = Object.entries(note.fields).sort((a, b) => a[1].order - b[1].order).map(([name, { value }]) => ({ name, value }));
    if (fields.some((f) => hasForm(f.value))) return;
    // Two sentences of a word can share a card, which has the first one.
    const sentence = sentenceHtml(word), hasSentence = Object.values(fillFields(fields.map((f) => f.name), word) ?? {}).some((value) => sentence && value.includes(sentence));
    if (hasSentence && !fields.some((f) => saysOnly(f.value).includes(saysOnly(sentence)))) return;
    const place = placeForText(templates, fields);
    if (place) await call(c, "updateNoteFields", { note: { id: Number(card), fields: { [place]: note.fields[place]!.value + formHtml(form) } } });
  },

  async unsend(c, { card, word }) {
    const notes = card ? [Number(card)] : await notesFor(c, str(c.config, "noteType") || NOTE_TYPE, escapeHtml(word));
    if (notes.length) await call(c, "deleteNotes", { notes });
  },
};
