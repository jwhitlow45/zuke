import { accentMap } from "../deckAccents";
import { kanaMap } from "../deckKana";
import { playMap } from "../deckPlay";
import type { NewEntry } from "../entries";
import { plural } from "../format";
import { requestJson } from "../net";
import { dayStart, localDay } from "../time";
import { cardFields, escapeHtml, played, saysOnly, sentenceHtml, swapAudio, type CardField, type SavedWord } from "../cards";
import { formHtml, hasForm, withoutForm } from "../wordForm";
import { ankiStudy, findAnkiServer } from "./ankiServer";
import { ankiCards } from "./ankiCards";
import { ankiNotes, templatesKept } from "./ankiNotes";
import { ankiVoices, placeForText, type Templates } from "./ankiVoices";
import { decidedDecks, deckMap, isDecided, isInside } from "./deckLanguages";
import { AUTOMATIC, join, str, WordRefused, type Connection, type DeckShelf, type LearnedCard, type PollResult, type Source, type StudyDeck, type StudyFile, type UndecidedDeck } from "./types";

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

/** The same question about many decks at once. */
const ofEach = <T>(c: Connection, action: string, decks: string[]) =>
  call<({ result?: T | null; error?: string | null } | null)[]>(c, "multi", { actions: decks.map((deck) => ({ action, version: 6, params: { deck }, ...(c.secret ? { key: c.secret } : {}) })) });

type Stats = { deck_id: number; total_in_deck?: number; new_count: number; learn_count: number; review_count: number };

/**
 * Decks that only hold cards of others for a while, such as the one Anki makes
 * for custom study. These have no settings of their own, so asking for them
 * gives the deck itself or fails, by the version of AnkiConnect.
 */
async function sessionDecks(c: Connection, names: string[]): Promise<string[]> {
  const replies = await ofEach<{ dyn?: number | boolean } | false>(c, "getDeckConfig", names);
  // Failing for every deck would say nothing about any of them.
  const works = replies.some((r) => r?.result && !r.result.dyn);
  return names.filter((_, i) => { const reply = replies[i]; return reply?.result ? Boolean(reply.result.dyn) : works && Boolean(reply?.error); });
}

const shelf: DeckShelf = {
  async list(c) {
    const ids = await call<Record<string, number>>(c, "deckNamesAndIds");
    const stats = await call<Record<string, Stats>>(c, "getDeckStats", { decks: Object.keys(ids) });
    const sessions = await sessionDecks(c, Object.keys(ids));
    return Object.entries(ids).map(([name, id]) => {
      const s = stats[id];
      // The deck every collection starts with has no numbers while it is empty, and Anki brings it back when it is deleted.
      return { id: name, name, key: String(id), cards: s ? (s.total_in_deck ?? null) : 0, due: s && s.new_count + s.learn_count + s.review_count, builtIn: id === DEFAULT_DECK, session: sessions.includes(name) };
    });
  },
  create: (c, name) => call(c, "createDeck", { deck: name }),
  rename: renameDeck,
  remove: (c, name) => call(c, "deleteDecks", { decks: [name], cardsToo: true }),
};

/** reviewTime, cardID, usn, buttonPressed, newInterval, previousInterval, newFactor, reviewDuration, reviewType */
type Review = [number, number, number, number, number, number, number, number, number];
type Answer = { at: number; ms: number };

/** Every answer to the cards of one deck, without the decks inside it. Anki also notes there when a card was reset or put on another day, with no button and no time. `away` says that some deck holds cards of others, which AnkiConnect leaves out of their own. */
async function answersIn(c: Connection, deck: string, after: number, away: boolean): Promise<Answer[]> {
  const here = (await call<Review[]>(c, "cardReviews", { deck, startID: after })).filter((r) => r[3] > 0).map((r) => ({ at: r[0], ms: r[7] }));
  const cards = away ? await call<number[]>(c, "findCards", { query: `deck:filtered ${inDeck(deck)} -${inDeck(`${deck}::`).slice(0, -1)}*"` }) : [];
  if (!cards.length) return here;
  const elsewhere = Object.values(await call<Record<string, { id: number; time: number; ease: number }[]>>(c, "getReviewsOfCards", { cards })).flat();
  return [...here, ...elsewhere.filter((r) => r.id > after && r.ease > 0).map((r) => ({ at: r.id, ms: r.time }))];
}

/** Whether any of these decks holds cards of others right now. */
const someAway = async (c: Connection, sessions: string[]) => sessions.length > 0 && (await call<number[]>(c, "findCards", { query: "deck:filtered" })).length > 0;

/** How far back to recount. Reviews made on a phone can arrive days late. */
const RECOUNT_DAYS = 14;

/** Decks whose whole past has been read. Kept as `true` before single decks could be added later. */
const readBefore = (c: Connection, chosen: string[]) => (Array.isArray(c.state.synced) ? (c.state.synced as string[]) : c.state.synced ? chosen : []);

/** The deck every collection starts with has this id in all of them, so it says nothing about being the same deck. */
const DEFAULT_DECK = 1;

/** Decks with a choice of their own that go by another name now. Taken for new ones, their whole past would be logged a second time. Decks inside others come first, since each takes along what is inside it. */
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
/** Only decks of that language, and with `rest` those nobody has chosen one for. The note type Basic is in decks of every language, and each fills it in differently. */
function amongDecksOf(c: Connection, language: string, rest: boolean): string {
  const decks = Object.entries(deckMap(c.config)), of = (is: boolean) => decks.filter(([, l]) => (l === language) === is).map(([deck]) => deck), own = of(true), others = of(false);
  const without = (some: string[]) => some.map((d) => `-${inDeck(d)}`).join(" ");
  if (!rest) return own.length ? ` (${own.map(inDeck).join(" OR ")}) ${without(others.filter((d) => own.some((o) => isInside(d, o))))}`.trimEnd() : "";
  return others.length ? ` (${[without(others), ...own.filter((d) => others.some((o) => isInside(d, o))).map(inDeck)].join(" OR ")})` : "";
}

/** Anki leaves this long or longer until it asks again, which it does once somebody remembered a word overnight. */
const REMEMBERED_DAYS = 3;
const NOTES_AT_ONCE = 250;

/** What is on these notes. Those that were deleted come back empty. */
async function readNotes(c: Connection, ids: string[]): Promise<LearnedCard[]> {
  const read: LearnedCard[] = [];
  for (let i = 0; i < ids.length; i += NOTES_AT_ONCE) {
    const notes = await call<{ noteId?: number; modelName: string; fields: Record<string, { value: string; order: number }> }[]>(c, "notesInfo", { notes: ids.slice(i, i + NOTES_AT_ONCE).map(Number) });
    for (const n of notes) if (n.noteId) read.push({ card: String(n.noteId), kind: n.modelName, fields: Object.values(n.fields).sort((a, b) => a.order - b.order).map((f) => withoutForm(f.value)) });
  }
  return read;
}

/** Enough to tell which language a deck is in. Taken from all over it, since the first cards of a deck are often about something else, such as its letters. */
const SAMPLE = 40;
async function sampleOf(c: Connection, deck: string, reviewed: boolean): Promise<LearnedCard[]> {
  const notes = [...new Set(await call<number[]>(c, "findNotes", { query: `${inDeck(deck)} -${inDeck(`${deck}::`).slice(0, -1)}*"${reviewed ? " -is:new" : ""}` }))].map(String);
  return readNotes(c, notes.filter((_, i) => i % Math.ceil(notes.length / SAMPLE) === 0));
}

/** Notes Zuke made for a word. Its tag keeps apart the ones somebody made on their own. */
async function notesFor(c: Connection, noteType: string, word: string): Promise<number[]> {
  // A note type that was deleted took its notes along.
  if (!(await call<string[]>(c, "modelNames")).includes(noteType)) return [];
  const [first] = await call<string[]>(c, "modelFieldNames", { modelName: noteType });
  return call<number[]>(c, "findNotes", { query: `tag:zuke "note:${exactly(noteType)}" "${exactly(first ?? "")}:${exactly(word)}"` });
}

/** What is due in every deck, asked of Anki itself. The Zuke add-on would look for changes from other devices first. */
async function waitingIn(c: Connection): Promise<StudyDeck[]> {
  const ids = Object.entries(await call<Record<string, number>>(c, "deckNamesAndIds")), stats = await call<Record<string, Stats>>(c, "getDeckStats", { decks: ids.map(([name]) => name) });
  return ids.flatMap(([name, id]) => (stats[id] ? [{ id: String(id), name, new: stats[id].new_count, learning: stats[id].learn_count, review: stats[id].review_count }] : []));
}

/** From the Zuke add-on, which says when a file is still the same, or from AnkiConnect where it is not installed. */
async function fileOf(c: Connection, name: string, had: string | null): Promise<StudyFile> {
  // When Anki itself is in trouble, AnkiConnect says so.
  const file = await ankiStudy.file(c, name, had).catch(() => null);
  if (file) return file;
  const found = await call<string | false>(c, "retrieveMediaFile", { filename: name });
  return found ? { bytes: Buffer.from(found, "base64"), version: null } : null;
}

const templatesOf = templatesKept(call);

export const anki: Source = {
  intervalSeconds: 300,
  decks: shelf,
  cards: ankiCards(call, templatesOf, inDeck, exactly),
  study: { ...ankiStudy, file: fileOf, waiting: waitingIn, notes: ankiNotes(call, templatesOf, (noteType) => `"note:${exactly(noteType)}"`, amongDecksOf, NOTE_TYPE) },
  voices: ankiVoices(call, inDeck),

  async test(c) {
    const [names, noteTypes] = await Promise.all([call<string[]>(c, "deckNames"), call<string[]>(c, "modelNames")]);
    const sessions = await sessionDecks(c, names), decks = names.filter((name) => !sessions.includes(name));
    const listed = decks.sort().map((name) => ({ id: name, name }));
    return {
      message: `Connected. Found ${plural(decks.length, "deck")}.`, decks: listed,
      wordDecks: [{ id: AUTOMATIC, name: "Zuke deck for each language" }, ...listed],
      noteTypes: noteTypes.filter((n) => n !== NOTE_TYPE).sort(),
    };
  },

  async poll(c, { timezone, dayStartHour }) {
    const chosen = deckMap(c.config), shown = [playMap(c.config), kanaMap(c.config), accentMap(c.config)].flatMap(Object.keys);
    if (Object.keys(chosen).length + shown.length === 0) return { state: { synced: [], ids: {}, ankiweb: await findAnkiServer(c) } };
    const ids = await call<Record<string, number>>(c, "deckNamesAndIds");
    const renamed = renamedDecks(c, [...new Set([...Object.keys(chosen), ...shown])], ids);
    if (renamed.length) return { renamed };
    const sessions = await sessionDecks(c, Object.keys(ids)), all = Object.keys(ids).filter((d) => !sessions.includes(d));
    const present = Object.keys(chosen).filter((d) => all.includes(d));
    const read = readBefore(c, present), known = read.filter((d) => !sessions.includes(d));
    /** Sessions could count for themselves once, on top of the decks their cards went back to. */
    const twice = read.filter((d) => sessions.includes(d));
    const changed = [...present.filter((d) => !known.includes(d)), ...known.filter((d) => !chosen[d])];
    // Reviews in a deck count for the nearest chosen one around it, so a change in there moves them in or out.
    const isMoved = (deck: string) => !known.includes(deck) || changed.some((d) => isInside(d, deck));
    const isWhole = (deck: string) => twice.length > 0 || isMoved(deck);
    const away = await someAway(c, sessions);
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
      const others = [...twice, ...(changed.length ? [...known, ...all].filter((d) => d !== parent && (d === deck || isInside(deck, d))) : [])];
      for (const { at, ms } of await answersIn(c, deck, Math.max(0, (isWhole(parent) ? 0 : recent) - 1), away)) {
        const day = localDay(new Date(at), timezone, dayStartHour);
        const key = `${parent}:${day}`;
        const total = totals.get(key) ?? { deck: parent, language: chosen[parent]!, first: at, ms: 0, reviews: 0 };
        total.first = Math.min(total.first, at);
        total.ms += ms;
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
      return { entry, onDuplicate: (t.first < removed || twice.length > 0) && !isMoved(t.deck) ? "grow" : "set" };
    });
    return { entries, gone: [...elsewhere].filter((key) => !totals.has(key)).map((key) => `anki:${c.id}:${key}`), state: { ankiweb: await findAnkiServer(c), synced: present, ids: { ...(c.state.ids as Record<string, number> | undefined), ...Object.fromEntries([...present, ...shown.filter((d) => d in ids)].map((d) => [d, ids[d]!])) } } };
  },

  async learned(c, languages, had) {
    const decks = deckMap(c.config), wanted = Object.keys(decks).filter((d) => languages.includes(decks[d]!));
    if (wanted.length === 0) return { cards: [], added: [] };
    // A search for a deck finds the ones inside it too, which can have another language.
    const others = Object.keys(decks).filter((d) => !wanted.includes(d) && wanted.some((w) => isInside(d, w)));
    const query = `(${wanted.map(inDeck).join(" OR ")}) ${others.map((d) => `-${inDeck(d)}`).join(" ")} prop:ivl>=${REMEMBERED_DAYS}`;
    const cards = [...new Set(await call<number[]>(c, "findNotes", { query }))].map(String);
    return { cards, added: await readNotes(c, cards.filter((id) => !had.has(id))) };
  },

  async undecided(c, known) {
    const ids = await call<Record<string, number>>(c, "deckNamesAndIds"), decided = decidedDecks(c.config);
    const open = Object.keys(ids).filter((id) => !isDecided({ id }, decided));
    if (!open.length) return [];
    const [latest, stats] = await Promise.all([ofEach<number>(c, "getLatestReviewID", open), call<Record<string, Stats>>(c, "getDeckStats", { decks: open })]);
    const decks = open.map((deck, i) => ({ deck, key: String(ids[deck]), cards: stats[ids[deck]!]?.total_in_deck ?? 0, latest: Number(latest[i]?.result) || 0 })).filter((d) => d.cards + d.latest > 0);
    const seen = (d: { cards: number; latest: number }) => `${d.latest} ${d.cards}`, changed = decks.filter((d) => known.get(d.deck) !== seen(d));
    const sessions = changed.length ? await sessionDecks(c, Object.keys(ids)) : [], away = await someAway(c, sessions), found: UndecidedDeck[] = [];
    for (const d of decks) {
      const deck = { deck: d.deck, key: d.key, seen: seen(d) };
      if (!changed.includes(d)) { found.push(deck); continue; }
      // Its cards belong to other decks, and so does what was answered in it.
      if (sessions.includes(d.deck)) { found.push({ ...deck, read: { cards: 0, reviews: 0, seconds: 0, sample: [] } }); continue; }
      const answers = d.latest ? await answersIn(c, d.deck, 0, away) : [];
      found.push({ ...deck, read: { cards: d.cards, reviews: answers.length, seconds: Math.round(answers.reduce((ms, a) => ms + a.ms, 0) / 1000), sample: await sampleOf(c, d.deck, answers.length > 0) } });
    }
    return found;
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
