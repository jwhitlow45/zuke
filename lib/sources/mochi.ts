import { plural } from "../format";
import { explainError, Missing } from "../net";
import { formMarkdown } from "../wordForm";
import { attach, call, detach, listDecks, makeDeck, renameDeck } from "./mochiApi";
import { alikeInMochi, learnedInMochi, mochiDue, pollMochi } from "./mochiReviews";
import { mochiVoices } from "./mochiVoices";
import { AUTOMATIC, type Source } from "./types";

/** Mochi, a flashcard app with an official API. Cards are written in Markdown. Nothing but Mochi itself can answer them. */

const audioFile = (wordId: string) => `${wordId.replaceAll("-", "").slice(0, 16)}.mp3`;

const escape = (s: string) => s.replace(/([\\`*_{}[\]<>#|])/g, "\\$1");

export const mochi: Source = {
  intervalSeconds: 900,

  decks: {
    list: listDecks,
    create: async (c, name) => void (await makeDeck(c, name)),
    rename: renameDeck,
    // Into the trash and not deleted, so it can be brought back in Mochi.
    remove: (c, id) => call(c, `decks/${encodeURIComponent(id)}`, { "trashed?": new Date().toISOString() }),
  },

  voices: mochiVoices,
  due: mochiDue,
  poll: pollMochi,
  learned: learnedInMochi,
  alike: alikeInMochi,

  async test(c) {
    const decks = (await listDecks(c)).map(({ id, name }) => ({ id, name })).sort((a, b) => (a.name < b.name ? -1 : 1));
    return { message: `Connected. Found ${plural(decks.length, "deck")}.`, decks, wordDecks: [{ id: AUTOMATIC, name: "Zuke deck for each language" }, ...decks] };
  },

  async send(c, w, deck, { audio }) {
    const at = w.matched ? w.sentence.indexOf(w.matched) : -1;
    const sentence = at < 0 ? escape(w.sentence) : `${escape(w.sentence.slice(0, at))}**${escape(w.matched!)}**${escape(w.sentence.slice(at + w.matched!.length))}`;
    const front = [`# ${escape(w.word)}`, sentence];
    const back = [w.reading && escape(w.reading), escape(w.meaning), w.url ? `[${escape(w.title ?? "Source")}](${w.url})` : w.title && escape(w.title)];
    const sound = await audio();
    const file = audioFile(w.id);
    if (sound) back.push(`![](@media/${file})`);
    const { id } = await call<{ id: string }>(c, "cards/", { "deck-id": deck, content: `${front.filter(Boolean).join("\n\n")}\n\n---\n\n${back.filter(Boolean).join("\n\n")}`, "manual-tags": ["zuke"] });
    // The card is there now, so an error here must not have it made again.
    if (sound) await attach(c, id, file, sound).catch((err: unknown) => console.warn(`Mochi did not take the audio of a card: ${explainError(err)}`));
    return id;
  },

  async changeAudio(c, w, id, sound) {
    const path = `cards/${encodeURIComponent(id)}`, file = audioFile(w.id), line = `![](@media/${file})`;
    const read = () => call<{ content?: string }>(c, path).then((card) => card.content ?? "", (err: unknown) => { if (err instanceof Missing) return null; throw err; });
    const had = await read();
    if (had === null || had.includes(line) === (sound !== null)) return;
    if (sound) await attach(c, id, file, sound);
    // Read again, so that nothing somebody wrote in the meantime is lost.
    const content = await read();
    if (content === null || content.includes(line) === (sound !== null)) return;
    await call(c, path, { content: sound ? `${content}\n\n${line}` : content.replace(`\n\n${line}`, "").replace(line, "") });
    if (!sound) await detach(c, id, file);
  },

  async addForm(c, w, id, form) {
    const path = `cards/${encodeURIComponent(id)}`, text = formMarkdown(form, escape);
    const content = await call<{ content?: string }>(c, path).then((card) => card.content ?? "", (err: unknown) => { if (err instanceof Missing) return null; throw err; });
    if (content !== null && !content.includes(text)) await call(c, path, { content: `${content}\n\n${text}` });
  },

  /** Into the trash, like decks. */
  async unsend(c, { card }) {
    if (!card) return;
    await call(c, `cards/${encodeURIComponent(card)}`, { "trashed?": new Date().toISOString() }).catch((err: unknown) => { if (!(err instanceof Missing)) throw err; });
  },
};
