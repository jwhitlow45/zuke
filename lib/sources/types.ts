import type { Playing } from "../live";
import type { Rule, SubtitleRule } from "../decide";
import type { NewEntry, Observed, OnDuplicate } from "../entries";
import type { SavedWord } from "../cards";
import type { Chapter } from "../chapters";
import type { More, Wish } from "../more";
import type { Picture, Quality } from "../quality";
import type { Line } from "../transcripts";
import type { WordForm } from "../wordForm";
import { languageName } from "../languages";
import { NESTED } from "./catalog";

/** What every trackable source looks like to the worker and to the Sources page. */

export type Connection = {
  id: string;
  user_id: string;
  type: string;
  name: string;
  config: Record<string, unknown>;
  /** Decrypted for the duration of one poll. */
  secret: string;
  state: Record<string, unknown>;
  allow_private: boolean;
  created_at?: Date;
};

/** A finished play read later from a player's own list of them. `key` is the one the live check would have used for it. */
export type Heard = { key: string; entry: NewEntry };

/** What a source hands back. The worker stores all of it in one transaction. */
export type PollResult = {
  /** For players: everything playing right now. */
  playing?: Playing[];
  /** For logs: finished activity to record. */
  entries?: { entry: NewEntry; onDuplicate: OnDuplicate }[];
  /** For players: plays the live check may have missed. Each is logged only where it did. */
  played?: Heard[];
  /** External ids of entries whose time is now part of another one. */
  gone?: string[];
  /** Decks that were given another name in their app. Nothing else comes with it: what Zuke knows them by has to change first. */
  renamed?: { from: string; to: string }[];
  /** What it is called where it comes from, for sources that can be renamed there. */
  name?: string;
  /** Only what changed. The rest stays as it is. */
  state?: Record<string, unknown>;
  /** A replacement credential, for services that hand out a new one as they go. */
  secret?: string;
  /** How many of the timed answers are in `entries` now, and what of them waits for the next look. */
  timed?: { read: number; left: TimedAnswer[] };
};

/** Which part of the past to read. `cursor` is whatever the last page returned, and null at the start. */
export type HistoryRequest = { since: Date | null; before: Date; cursor: unknown };
/** One page of the past. A null cursor means there is nothing older. */
export type HistoryPage = { entries: NewEntry[]; cursor: unknown; /** Whose it is, as `changes` says it, from a server that `datesMarks`. */ person?: string };

/** This one word cannot be added, so trying it again is pointless. Any other error means the app could not be reached. */
export class WordRefused extends Error {}

/** Choices offered after a successful connection test. */
export type Discovery = {
  message: string;
  /** `taken` when another connection logs what this one plays already. */
  accounts?: { id: string; name: string; taken?: boolean }[];
  libraries?: string[];
  decks?: { id: string; name: string }[];
  /** Where saved words can go. */
  wordDecks?: { id: string; name: string }[];
  noteTypes?: string[];
};

export type PollContext = {
  targets: string[]; rules: Rule[]; subtitles?: SubtitleRule[]; timezone: string; dayStartHour: number;
  /** The answers given in Zuke since the last look, for apps that keep no time. Asked for after the app, so that it knows of all but the newest. */
  timed?: () => Promise<TimedAnswer[]>;
};

/** How long an answer in Zuke took. `answers` is how many the app counts for it, which is none for one it does not hear of. */
export type TimedAnswer = { item: string; answers: number; at: number; ms: number };

/** One thing in a media server's library. */
export type LibraryItem = {
  id: string;
  kind: "show" | "video";
  title: string;
  series: string | null;
  /** The series it belongs to, when it has a page of its own. */
  show: string | null;
  season: string | null;
  seconds: number | null;
  /** Where the server says it was left, in seconds. */
  position: number;
  watched: boolean;
  /** An episode outside of the seasons. */
  special?: boolean;
};

export type LibraryVideo = {
  item: LibraryItem;
  observed: Observed;
  /** In the same order as `observed.tracks`. */
  audio: { id: string; label: string }[];
  /** What to look for elsewhere. */
  about: { names: string[]; season: number | null; episode: number | null; /** The day it was first shown, as YYYY-MM-DD. */ aired: string | null; /** Of the show or film on IMDb and TMDB, where the server knows them. */ ids?: { imdb?: string; tmdb?: string } };
  picture: Picture;
  /** Empty for a video that has no parts of its own. */
  chapters: Chapter[];
  /** When the server last saw it played. */
  playedAt: number | null;
  /** The episodes around it. */
  previous: LibraryItem | null;
  next: LibraryItem | null;
};

export type Playback = { session: string; state: "playing" | "paused" | "stopped"; position: number; seconds: number };

/** Something somebody is in the middle of. `observed` tells what language it is in. */
export type Begun = { item: LibraryItem; observed: Observed };
/** Something new in a library: a video, or a show with several new episodes, which `count` says the number of. */
export type Newest = Begun & { count: number };

/** Many episodes tend to be added at once. They are told as one show, in the place of its latest. */
export function asShows<T>(videos: T[], showOf: (video: T) => string | null | undefined): T[][] {
  const groups = new Map<string, T[]>();
  for (const [i, video] of videos.entries()) {
    const key = showOf(video) ?? `video ${i}`;
    groups.set(key, [...(groups.get(key) ?? []), video]);
  }
  return [...groups.values()];
}

type Track = { title?: string | null; forced?: boolean };
const isPartial = ({ title, forced }: Track) => forced || /sign|song|forced/i.test(title ?? "");
/** For sorting subtitles. Tracks for signs and songs hold a handful of lines, and would beat the real ones by coming first. */
export const wholeFirst = (a: Track, b: Track) => Number(isPartial(a)) - Number(isPartial(b));

/** What an episode from a media server is called. */
export const episodeTitle = (season: number, episode: number, name: string) => `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")} ${name}`;

/** A media server whose videos can be played inside Zuke. Paths are on that server, which only Zuke itself talks to. */
export type Library = {
  /** What the person is in the middle of, in every language. */
  shelf(connection: Connection): Promise<Begun[]>;
  search(connection: Connection, text: string): Promise<LibraryItem[]>;
  /** What was added last and nobody has watched, in every language. */
  newest(connection: Connection): Promise<Newest[]>;
  episodes(connection: Connection, showId: string): Promise<LibraryItem[]>;
  /** The playlists of videos somebody made there. */
  playlists(connection: Connection): Promise<{ id: string; title: string; count: number }[]>;
  playlist(connection: Connection, id: string): Promise<LibraryItem[]>;
  video(connection: Connection, id: string): Promise<LibraryVideo>;
  /** Pictures to try, best first. */
  pictures(id: string, kind: LibraryItem["kind"], width: number): string[];
  /**
   * The path of an HLS playlist. `hevc` says the browser can play it, which spares the server from converting.
   * `exact` asks for pieces that start exactly where the playlist says, for Safari's own player, which places
   * the first piece after a jump by the playlist rather than by the times inside it.
   */
  play(connection: Connection, id: string, options: { audio: string | null; session: string; hevc: boolean; exact: boolean; quality: Quality }): Promise<string>;
  /** The paths a playlist may lead to. Nothing else is ever passed through. */
  streamable: RegExp;
  headers(connection: Connection): Record<string, string>;
  /** Tells the server how far along it is, so other apps resume from there, and that it was watched once it is over. */
  report(connection: Connection, id: string, playback: Playback): Promise<void>;
  /** Whom a change there would be about, by what the server itself tells people apart. Null when that is not the person this connection follows. Asked once before any number of changes, which then go by the `connection` it gives: that stays with this person, whoever has their name by then. */
  changes(connection: Connection): Promise<{ person: string; connection: Connection } | null>;
  /** Says whether a video was watched. The server forgets along with that where it was left. */
  mark(connection: Connection, id: string, watched: boolean): Promise<void>;
  /** Puts back where a video was left, and changes nothing else about it. */
  leaveAt(connection: Connection, id: string, left: { position: number; seconds: number; watched: boolean }): Promise<void>;
  /** Set where its history has what was only marked among what played. */
  datesMarks?: true;
  /** Takes a video off what the person is in the middle of, until it plays again, on Emby in Zuke. Left out where the server has no way to. */
  hide?(connection: Connection, id: string): Promise<void>;
  /** The video file itself, and which of the sound tracks in it one of `video`'s is, counted from zero. */
  file(connection: Connection, id: string, audio: string | null): Promise<{ path: string; track: number }>;
  /** Null for the language takes whichever there are, to compare timings with. */
  subtitles(connection: Connection, id: string, language: string | null): Promise<Line[] | null>;
  /** Adds subtitles that are kept apart from the files of the video, and says which id they got. `instead` is the id of those they replace. */
  addSubtitles?(connection: Connection, id: string, subtitles: { language: string; srt: string; instead: string | null }): Promise<string>;
  /** Removes what was added under this id. Nothing else is ever removed. */
  removeSubtitles?(connection: Connection, id: string, added: string): Promise<void>;
};

/** One deck in a flash card app. */
export type Deck = {
  id: string;
  name: string;
  /** What it stays known by when it gets another name, where that is not its id. */
  key?: string;
  /** Ids of the decks it is inside, nearest first, where the id does not say so by itself. */
  around?: string[];
  /** Without what is in decks inside it. Null when the app does not say. */
  cards: number | null;
  /** To study today, including decks inside it. */
  due?: number;
  /** Belongs to the app itself, so it cannot be changed. */
  builtIn?: boolean;
  /** Only holds cards of other decks for a while, as the one Anki makes for custom study. Their reviews count for those. */
  session?: boolean;
};

/** `card` is null for cards from before their names were kept. */
/** `deck` is where it went, as the app knows it. Null for cards from before Zuke kept that. */
export type SentCard = { card: string | null; word: string; reading: string | null; deck: string | null };

/** Decks that can be looked after from inside Zuke. */
export type DeckShelf = {
  list(connection: Connection): Promise<Deck[]>;
  create(connection: Connection, name: string): Promise<void>;
  rename(connection: Connection, id: string, name: string): Promise<void>;
  remove(connection: Connection, id: string): Promise<void>;
};

/** What is on one card, where somebody still has it. */
export type CardText = LearnedCard & {
  /** Somebody recorded its word already, or Zuke did. A recording of a whole sentence does not count. */
  spoken: boolean;
  /** Among them is one of Zuke's. */
  ours: boolean;
  /** How many cards the app makes of it. */
  count: number;
};

/** One recording to add. `name` is made of letters and digits, and always the same for the same sound. */
export type Voice = { name: string; audio: Buffer };

/** Apps that take a recording of a person saying the word, for cards that are there already. */
export type Voices = {
  /** How long to wait before looking for new cards again. */
  minutes: number;
  /** Every card in one deck, without those in decks inside it. With what is on it where asking for that costs nothing more. */
  cards(connection: Connection, deck: Deck): Promise<{ card: string; text?: CardText }[]>;
  /** Cards that were changed lately, for apps where `cards` does not say what is on them. */
  edited?(connection: Connection, deck: Deck): Promise<string[]>;
  /** What is on these cards. One that is gone is left out. */
  read(connection: Connection, cards: string[]): Promise<CardText[]>;
  /** Which deck each of these is in by now. One that is gone is left out. */
  whereabouts(connection: Connection, cards: string[], decks: Deck[]): Promise<Map<string, string>>;
  /**
   * Adds recordings to a card, read again right before. `fits` says whether it still has the word they are of.
   * "none" is for a card with no place for sound that would not give the answer away, and "other" for one that is about something else by now.
   */
  add(connection: Connection, card: string, voices: Voice[], fits: (card: CardText) => boolean): Promise<"added" | "spoken" | "none" | "other" | "gone">;
  /** Takes exactly those off again. */
  remove(connection: Connection, card: string): Promise<void>;
};

/** What there is to study today. */
export type Due = { new: number; learning: number; review: number };
/** Decks inside others are named "Outer::Inner", and count for the outer one too. */
/** `session` marks a deck that only holds cards of others for a while, as Anki's custom study makes one. */
export type StudyDeck = Due & { id: string; name: string; session?: boolean };

/** What an answer says about how well the card was known. Answers are colored by it. */
export type Grade = "forgot" | "hard" | "good" | "easy";

/** One card with both of its sides. They are HTML from the app, so the page takes them apart before it shows any of it. */
export type StudyCard = {
  id: string;
  /** Changes with every answer, so one that arrives twice counts once. */
  stamp: string;
  kind: keyof Due;
  /** The deck it is in, by name, which can be one inside the deck that was opened. */
  deck: string;
  front: string;
  back: string;
  css: string;
  /** Which of the cards of its note it is, as styles can tell them apart. */
  number: number;
  /** Whether its sounds play by themselves, and whether playing those of the back again plays those of the front first. */
  autoplay: boolean;
  replays: boolean;
  /** Asked over the answers, where they alone do not say what they are about. */
  asks?: string;
  /** What can be answered, from the worst to the best, and when the card comes back after it. */
  answers: { label: string; grade: Grade; wait?: string }[];
  /** The place of the answer most cards get, where it is not the usual one for that many answers. */
  usual?: number;
};

/** `rating` is the place of the answer among those of the card. */
export type StudyStep = { deck: string; answer?: { card: string; stamp: string; rating: number; milliseconds: number }; undo?: boolean };

export type StudyTurn = {
  /** What the deck is called. */
  name: string;
  /** The one to answer now, and the one that most likely comes after it. */
  cards: StudyCard[];
  due: Due;
  /** With nothing left now, the cards that come back today, and when the first of them does. */
  later: { cards: number; seconds: number } | null;
  undo: boolean;
  /** Whether the answer was taken. It is not for a card that was answered already, here or elsewhere. */
  counted: boolean;
  /** What else the deck has besides what is due: more ways to study it, or for a session, putting its cards back. */
  more: "ways" | "session" | null;
  /** Looking through cards on the side. The app does not hear of the answers. */
  practice?: boolean;
  /** How much of the time an answer took the app keeps, in milliseconds. */
  taken?: number;
  /** What was answered, for an app that keeps no time. */
  given?: Pick<TimedAnswer, "item" | "answers">;
};

/** `version` changes with the content. "same" when it is still the version somebody has. */
export type StudyFile = { bytes: Buffer; version: string | null } | "same" | null;

/**
 * Answering the cards of an app inside Zuke. The app itself says which card
 * comes next and when it comes back, and keeps every answer, so its other
 * programs go on from there. Only for apps with an official way to do that.
 */
export type Study = {
  /** `syncing` while the app looks for changes from other devices, which can still change this. */
  decks(connection: Connection): Promise<{ decks: StudyDeck[]; syncing: boolean }>;
  /** The same as the app knows it now, for asking again and again: without it looking for changes from other devices first. */
  waiting?(connection: Connection): Promise<StudyDeck[]>;
  /** Gives an answer or takes back the last one, if asked to, and gets the next card. */
  turn(connection: Connection, step: StudyStep): Promise<StudyTurn>;
  /** How to study more of a deck than is due. */
  more(connection: Connection, deck: string): Promise<More>;
  /** Gets the cards for that ready, and gives the deck they are in. */
  begin(connection: Connection, deck: string, wish: Wish): Promise<string>;
  /** A picture, sound, or font of the cards, by the name they give it. */
  file(connection: Connection, name: string, had: string | null): Promise<StudyFile>;
  /** For apps whose cards Zuke can add something to while it shows them. */
  notes?: StudyNotes;
};

/** What is on a card that is being studied, apart from how its deck shows it. */
export type StudyNote = LearnedCard & {
  /** Zuke made it. */
  made: boolean;
  /** The card shows a pitch accent already. */
  pitched: boolean;
};
export type StudyNotes = {
  /** By the id of the card. One that is gone is left out. */
  read(connection: Connection, cards: string[]): Promise<Map<string, StudyNote>>;
};

/** Which cards of a deck to look at: those with these words on them, and those in this state. */
export type CardSearch = { words: string[]; show: CardState | null; order: "newest" | "oldest" };
/** How many cards of a list are asked for in one go. */
export const CARDS_AT_ONCE = 60;
export const CARD_STATES = ["new", "due", "suspended"] as const;
export type CardState = (typeof CARD_STATES)[number];

/** A card in the list of everything in a deck, drawn as it is for studying. */
export type DeckCard = Pick<StudyCard, "id" | "deck" | "front" | "back" | "css" | "number"> & {
  /** What the card was made from. Others can share it, and are removed along with it. */
  note: string;
  suspended: boolean; reviews: number;
};
/** Looking through the cards of a deck, due or not. */
export type DeckCards = {
  /** Every card in the deck and in the decks inside it. Null when there is no such deck. */
  find(connection: Connection, deck: string, search: CardSearch): Promise<{ name: string; cards: string[] } | null>;
  /** One that is gone is left out. */
  read(connection: Connection, cards: string[]): Promise<DeckCard[]>;
  /** All cards made from the same as this one, itself included. */
  together(connection: Connection, card: DeckCard): Promise<string[]>;
  remove(connection: Connection, card: DeckCard): Promise<void>;
  /** A suspended card stays in its deck and does not come up. */
  suspend(connection: Connection, card: string, on: boolean): Promise<void>;
};

/** For apps that say what is due but take no answers from others. `open` is the address where the cards are answered. */
export type DueElsewhere = { open: string; decks(connection: Connection): Promise<StudyDeck[]> };

/** Said to the person who studies as it is. `setup` when what is missing can be set up. */
export class StudyProblem extends Error {
  constructor(message: string, readonly setup = false) { super(message); }
}

export type SubtitleFile = { url: string; name: string };
const READABLE = /\.(srt|ass|ssa|vtt)$/i;
export const readableSubtitles = (name: string) => READABLE.test(name);

/** Subtitle files that people share, for videos that came without. */
export type Collection = {
  has(language: string): boolean;
  /** Best first. Their addresses reach the browser, so they must not hold a key. */
  find(connection: Connection, about: LibraryVideo["about"], language: string): Promise<SubtitleFile[]>;
  /** Where the addresses of its files begin. */
  origin: string;
  download(connection: Connection, url: string): Promise<Buffer>;
};

export type Source = {
  intervalSeconds: number;
  /** In seconds, for a source that is not looked at evenly: how long after the last look the next one is due. `failed` is how often it did not work since. */
  wait?(state: Record<string, unknown>, failed: number): number;
  library?: Library;
  collection?: Collection;
  decks?: DeckShelf;
  study?: Study;
  cards?: DeckCards;
  due?: DueElsewhere;
  voices?: Voices;
  /** Trades something short lived, such as a pairing code, for what should be stored. */
  prepare?(connection: Connection): Promise<{ config: Record<string, unknown>; secret: string }>;
  test(connection: Connection): Promise<Discovery>;
  /** What a server that several people watch on is known by, whatever address it has. */
  server?(connection: Connection): Promise<string | undefined>;
  poll(connection: Connection, context: PollContext): Promise<PollResult>;
  /** Reads what was played before the connection was made, or while Zuke could not look, newest first, a page at a time. */
  history?(connection: Connection, context: PollContext, request: HistoryRequest): Promise<HistoryPage>;
  /**
   * Adds one saved word as a flashcard, and says what the app calls it. Null when somebody else's card was there already.
   * `making` is told about a deck before it is made, so one that comes to be always counts, whatever fails after.
   * `readOtherwise` are the cards of words that only look the same, which are not this word's own.
   * `audio` is the sentence as it was said, an MP3, when there is one.
   */
  send?(connection: Connection, word: SavedWord, deck: string, about: { making: (deck: string) => Promise<void>; readOtherwise: string[]; audio: () => Promise<Buffer | null> }): Promise<string | null>;
  /** Removes that card again. Does nothing when it is gone. */
  unsend?(connection: Connection, card: SentCard): Promise<void>;
  /** Puts the sentence as it was said on a card that is there already, or takes it off again when `audio` is null. For apps whose cards can play it. Does nothing when the card is gone. */
  changeAudio?(connection: Connection, word: SavedWord, card: string, audio: Buffer | null): Promise<void>;
  /** Explains on a card that is there already which form the word has in its sentence. Does nothing where that is on it, or when the card is gone or was made from another sentence. */
  addForm?(connection: Connection, word: SavedWord, card: string, form: WordForm): Promise<void>;
  /** The cards somebody remembers by now, with what is on those that are not among `had`. `languages` leaves out the decks of others. */
  learned?(connection: Connection, languages: string[], had: Set<string>): Promise<{ cards: string[]; added: LearnedCard[] }>;
  /** Cards of these kinds in decks of that language, remembered or not, which say in which field the word is. With `rest`, decks nobody has chosen a language for are of it too. For apps whose cards are filled in by hand. */
  alike?(connection: Connection, kinds: string[], language: string, rest: boolean): Promise<LearnedCard[]>;
  /** Decks with cards whose language nobody has chosen. `known` has what `seen` was for those that were read before, and only the others are read. */
  undecided?(connection: Connection, known: Map<string, string>): Promise<UndecidedDeck[]>;
  /** Called once a connection is removed or paused, for sources that hold something open. */
  stop?(connectionId: string): void;
  /** Connections currently held open. */
  open?(): string[];
};

/** `kind` is shared by cards that are filled in the same way, so which field has the word is found once for all of them. */
export type LearnedCard = { card: string; kind: string; fields: string[] };

/** `key` stays when it is given another name. `seen` changes with its cards and reviews, and `sample` is some of its cards. */
export type UndecidedDeck = { deck: string; key: string; seen: string; read?: { cards: number; reviews: number; seconds: number; sample: LearnedCard[] } };

/** The deck choice that lets Zuke make and pick decks itself. */
export const AUTOMATIC = "zuke:automatic";
/** What such a deck is called: one for each language inside another, where an app has that. */
export const automaticDeck = (language: string, type: string) => (NESTED.includes(type) ? `Zuke::${languageName(language)}` : "Zuke");

export const str = (config: Record<string, unknown>, key: string): string => {
  const value = config[key];
  return typeof value === "string" ? value : "";
};

/** Joins a base address that may or may not end in a slash or carry a path prefix. */
export const join = (base: string, path: string) => base.replace(/(?<!\/)\/+$/, "") + path;
