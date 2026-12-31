import assert from "node:assert/strict";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { available, body, finish, person, plainDecks, serve, standInFor } from "./helpers.mts";
import { ojadPageOf, ojadRow } from "./voiceFixtures.mts";

const { query, ready } = await import("../lib/db");
const { fieldsOn, saysOnCards } = await import("../lib/cardWords");
const { lookAtDecks, removeVoices, setVoices, voiceState, workOnCards } = await import("../lib/cardRecordings");
const { encrypt } = await import("../lib/crypto");
const { open } = await import("../lib/connections");
const { listDecks } = await import("../lib/decks");
const { findNextRecording, HOSTS } = await import("../lib/recordings");
const { voicesOf } = await import("../lib/voiceCounts");
const { SOURCES } = await import("../lib/sources");
const { fieldsFor, lookAgain } = await import("../lib/wordFields");
type Stored = Parameters<typeof open>[0];

const WORDS: [id: number, common: boolean, kanji: string[], kana: string[], pos: string, gloss: string, pitch?: Record<string, number>, notes?: string[]][] = [
  [1, true, ["読む", "詠む"], ["よむ"], "v5m", "to read"], [2, true, ["水"], ["みず"], "n", "water"], [3, true, ["今日"], ["きょう"], "n", "today"], [4, true, ["今日"], ["こんにち"], "n", "these days"],
  [5, true, ["橋"], ["はし"], "n", "bridge", { はし: 2 }], [6, true, ["箸"], ["はし"], "n", "chopsticks", { はし: 1 }], [7, true, ["辛い"], ["からい"], "adj-i", "spicy"], [8, true, ["辛い"], ["つらい"], "adj-i", "painful"],
  [9, true, ["勉強"], ["べんきょう"], "vs", "study"], [10, true, ["居る"], ["いる"], "v1", "to be"], [11, true, ["要る"], ["いる"], "v5r", "to need"], [12, true, ["入る"], ["はいる"], "v5r", "to enter"],
  [13, true, ["犬"], ["いぬ"], "n", "dog"], [14, false, ["人"], ["じん"], "suf", "person of"], [15, true, ["人"], ["ひと"], "n", "person"], [16, true, ["日本"], ["にほん", "にっぽん"], "n", "Japan"], [17, true, ["猫"], ["ねこ"], "n", "cat"],
  [18, true, ["為る"], ["する"], "vs-i", "to do", undefined, ["uk"]], [19, true, ["刷る"], ["する"], "v5r", "to print"],
];

type AnkiNote = { model: string; deck: string; fields: Record<string, string>; cards?: number; edited?: boolean };
const MODELS: Record<string, Record<string, { Front: string; Back: string }>> = {
  Basic: { Card: { Front: "{{Front}}", Back: "{{FrontSide}}<hr id=answer>{{Back}}" } },
  Both: { A: { Front: "{{Front}}", Back: "{{Back}}" }, B: { Front: "{{Back}}", Back: "{{Front}}" } },
  Core: { Card: { Front: "{{Word}}<br>{{Sentence}}", Back: "{{FrontSide}}{{Meaning}}{{Word Audio}}{{Sentence Audio}}" } },
  Zuke: { Card: { Front: '<div class="word">{{Word}}</div>\n<div>{{Sentence}}</div>', Back: '{{FrontSide}}\n<hr id="answer">\n<div>{{Reading}} {{Audio}}</div>\n<div>{{Meaning}}</div>\n{{Picture}}\n<div class="quiet">{{Source}}</div>' } },
};
const SENTENCE = "[sound:zuke-01234567-89ab-cdef-0123-456789abcdef.mp3]";

describe("voice recordings on cards", { skip: !available && "no Postgres on localhost:5433" }, () => {
  const me = { id: "", is_admin: true };
  const { PATH } = process.env;
  let restore = () => {};
  /** What the two places that have recordings answer with. */
  const outside = { asked: [] as string[], agents: new Set<string>(), status: 200, closed: false, commons: [] as [name: string, transcription: string, speaker: string][], natives: {} as Record<string, object> };
  let elsewhere: (host: string, path: string, req: IncomingMessage, body: string) => { status?: number; json?: unknown } = () => ({ status: 404 });

  before(async () => {
    await ready();
    me.id = await person("Student");
    await query("INSERT INTO dictionary_versions (language, version) VALUES ('ja', '1'), ('de', '1')");
    for (const [id, common, kanji, kana, pos, gloss, pitch, notes = []] of WORDS) {
      await query("INSERT INTO dictionary_entries (id, common, data) VALUES ($1, $2, $3)", [id, common, JSON.stringify({ kanji, kana, pitch, senses: [{ pos: [pos], notes, glosses: [gloss] }] })]);
      for (const term of [...kanji, ...kana]) await query("INSERT INTO dictionary_terms (term, entry_id) VALUES ($1, $2)", [term, id]);
    }
    for (const [id, word] of ["Haus", "Weg", "weg", "modern"].entries()) await query("INSERT INTO wiktionary_words (language, id, key, word, data) VALUES ('de', $1, $2, $3, '[]')", [id, word.toLowerCase(), word]);

    // Stands in for ffmpeg, which is tested by itself.
    const bin = await mkdtemp(path.join(tmpdir(), "zuke-ffmpeg-"));
    await writeFile(path.join(bin, "ffmpeg"), `#!${process.execPath}\nconst fs = require("node:fs"), a = process.argv.slice(2);
      if (a.at(-1) === "pipe:1") process.stdout.write(Buffer.concat([Buffer.from("mp3:"), fs.readFileSync(a[a.indexOf("-i") + 1])]));
      console.error("n_samples: 44100\\nmean_volume: -25.0 dB\\nmax_volume: -3.0 dB");\n`);
    await chmod(path.join(bin, "ffmpeg"), 0o755);
    process.env.PATH = `${bin}:${PATH}`;
    for (const host of Object.values(HOSTS)) host.gap = host.slowGap = 0;

    restore = await standInFor((host, at, req, sent) => {
      const url = new URL(at, `https://${host}`), path = decodeURIComponent(url.pathname);
      if (!/gavo|wikimedia/.test(host)) return elsewhere(host, at, req, sent);
      outside.asked.push(host.includes("gavo") ? path.replace("/ojad", "") : url.searchParams.get("gsrsearch") ?? url.searchParams.get("babuser") ?? path);
      outside.agents.add(`${host} ${req.headers["user-agent"]}`);
      if (outside.status !== 200) return { status: outside.status };
      if (/\.(mp3|wav|ogg)$/.test(path)) return { text: `<${path.split("/").at(-1)}>` };
      if (host.includes("gavo")) return { text: outside.closed ? "Closed for maintenance" : ojadPageOf({ よむ: ojadRow(7, "読む・読みます", [["よむ", 1]], [["よみます", 3]]) + ojadRow(8, "詠む・詠みます", [["よむ", 1]], [["よみます", 3]]), からい: ojadRow(9, "辛い", [["からい", 2]], []), する: ojadRow(11, "する・します", [["する", 0]], [["します", 2]]) + ojadRow(12, "刷る・刷ります", [["する", 1]], [["すります", 3]]), いる: ojadRow(10, "居る・居ます", [["いる", 0]], [["います", 2]]) }[path.split("word:")[1]!.split("/")[0]!] ?? "") };
      if (url.searchParams.has("babuser")) return { json: { query: { babel: outside.natives[url.searchParams.get("babuser")!] ?? {} } } };
      const looked = new RegExp(url.searchParams.get("gsrsearch")!.slice("intitle:/".length, -1));
      return { json: { query: { pages: outside.commons.filter(([name]) => looked.test(name)).map(([name, transcription, speaker]) => ({
        title: `File:${name}`, imageinfo: [{ url: `https://upload.wikimedia.org/${encodeURIComponent(name)}`, size: 1000, extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Categories: { value: "German pronunciation" } } }],
        revisions: [{ slots: { main: { content: `| speaker = ${speaker}\n| author = [[User:${speaker}|${speaker}]]\n| transcription = ${transcription}` } } }],
      })) } } };
    });
  });
  after(async () => {
    restore();
    process.env.PATH = PATH;
    await finish();
  });

  const connect = async (type: string, config: object) => (await query<{ id: string }>("INSERT INTO connections (user_id, type, name, config, secret, allow_private, last_ok_at) VALUES ($1, $2, $2, $3, $4, true, now()) RETURNING id", [me.id, type, JSON.stringify(config), encrypt("key")]))[0]!.id;
  const load = async (id: string) => open((await query<Stored>("SELECT * FROM connections WHERE id = $1", [id]))[0]!);
  const look = async (id: string) => lookAtDecks(await load(id));
  /** Everything the worker does, until nothing is left. */
  const settle = async () => { for (let i = 0; i < 60; i++) if (!(await workOnCards()) && !(await findNextRecording())) return; throw new Error("It never ends."); };
  const shown = async (id: string, name: string) => {
    const decks = (await listDecks(me, id)).map((d) => ({ ...d, key: d.key ?? d.id }));
    const { on, done, cards, ours, busy } = voicesOf(decks.find((d) => d.name === name)!, decks, (await voiceState(await load(id)))!, true);
    return `${on ? "on" : "off"} ${done} of ${cards}, ${ours} ours${busy ? ", busy" : ""}`;
  };
  const states = async (id: string) => Object.fromEntries((await query<{ card: string; state: string }>("SELECT card, state FROM card_recordings WHERE connection_id = $1 ORDER BY card::text", [id])).map((r) => [r.card, r.state]));

  /** An AnkiConnect with a collection behind it. */
  async function ankiWith(decks: Record<string, number>, notes: Record<number, AnkiNote>) {
    const media = new Map<string, string>(), did: string[] = [];
    const hooks: { before?: (action: string, params: Record<string, unknown>) => void } = {};
    const inside = (name: string, deck: string) => name === deck || name.startsWith(`${deck}::`);
    const find = (query: string) => {
      const deck = /^"deck:((?:[^"\\]|\\.)*)"/.exec(query)?.[1]?.replace(/\\(.)/g, "$1"), exact = query.includes('::*"');
      return Object.keys(notes).map(Number).filter((id) => {
        const n = notes[id]!;
        if (!deck) return Object.values(n.fields).some((v) => v.includes(query.slice(1, -1)));
        return (exact ? n.deck === deck : inside(n.deck, deck)) && (!query.includes("edited:2") || n.edited);
      });
    };
    const url = await serve(async (req, res) => {
      const { action, params } = JSON.parse(await body(req));
      did.push(action);
      const answer = (): unknown => {
        hooks.before?.(action, params);
        switch (action) {
          case "deckNamesAndIds": return decks;
          case "multi": return plainDecks(params.actions);
          case "getDeckStats": return Object.fromEntries(Object.entries(decks).map(([name, id]) => [id, { deck_id: id, total_in_deck: Object.values(notes).filter((n) => n.deck === name).length, new_count: 0, learn_count: 0, review_count: 0 }]));
          case "findNotes": return find(params.query);
          case "notesInfo": return params.notes.map((id: number) => notes[id] ? { noteId: id, modelName: notes[id].model, cards: Array.from({ length: notes[id].cards ?? 1 }, (_, i) => id * 10 + i), fields: Object.fromEntries(Object.entries(notes[id].fields).map(([name, value], order) => [name, { value, order }])) } : {});
          case "getDecks": return Object.fromEntries([...Map.groupBy(params.cards as number[], (card) => notes[Math.floor(card / 10)]!.deck)]);
          case "modelTemplates": return MODELS[params.modelName];
          case "storeMediaFile": media.set(params.filename, Buffer.from(params.data, "base64").toString()); return params.filename;
          case "deleteMediaFile": media.delete(params.filename); return null;
          case "updateNoteFields": Object.assign(notes[params.note.id]!.fields, params.note.fields); notes[params.note.id]!.edited = true; return null;
          default: throw new Error(`Nothing else may be asked of Anki: ${action}`);
        }
      };
      try { res.end(JSON.stringify({ result: answer(), error: null })); } catch (err) { res.end(JSON.stringify({ result: null, error: (err as Error).message })); }
    });
    return { url, notes, media, did, hooks };
  }

  it("knows what to say for a card, and says nothing where the card leaves it open", async () => {
    const said = async (fields: string[], language = "ja", cards = [{ card: "x", kind: "Basic", fields }]) => (await saysOnCards(cards, language, await fieldsOn(cards, language))).get("x")!.map((s) => [s.word, s.reading, s.form, s.entry].filter(Boolean).join(" "));
    assert.deepEqual(await said(["<div>読みます&nbsp; /&nbsp;&nbsp;読む</div><div>よみます / よむ</div>", "yomimasu / yomu<br>to read"]), ["読む よむ masu 1", "読む よむ 1"]);
    assert.deepEqual(await said(["読む", "to read"]), ["読む よむ 1"]);
    assert.deepEqual(await said(["読みます", "to read"]), ["読む よむ masu 1"]);
    assert.deepEqual(await said(["勉強します", "to study"]), ["勉強する べんきょうする masu 9"]);
    assert.deepEqual(await said(["勉強", "study"]), ["勉強 べんきょう 9"]);
    // Two readings of one spelling: open, unless the kana, the furigana, or the meaning settle it.
    assert.deepEqual(await said(["辛い", "x"]), []);
    assert.deepEqual(await said(["辛い", "つらい"]), ["辛い つらい 8"]);
    assert.deepEqual(await said(["辛[から]い", "x"]), ["辛い からい 7"]);
    assert.deepEqual(await said(["<ruby>辛<rt>から</rt></ruby>い", "x"]), ["辛い からい 7"]);
    assert.deepEqual(await said(["辛い", "spicy; hot"]), ["辛い からい 7"]);
    assert.deepEqual(await said(["今日", "now"]), []);
    assert.deepEqual(await said(["日本 (にっぽん)", "Japan"]), ["日本 にっぽん 16"]);
    assert.deepEqual(await said(["水", "ミネラル", "water"]), []);
    // Two words that sound the same but for the pitch.
    assert.deepEqual(await said(["はし", "x"]), []);
    assert.deepEqual(await said(["はし", "chopsticks"]), ["はし はし 6"]);
    assert.deepEqual(await said(["いる", "x"]), []);
    assert.deepEqual(await said(["います / いる", "x"]), ["いる いる masu 10", "いる いる 10"]);
    assert.deepEqual(await said(["人", "x"]), ["人 ひと 15"]);
    assert.deepEqual(await said(["食べ物を買う", "x"]), []);
    assert.deepEqual(await said(["das Haus", "house"], "de"), ["Haus Haus"]);
    assert.deepEqual(await said(["der Weg", "way"], "de"), ["Weg Weg"]);
    assert.deepEqual(await said(["weg", "gone"], "de"), ["weg weg"]);
    assert.deepEqual(await said(["WEG", "?"], "de"), []);
    assert.deepEqual(await said(["modern", "modern, or to rot"], "de"), []);
  });

  it("adds a recording to the cards of a deck in Anki, changes nothing else, and takes it off again", async () => {
    outside.commons = [["LL-Q5287 (jpn)-Ada-水.wav", "水", "Ada"], ["LL-Q5287 (jpn)-Ben-犬.wav", "犬", "Ben"], ["LL-Q5287 (jpn)-Ada-今日.wav", "今日", "Ada"]];
    outside.natives = { Ada: { ja: "N", en: "2" }, Ben: { en: "N", ja: "3" } };
    const verb = "<div>読みます&nbsp; /&nbsp;&nbsp;読む</div>";
    const { url, notes, media, did } = await ankiWith({ Default: 1, Japanese: 20, "Japanese::Verbs": 21, Other: 22 }, {
      1: { model: "Basic", deck: "Japanese::Verbs", fields: { Front: verb, Back: "yomimasu / yomu<br>to read" } },
      2: { model: "Basic", deck: "Japanese", fields: { Front: "水", Back: "water" } },
      3: { model: "Basic", deck: "Japanese", fields: { Front: "水", Back: "water [sound:mine.mp3]" } },
      4: { model: "Both", deck: "Japanese", fields: { Front: "水", Back: "water" }, cards: 2 },
      5: { model: "Core", deck: "Japanese", fields: { Word: "読む", Sentence: "本を読む。[sound:s.mp3]", Meaning: "to read", "Word Audio": "", "Sentence Audio": "[sound:s2.mp3]" } },
      6: { model: "Zuke", deck: "Japanese", fields: { Word: "水", Reading: "みず", Meaning: "water", Sentence: "水を飲む", Source: "x", Picture: "", Audio: SENTENCE } },
      7: { model: "Basic", deck: "Japanese", fields: { Front: "今日", Back: "today" } },
      8: { model: "Basic", deck: "Japanese", fields: { Front: "犬", Back: "dog" } },
      11: { model: "Basic", deck: "Japanese", fields: { Front: "します / する", Back: "to do" } },
      9: { model: "Basic", deck: "Other", fields: { Front: "水", Back: "water" } },
      10: { model: "Zuke", deck: "Japanese", fields: { Word: "水", Reading: "", Meaning: "water", Sentence: "", Source: "", Picture: "", Audio: "" } },
    });
    const before = structuredClone(notes);
    const id = await connect("anki", { url, decks: { Japanese: "ja" } });
    assert.equal((await listDecks(me, id)).find((d) => d.name === "Japanese")!.voices, true);
    assert.equal(await shown(id, "Japanese"), "off 0 of 0, 0 ours");

    await setVoices(me, id, { deck: "Japanese", on: true });
    assert.equal(await shown(id, "Japanese::Verbs"), "on 0 of 0, 0 ours, busy");
    await look(id);
    assert.equal(await shown(id, "Japanese"), "on 0 of 10, 0 ours, busy");
    await settle();

    const [woman, man] = [/^mp3:<7_2_1_female\.mp3>$/, /^mp3:<7_1_1_male\.mp3>$/];
    const heard = (value: string) => [...value.matchAll(/\[sound:(zuke-said-[0-9a-f]+\.mp3)\]/g)].map((m) => media.get(m[1]!)!);
    const back = notes[1]!.fields.Back!;
    assert.match(back, /^yomimasu \/ yomu<br>to read \[sound:zuke-said-[0-9a-f]{12}\.mp3\] \[sound:zuke-said-[0-9a-f]{12}\.mp3\]$/);
    assert.match(heard(back)[0]!, woman);
    assert.match(heard(back)[1]!, man);
    assert.equal(notes[1]!.fields.Front, verb);
    // The row in kana is the word written in kana, and not the one for printing.
    assert.deepEqual(heard(notes[11]!.fields.Back!), ["mp3:<11_2_1_female.mp3>", "mp3:<11_1_1_male.mp3>"]);
    assert.match(notes[2]!.fields.Back!, /^water \[sound:zuke-said-/);
    assert.match(notes[5]!.fields["Word Audio"]!, /^\[sound:zuke-said-[0-9a-f]{12}\.mp3\]$/);
    assert.match(notes[6]!.fields.Reading!, /^みず \[sound:zuke-said-/);
    assert.equal(notes[6]!.fields.Audio, SENTENCE);
    assert.match(notes[10]!.fields.Audio!, /^\[sound:zuke-said-/);
    // One had a recording, one has no side for it, one is only spoken by a learner, one can be read in two ways, and one is in another deck.
    for (const same of [3, 4, 7, 8, 9]) assert.deepEqual(notes[same]!.fields, before[same]!.fields, String(same));
    assert.equal(await shown(id, "Japanese"), "on 7 of 11, 6 ours");
    assert.equal(await shown(id, "Japanese::Verbs"), "on 1 of 1, 1 ours");
    assert.equal(outside.asked.filter((a) => a.includes("search/index")).length, 2);
    assert.equal(outside.asked.filter((a) => a.startsWith("intitle")).length, 1);
    assert.ok([...outside.agents].every((a) => a.includes("wikimedia") === a.includes("(https://github.com/")), [...outside.agents].join());

    // Nothing is done twice.
    did.length = 0;
    const once = structuredClone(notes);
    await look(id);
    await settle();
    assert.deepEqual(notes, once);
    assert.ok(!did.includes("updateNoteFields") && !did.includes("storeMediaFile"));

    // Edited since, one keeps the edit, and one that was deleted is no trouble.
    notes[2]!.fields.Back = `<b>water</b>${/ \[sound:zuke.*/.exec(notes[2]!.fields.Back!)![0]}<br>H2O`;
    delete notes[6];
    await setVoices(me, id, { deck: "Japanese", on: false });
    assert.equal(await shown(id, "Japanese"), "off 6 of 6, 6 ours");
    await settle();
    assert.match(notes[1]!.fields.Back!, /zuke-said/);
    await removeVoices(me, id, { deck: "Japanese" });
    assert.equal(await shown(id, "Japanese"), "off 0 of 6, 6 ours, busy");
    await settle();
    assert.equal(notes[2]!.fields.Back, "<b>water</b><br>H2O");
    for (const back of [1, 3, 4, 5, 7, 8, 9, 10, 11]) assert.deepEqual(notes[back]!.fields, before[back]!.fields, String(back));
    assert.deepEqual([...media.keys()], []);
    assert.equal(await shown(id, "Japanese"), "off 0 of 0, 0 ours");
  });

  it("keeps up with a deck: new cards, renamed and nested decks, moved cards, other words, and recordings taken off by hand", async () => {
    const decks: Record<string, number> = { A: 30, "A::B": 31, C: 32 };
    const basic = (deck: string, Front: string, Back = "x"): AnkiNote => ({ model: "Basic", deck, fields: { Front, Back } });
    const { url, notes } = await ankiWith(decks, { 1: basic("A", "読む"), 2: basic("A::B", "読む"), 3: basic("A", "読む"), 4: basic("A", "読む"), 5: basic("A", "読む") });
    const id = await connect("anki", { url });
    const has = () => Object.keys(notes).map(Number).filter((n) => /zuke-said/.test(notes[n]!.fields.Back!));
    await setVoices(me, id, { deck: "A", on: true });
    await setVoices(me, id, { deck: "A::B", on: false });
    await look(id);
    await settle();
    assert.deepEqual(has(), [1, 3, 4, 5]);

    delete decks.A; delete decks["A::B"];
    Object.assign(decks, { Z: 30, "Z::B": 31 });
    for (const n of Object.values(notes)) n.deck = n.deck.replace("A", "Z");
    notes[6] = basic("Z", "辛い", "spicy");
    notes[7] = basic("Z::B", "読む");
    // Moved to a deck that is off, about another word, and without its recording.
    notes[3]!.deck = "C";
    notes[4]!.fields.Front = "水";
    notes[5]!.fields.Back = "x";
    for (const n of [4, 5]) notes[n]!.edited = true;
    await query("UPDATE connections SET state = state - 'voicesEdited' WHERE id = $1", [id]);
    await look(id);
    await settle();
    assert.deepEqual(has(), [1, 3, 6]);
    assert.equal(notes[4]!.fields.Back, "x");
    assert.equal(await shown(id, "Z"), "on 2 of 3, 2 ours");
    assert.equal(await shown(id, "C"), "off 1 of 1, 1 ours");
    // Its next look finds the changed one again, now for water.
    await look(id);
    await settle();
    assert.deepEqual(has(), [1, 3, 4, 6]);
    assert.deepEqual(await states(id), { 1: "added", 3: "added", 4: "added", 5: "refused", 6: "added" });

    // The inner deck follows again once it is what the outer one is.
    await setVoices(me, id, { deck: "Z::B", on: true });
    assert.deepEqual(await query("SELECT deck, wanted FROM recorded_decks WHERE connection_id = $1", [id]), [{ deck: "30", wanted: true }]);
    await look(id);
    await settle();
    assert.deepEqual(has(), [1, 2, 3, 4, 6, 7]);
    await setVoices(me, id, { deck: "Z", on: false });
    assert.deepEqual(await query("SELECT deck, wanted FROM recorded_decks WHERE connection_id = $1", [id]), []);
    assert.equal(await shown(id, "Z"), "off 5 of 6, 5 ours");
    await assert.rejects(removeVoices({ id: "00000000-0000-0000-0000-000000000000", is_admin: false }, id, { deck: "Z" }), /does not exist/);
    await query("DELETE FROM connections WHERE id = $1", [id]);
  });

  it("writes to no card that changes under it, and goes on after Anki was closed", async () => {
    const { url, notes, hooks } = await ankiWith({ A: 40 }, { 1: { model: "Basic", deck: "A", fields: { Front: "読む", Back: "x" } }, 2: { model: "Basic", deck: "A", fields: { Front: "読む", Back: "x" } } });
    const id = await connect("anki", { url });
    await setVoices(me, id, { deck: "A", on: true });
    await look(id);
    // Somebody types into the first one while its sound is on the way, and replaces the word of the second.
    let typed = 0;
    hooks.before = (action) => { if (action === "storeMediaFile" && typed++ === 0) { notes[1]!.fields.Back = "x, and more"; notes[2]!.fields.Front = "猫"; } };
    await settle();
    assert.match(notes[1]!.fields.Back!, /^x, and more \[sound:zuke-said-/);
    assert.equal(notes[2]!.fields.Back, "x");

    notes[3] = { model: "Basic", deck: "A", fields: { Front: "読む", Back: "x" } };
    await look(id);
    hooks.before = () => { throw new Error("collection is not available"); };
    await assert.rejects(workOnCards());
    // Rests for a while rather than asking a closed app again and again.
    assert.equal(await workOnCards(), false);
    assert.equal((await states(id))[3], "unread");
    await query("DELETE FROM connections WHERE id = $1", [id]);
  });

  it("backs off when a site refuses, and asks again a month later for what was not there", async () => {
    const { url, notes } = await ankiWith({ A: 50 }, { 1: { model: "Basic", deck: "A", fields: { Front: "猫", Back: "cat" } } });
    const id = await connect("anki", { url });
    await query("DELETE FROM recordings WHERE audio IS NULL");
    await setVoices(me, id, { deck: "A", on: true });
    await look(id);
    await workOnCards();
    outside.status = 429;
    await assert.rejects(findNextRecording(), /429/);
    const asked = outside.asked.length;
    assert.equal(await findNextRecording(), false);
    assert.equal(outside.asked.length, asked);
    outside.status = 200;
    HOSTS.commons.pausedUntil = 0;
    await settle();
    assert.equal(await shown(id, "A"), "on 0 of 1, 0 ours");
    assert.equal(await findNextRecording(), false);

    outside.commons.push(["LL-Q5287 (jpn)-Ada-猫.wav", "猫", "Ada"]);
    await query("UPDATE recordings SET asked_at = now() - interval '31 days' WHERE audio IS NULL");
    assert.match(await shown(id, "A"), /busy/);
    await settle();
    assert.match(notes[1]!.fields.Back!, /^cat \[sound:zuke-said-/);
    // A page that is not one of results says nothing about the word, so it is not taken for missing.
    notes[2] = { model: "Basic", deck: "A", fields: { Front: "読む", Back: "to read" } };
    await query("DELETE FROM recordings");
    await look(id);
    await workOnCards();
    outside.closed = true;
    await assert.rejects(findNextRecording(), /page of results/);
    assert.equal(await findNextRecording(), false);
    assert.deepEqual(await query("SELECT say FROM recordings"), []);
    outside.closed = false;
    HOSTS.ojad.pausedUntil = 0;
    await settle();
    assert.match(notes[2]!.fields.Back!, /^to read \[sound:zuke-said-/);
    await query("DELETE FROM connections WHERE id = $1", [id]);
  });

  it("leaves a word alone that is one in two languages, where a deck has cards in both", async () => {
    await query("INSERT INTO dictionary_versions (language, version) VALUES ('fr', '1')");
    await query("INSERT INTO user_languages (user_id, language, goal_minutes, position) VALUES ($1, 'de', 0, 1), ($1, 'fr', 0, 2)", [me.id]);
    for (const [i, word] of ["Tisch", "Stuhl", "Baum", "Hund", "Tag"].entries()) await query("INSERT INTO wiktionary_words (language, id, key, word, data) VALUES ('de', $1, $2, $3, '[]')", [100 + i, word.toLowerCase(), word]);
    for (const [i, word] of ["chaise", "arbre", "Tag"].entries()) await query("INSERT INTO wiktionary_words (language, id, key, word, data) VALUES ('fr', $1, $2, $3, '[]')", [i, word.toLowerCase(), word]);
    outside.commons = ["Tisch", "Stuhl", "Baum", "Hund", "Tag"].map((w) => [`De-${w}.ogg`, "", ""]);
    const card = (deck: string, Front: string): AnkiNote => ({ model: "Basic", deck, fields: { Front, Back: "x" } });
    const { url, notes } = await ankiWith({ One: 70, Two: 71 }, {
      1: card("One", "Tisch"), 2: card("One", "Stuhl"), 3: card("One", "Baum"), 4: card("One", "Hund"), 5: card("One", "Tag"),
      6: card("Two", "Tisch"), 7: card("Two", "Stuhl"), 8: card("Two", "chaise"), 9: card("Two", "arbre"), 10: card("Two", "Tag"),
    });
    const id = await connect("anki", { url });
    for (const deck of ["One", "Two"]) await setVoices(me, id, { deck, on: true });
    await look(id);
    await settle();
    assert.deepEqual(Object.keys(notes).map(Number).filter((n) => /zuke-said/.test(notes[n]!.fields.Back!)), [1, 2, 3, 4, 5, 6, 7]);
    await query("DELETE FROM connections WHERE id = $1", [id]);
    await query("DELETE FROM user_languages WHERE user_id = $1 AND language <> 'ja'", [me.id]);
  });

  it("waits for the dictionary of a deck, and starts over when the deck gets another language", async () => {
    await query("INSERT INTO wiktionary_words (language, id, key, word, data) VALUES ('de', 200, 'pain', 'Pain', '[]'), ('fr', 200, 'pain', 'pain', '[]')");
    outside.commons = [["De-Pain.ogg", "", ""], ["Fr-pain.ogg", "", ""], ["LL-Q5287 (jpn)-Ada-水.wav", "水", "Ada"], ["LL-Q150 (fra)-Eva-pain.wav", "pain", "Eva"]];
    await query("DELETE FROM recordings");
    await query("DELETE FROM dictionary_versions WHERE language = 'de'");
    const { url, notes } = await ankiWith({ A: 80, B: 81 }, { 1: { model: "Basic", deck: "A", fields: { Front: "Pain", Back: "x" } }, 2: { model: "Basic", deck: "B", fields: { Front: "水", Back: "water" } } });
    const id = await connect("anki", { url, decks: { A: "de", B: "ja" } });
    for (const deck of ["A", "B"]) await setVoices(me, id, { deck, on: true });
    assert.equal(await look(id), false);
    await settle();
    // The other deck does not wait with it, and the page goes on asking.
    assert.match(notes[2]!.fields.Back!, /zuke-said/);
    assert.equal(notes[1]!.fields.Back, "x");
    assert.equal(await shown(id, "A"), "on 0 of 0, 0 ours, busy");

    await query("INSERT INTO dictionary_versions (language, version) VALUES ('de', '1')");
    assert.equal(await look(id), true);
    await settle();
    const german = notes[1]!.fields.Back!;
    assert.match(german, /zuke-said/);
    assert.equal(await shown(id, "A"), "on 1 of 1, 1 ours");

    await query(`UPDATE connections SET config = jsonb_set(config, '{decks}', '{"A": "fr", "B": "ja"}') WHERE id = $1`, [id]);
    for (let i = 0; i < 2; i++) { await look(id); await settle(); }
    assert.match(notes[1]!.fields.Back!, /^x \[sound:zuke-said-[0-9a-f]+\.mp3\]$/);
    assert.notEqual(notes[1]!.fields.Back, german);
    await query("DELETE FROM connections WHERE id = $1", [id]);
  });

  it("does the same on Mochi, one question at a time", async () => {
    type MochiCard = { id: string; "deck-id": string; content: string; fields?: Record<string, { id: string; value: string }>; "template-id"?: string; "manual-tags"?: string[]; "trashed?"?: string };
    const cards: Record<string, MochiCard> = {
      a: { id: "a", "deck-id": "d", content: "# 読む\n\n---\n\nto read" },
      b: { id: "b", "deck-id": "d", content: "水\n---\nwater ![](@media/abcd1234.mp3)" },
      c: { id: "c", "deck-id": "d", content: "水" },
      z: { id: "z", "deck-id": "d", content: "# 水\n\n水を飲む\n\n---\n\nみず\n\nwater\n\n![](@media/0123456789abcdef.mp3)", "manual-tags": ["zuke"] },
      t: { id: "t", "deck-id": "d", content: "", "template-id": "T", fields: { w: { id: "w", value: "水" }, m: { id: "m", value: "water" } } },
      gone: { id: "gone", "deck-id": "d", content: "水\n---\nwater", "trashed?": "2026-01-01" },
    };
    const before = structuredClone(cards), attached = new Map<string, string>(), decks = [{ id: "d", name: "Words" }];
    let refuse = 1, asked: string[] = [];
    elsewhere = (host, at, req, sent) => {
      assert.equal(host, "app.mochi.cards");
      const url = new URL(at, "https://x"), [, , kind, id, , name] = url.pathname.split("/");
      if (refuse-- > 0) return { status: 429 };
      if (kind === "decks") return { json: { docs: url.searchParams.has("bookmark") ? [] : decks, bookmark: "x" } };
      if (kind === "templates") return { json: { content: "# << Word >>\n---\n<< Meaning >>", fields: { m: { id: "m", name: "Meaning", pos: "b" }, w: { id: "w", name: "Word", pos: "a" } } } };
      if (name) {
        if (req.method === "DELETE") attached.delete(`${id}/${name}`); else attached.set(`${id}/${name}`, sent);
        return { json: {} };
      }
      // Two pages, and Mochi goes on giving bookmarks until one is empty.
      if (!id) { const deck = url.searchParams.get("deck-id"), all = Object.values(cards).filter((c) => !deck || c["deck-id"] === deck), page = Number(url.searchParams.get("bookmark") ?? 0); if (!page) asked.push(deck ?? "all"); return { json: { docs: all.slice(page * 4, page * 4 + 4), bookmark: String(page + 1) } }; }
      if (req.method === "GET") return cards[id] ? { json: cards[id] } : { status: 404 };
      const change = JSON.parse(sent);
      Object.assign(cards[id]!, change, change.fields ? { fields: { ...cards[id]!.fields, ...change.fields } } : {});
      return { json: cards[id] };
    };
    outside.commons = [["LL-Q5287 (jpn)-Ada-水.wav", "水", "Ada"]];
    await query("DELETE FROM recordings");
    const id = await connect("mochi", {});
    await setVoices(me, id, { deck: "d", on: true });
    await look(id);
    await settle();
    assert.match(cards.a!.content, /^# 読む\n\n---\n\nto read\n\n!\[\]\(@media\/zuke[0-9a-f]{12}\.mp3\)$/);
    assert.match(cards.z!.content, /0123456789abcdef\.mp3\)\n\n!\[\]\(@media\/zuke[0-9a-f]{12}\.mp3\)$/);
    assert.match(cards.t!.fields!.m!.value, /^water\n\n!\[\]\(@media\/zuke[0-9a-f]{12}\.mp3\)$/);
    for (const same of ["b", "c", "gone"]) assert.deepEqual(cards[same], before[same]);
    assert.equal(attached.size, 3);
    assert.match([...attached.values()][0]!, /mp3:</);
    assert.equal(await shown(id, "Words"), "on 4 of 5, 3 ours");

    await look(id);
    await settle();
    await setVoices(me, id, { deck: "d", on: false });
    await removeVoices(me, id, { deck: "d" });
    await settle();
    assert.deepEqual(cards, before);
    assert.equal(attached.size, 0);

    // Too few new cards to tell, so the others of their kind say where the word is, from decks in that language only.
    const connection = { ...open((await query<Stored>("SELECT * FROM connections WHERE id = $1", [id]))[0]!), config: { decks: { d: "ja", f: "fr" } } }, few = [{ card: "a", kind: "text d", fields: ["読む", "to read"] }];
    for (let i = 0; i < 25; i++) cards[`n${i}`] = { id: `n${i}`, "deck-id": i < 22 ? "d" : "f", content: "はし\n---\n読む" };
    decks.push({ id: "f", name: "French" });
    const kept = async () => (await query<Stored>("SELECT * FROM connections WHERE id = $1", [id]))[0]!.state.wordFields, alike = async (kinds: string[], language: string, rest: boolean) => (await SOURCES.mochi!.alike!(connection, kinds, language, rest)).length;
    asked = [];
    connection.state = {};
    assert.deepEqual(await fieldsFor(connection, "ja", few, false), { "ja/text d": 1 });
    assert.deepEqual([await alike(["text f"], "ja", true), await alike(["text f", "text gone"], "fr", false), await alike(["text d", "T"], "ja", false)], [0, 3, 27]);
    assert.deepEqual(asked, ["d", "f", "f", "all"], "no more than there is to look at");

    // Where there was no field, a few new cards do not have the others asked for again. That is done now and then.
    await query("UPDATE connections SET state = state || '{\"wordFields\": {\"ja/text d\": -1, \"ja/text gone\": -1}}' WHERE id = $1", [id]);
    await query("INSERT INTO card_recordings (connection_id, card, deck, state, says) VALUES ($1, 'n1', 'd', 'waiting', '{}')", [id]);
    connection.state = { wordFields: { "ja/text d": -1, "ja/text gone": -1 } };
    asked = [];
    assert.deepEqual(await fieldsFor(connection, "ja", few, false), { "ja/text d": -1 });
    for (let i = 0; i < 2; i++) await lookAgain(connection);
    assert.deepEqual([asked, await kept(), connection.state.wordFields], [["d"], { "ja/text d": 1 }, { "ja/text d": 1 }], "nothing is kept about a deck that is gone");
    assert.deepEqual(await query("SELECT state FROM card_recordings WHERE connection_id = $1 AND card = 'n1'", [id]), [{ state: "unread" }]);
    elsewhere = () => ({ status: 404 });
  });
});
