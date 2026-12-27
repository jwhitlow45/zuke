import { escapeHtml } from "../cards";
import { DAYS, isWay, offer, ofCards, ofDays, WAYS, type WayId } from "../more";
import { request, requestBytes } from "../net";
import { shuffled } from "../shuffle";
import { StudyProblem, type Connection, type Study, type StudyCard, type StudyStep, type StudyTurn } from "./types";
import { get, headersFor, nextPage, WANIKANI, type Pages } from "./wanikaniApi";

/**
 * Reviews and lessons of WaniKani, through its official API, and what it calls
 * Extra Study, whose answers it does not take from anybody. It takes one
 * answer per request, and at most 60 requests a minute. Everything else is
 * therefore asked for in one go and kept: what is due for some minutes, and
 * what is on the cards for as long as Zuke runs, as WaniKani asks its apps to do.
 */

type Assignment = { subject_id: number; subject_type: string; available_at: string | null; unlocked_at?: string | null; started_at?: string | null; hidden: boolean };
type Statistic = { subject_id: number; subject_type: string } & Record<`${"meaning" | "reading"}_${"incorrect" | "current_streak"}`, number>;
type Subject = {
  characters: string | null;
  character_images?: { url: string; content_type: string }[];
  meanings: { meaning: string; primary: boolean; accepted_answer: boolean }[];
  readings?: { reading: string; primary: boolean; accepted_answer: boolean; type?: string }[];
  parts_of_speech?: string[];
  meaning_mnemonic: string;
  reading_mnemonic?: string;
  pronunciation_audios?: { url: string; content_type: string }[];
};
type Waiting = { id: number; subject: number; type: string; since: string };

const NAMES = { reviews: "Reviews", lessons: "Lessons" };
type Kind = keyof typeof NAMES;
const kindOf = (deck: string): Kind => (deck === "lessons" ? "lessons" : "reviews");
/** For how long the list stays as it is: when somebody looks at what is due, and in the middle of answering. */
const LIST_LASTS = { fresh: 5 * 60_000, kept: 60 * 60_000 };
const SUBJECTS_AT_ONCE = 100;
/** A page can be 500 long. Somebody with more than this to do has enough until the next look. */
const LONGEST_LIST = 1000;
const MOST_SUBJECTS = 5000;
const LARGEST_FILE = 10 * 1024 * 1024;
const ALL_LEVELS = 60;

/** Something new that has not sunk in yet is shown again after this many others. */
const AGAIN_AFTER = 5;

const lists = new Map<string, { at: number; secret: string; waiting: Waiting[] }>();
const subjects = new Map<number, Subject>();

/** Without a subscription only the first levels are open, and answers for others are refused. */
async function levels(c: Connection): Promise<string> {
  const { data } = await get<{ data: { subscription?: { max_level_granted?: number } } }>(c, `${WANIKANI}/user`);
  const most = data.subscription?.max_level_granted ?? ALL_LEVELS;
  return most >= ALL_LEVELS ? "" : `&levels=${Array.from({ length: most }, (_, i) => i + 1).join(",")}`;
}

/** WaniKani teaches the parts of a kanji before it, and the kanji before the words. */
const FIRST = ["radical", "kanji"];
const order = (w: Waiting) => (FIRST.includes(w.type) ? FIRST.indexOf(w.type) : FIRST.length);
/** What opens together does so within a second or two, and not in the order it is taught. */
const opened = ({ since }: Waiting) => since.slice(0, "2026-01-01T00:00".length);
const inOrder = (a: Waiting, b: Waiting) => opened(a).localeCompare(opened(b)) || order(a) - order(b) || a.subject - b.subject;

async function listOf(c: Connection, kind: Kind, how: keyof typeof LIST_LASTS): Promise<Waiting[]> {
  const key = `${c.id} ${kind}`, kept = lists.get(key), now = Date.now();
  // Another token can be another account.
  if (kept?.secret === c.secret && now - kept.at < LIST_LASTS[how]) return kept.waiting;
  const waiting: Waiting[] = [];
  const wanted = kind === "lessons" ? "immediately_available_for_lessons=true" : `srs_stages=1,2,3,4,5,6,7,8&available_before=${encodeURIComponent(new Date(now).toISOString())}`;
  let url: string | null = `${WANIKANI}/assignments?${wanted}&hidden=false${await levels(c)}`;
  while (url && waiting.length < LONGEST_LIST) {
    const page: Pages<Assignment> = await get(c, url);
    for (const { id, data } of page.data) {
      const since = kind === "lessons" ? data.unlocked_at : data.available_at;
      if (since && Date.parse(since) <= now) waiting.push({ id, subject: data.subject_id, type: data.subject_type, since });
    }
    url = nextPage(page);
  }
  const list = { at: now, secret: c.secret, waiting: kind === "lessons" ? waiting.sort(inOrder) : shuffled(waiting) };
  lists.set(key, list);
  return list.waiting;
}

/** What each kind of extra study can bring, as found for the whole month, with when it was learned or missed. */
type Extra = { at: number; secret: string; learned: Waiting[]; missed: Waiting[]; burned: number };
const extras = new Map<string, Extra>();
type Sitting = { deck: string; secret: string; way: WayId; waiting: Waiting[] };
/** Each connection has one at a time. */
const sittings = new Map<string, Sitting>();
const SITTING = /^(lessons|mistakes|burned):(\d+)$/;

const DAY_MS = 86_400_000;
/** Items on the way through these stages were learned not long ago. */
const APPRENTICE = "1,2,3,4";

async function pagesOf<T>(c: Connection, path: string, most = LONGEST_LIST): Promise<{ id: number; data: T; updated: string }[]> {
  const found: { id: number; data: T; updated: string }[] = [];
  let url: string | null = `${WANIKANI}/${path}`;
  while (url && found.length < most) {
    const page: Pages<T> = await get(c, url);
    found.push(...page.data.map((d) => ({ id: d.id, data: d.data, updated: d.data_updated_at ?? "" })));
    url = nextPage(page);
  }
  return found;
}

async function extrasOf(c: Connection): Promise<Extra> {
  const kept = extras.get(c.id);
  if (kept?.secret === c.secret && Date.now() - kept.at < LIST_LASTS.fresh) return kept;
  const since = new Date(Date.now() - DAYS.at(-1)! * DAY_MS).toISOString(), open = await levels(c);
  const started = await pagesOf<Assignment>(c, `assignments?srs_stages=${APPRENTICE}&started=true&hidden=false${open}`);
  const answered = await pagesOf<Statistic>(c, `review_statistics?updated_after=${encodeURIComponent(since)}&percentages_less_than=100&hidden=false`);
  const { total_count } = await get<{ total_count: number }>(c, `${WANIKANI}/assignments?burned=true&hidden=false${open}`);
  // A mistake sets the row of right answers back, and the right one that ends the review starts it again.
  const wrong = (s: Statistic, of: "meaning" | "reading") => s[`${of}_incorrect`] > 0 && s[`${of}_current_streak`] <= 1;
  const found = {
    at: Date.now(), secret: c.secret, burned: total_count,
    learned: started.flatMap(({ id, data }) => (data.started_at && data.started_at >= since ? [{ id, subject: data.subject_id, type: data.subject_type, since: data.started_at }] : [])),
    missed: answered.filter(({ data }) => wrong(data, "meaning") || wrong(data, "reading")).map(({ id, data, updated }) => ({ id, subject: data.subject_id, type: data.subject_type, since: updated })),
  };
  extras.set(c.id, found);
  return found;
}

const within = (days: number) => ({ since }: Waiting) => Date.parse(since) >= Date.now() - days * DAY_MS;

async function sit(c: Connection, deck: string): Promise<Sitting | null> {
  const [, way, digits] = SITTING.exec(deck) ?? [];
  if (!isWay(way)) return null;
  const { learned, missed, burned } = await extrasOf(c), amount = Number(digits);
  let waiting = way === "lessons" ? learned.filter(within(amount)) : missed.filter(within(amount));
  if (way === "burned") {
    // With thousands of them, a few levels are enough to pick from.
    const some = burned > LONGEST_LIST ? shuffled(Array.from({ length: ALL_LEVELS }, (_, i) => i + 1)).slice(0, Math.ceil((ALL_LEVELS * LONGEST_LIST) / burned)) : [];
    const items = await pagesOf<Assignment>(c, `assignments?burned=true&hidden=false${some.length ? `&levels=${some.join(",")}` : await levels(c)}`);
    waiting = items.map(({ id, data }) => ({ id, subject: data.subject_id, type: data.subject_type, since: data.available_at ?? "burned" }));
  }
  const sitting = { deck, secret: c.secret, way, waiting: shuffled(waiting).slice(0, way === "burned" ? amount : undefined) };
  sittings.set(c.id, sitting);
  return sitting;
}

async function subjectOf(c: Connection, id: number, along: number[] = []): Promise<Subject | undefined> {
  if (!subjects.has(id)) {
    const missing = [...new Set([id, ...along])].filter((s) => !subjects.has(s)).slice(0, SUBJECTS_AT_ONCE);
    const page = await get<Pages<Subject>>(c, `${WANIKANI}/subjects?ids=${missing.join(",")}`);
    if (subjects.size > MOST_SUBJECTS) subjects.clear();
    for (const s of page.data) subjects.set(s.id, s.data);
  }
  return subjects.get(id);
}

const KINDS: Record<string, string> = { radical: "Radical", kanji: "Kanji", vocabulary: "Vocabulary", kana_vocabulary: "Vocabulary" };
const READINGS: Record<string, string> = { onyomi: "on\u2019yomi", kunyomi: "kun\u2019yomi", nanori: "nanori" };
const CSS = `
.card { text-align: center; }
.kind, .how { font-size: 14px; opacity: .7; }
.subject { font-size: 64px; line-height: 1.3; }
.subject.long { font-size: 40px; }
.subject img { width: 72px; height: 72px; }
.meaning { font-size: 24px; font-weight: 600; margin-top: 12px; }
.also { font-size: 16px; opacity: .7; }
.reading { font-size: 24px; margin-top: 12px; }
.nightMode .subject img { filter: invert(1); }
details { margin-top: 16px; font-size: 16px; text-align: start; }
`;

/** A hint marks what it refers to with tags of its own, such as <radical>. */
const hint = (text: string) => escapeHtml(text).replace(/&lt;(\/?)(?:radical|kanji|vocabulary|meaning|reading|ja)&gt;/g, "<$1b>").replace(/\r?\n/g, "<br>");

const byImportance = <T extends { primary: boolean; accepted_answer: boolean }>(all: T[]) => all.filter((a) => a.accepted_answer).sort((a, b) => Number(b.primary) - Number(a.primary));
const speech = (s: Subject) => s.pronunciation_audios?.findIndex((a) => a.content_type === "audio/mpeg") ?? -1;

/** Only words and kanji are asked for their reading. */
const isRead = (s: Subject) => Boolean(s.readings?.some((r) => r.accepted_answer));

/** Half right is still wrong to WaniKani, but less so. */
const ANSWERS = {
  lesson: [["Not yet", "hard"], ["Learned", "good"]],
  both: [["Neither", "forgot"], ["Meaning", "hard"], ["Reading", "hard"], ["Both", "good"]],
  meaning: [["Wrong", "forgot"], ["Right", "good"]],
} as const;

function drawCard(w: Waiting, s: Subject, lesson: boolean, deck: string = NAMES[lesson ? "lessons" : "reviews"]): StudyCard {
  const picture = s.character_images?.some((i) => i.content_type === "image/svg+xml") ? `<img src="picture-${w.subject}" alt="">` : "";
  const text = s.characters ? escapeHtml(s.characters) : picture;
  const front = `<div class="kind">${KINDS[w.type] ?? ""}</div><div class="subject${(s.characters?.length ?? 0) > 5 ? " long" : ""}" lang="ja">${text}</div>`;
  const [first, ...rest] = byImportance(s.meanings).map((m) => escapeHtml(m.meaning));
  const readings = byImportance(s.readings ?? []);
  const kind = readings[0]?.type ? READINGS[readings[0].type] : undefined;
  const asksReading = isRead(s) && !lesson;
  return {
    id: String(w.id), stamp: w.since, kind: lesson ? "new" : "review", deck, css: CSS, number: 1, autoplay: true, replays: false, front,
    back: [
      front,
      `<div class="meaning">${first ?? ""}</div>`,
      rest.length ? `<div class="also">${rest.join(", ")}</div>` : "",
      readings.length ? `<div class="reading" lang="ja">${readings.map((r) => escapeHtml(r.reading)).join("\u3001")}</div>` : "",
      kind ? `<div class="how">${kind}</div>` : "",
      speech(s) >= 0 ? `<div><zuke-sound name="sound-${w.subject}"></zuke-sound></div>` : "",
      `<details${lesson ? " open" : ""}><summary>Mnemonic</summary><p>${hint(s.meaning_mnemonic)}</p>${s.reading_mnemonic ? `<p>${hint(s.reading_mnemonic)}</p>` : ""}</details>`,
    ].join(""),
    ...(asksReading ? { asks: "Which were right?" } : {}),
    answers: ANSWERS[lesson ? "lesson" : asksReading ? "both" : "meaning"].map(([label, grade]) => ({ label, grade })),
  };
}

/** How many of each were wrong, by the answers of `drawCard`. */
function mistakes(s: Subject, rating: number): { incorrect_meaning_answers: number; incorrect_reading_answers: number } {
  if (!isRead(s)) return { incorrect_meaning_answers: rating === 1 ? 1 : 0, incorrect_reading_answers: 0 };
  return { incorrect_meaning_answers: rating === 1 || rating === 3 ? 1 : 0, incorrect_reading_answers: rating === 1 || rating === 2 ? 1 : 0 };
}

type Change = { path: string; method: "POST" | "PUT"; body: object; /** What a token needs for it. */ permission: string };

/** Takes a card off the list, and tells WaniKani. It goes back on where that failed. */
async function send(c: Connection, list: Waiting[], one: Waiting, { path, method, body, permission }: Change): Promise<boolean> {
  list.splice(list.indexOf(one), 1);
  const refused = (problem: Error) => { list.unshift(one); return problem; };
  const reply = await request(`${WANIKANI}/${path}`, {
    allowPrivate: false, method, headers: { ...headersFor(c), "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(body),
  }).catch((err: Error) => { throw refused(err); });
  if (reply.status === 401 || reply.status === 403) throw refused(new StudyProblem(`This WaniKani token does not allow that. It takes one that may ${permission}.`));
  if (reply.status === 429) throw refused(new StudyProblem("WaniKani takes 60 requests a minute, and that is used up. Try again in a\u00a0minute."));
  // Answered already, on WaniKani itself or in another app.
  if (reply.status === 422 || reply.status === 404 || reply.status === 409) return false;
  if (reply.status < 200 || reply.status >= 300) throw refused(new StudyProblem(`WaniKani did not take the answer. It said ${reply.status}.`));
  return true;
}

async function giveAnswer(c: Connection, kind: Kind, list: Waiting[], { card, stamp, rating }: NonNullable<StudyStep["answer"]>): Promise<boolean> {
  const one = list.find((w) => String(w.id) === card && w.since === stamp);
  if (!one) return false;
  if (kind === "lessons") {
    // From here on WaniKani asks about it in reviews, the first time after some hours.
    if (rating > 1) return send(c, list, one, { path: `assignments/${one.id}/start`, method: "PUT", body: { assignment: { started_at: new Date().toISOString() } }, permission: "start\u00a0assignments" });
    list.splice(list.indexOf(one), 1);
    list.splice(AGAIN_AFTER, 0, one);
    return false;
  }
  const subject = await subjectOf(c, one.subject);
  // The same answer arriving again meanwhile finds nothing.
  if (!subject || !list.includes(one)) return false;
  return send(c, list, one, { path: "reviews", method: "POST", body: { review: { assignment_id: one.id, ...mistakes(subject, rating) } }, permission: "create\u00a0reviews" });
}

async function draw(c: Connection, list: Waiting[], lesson: boolean, deck?: string): Promise<StudyCard[]> {
  const cards: StudyCard[] = [];
  while (cards.length < 2 && list.length > cards.length) {
    const one = list[cards.length]!, subject = await subjectOf(c, one.subject, list.map((w) => w.subject));
    if (subject) cards.push(drawCard(one, subject, lesson, deck));
    else list.splice(cards.length, 1);
  }
  return cards;
}

async function turn(c: Connection, kind: Kind, list: Waiting[], counted: boolean): Promise<StudyTurn> {
  const lesson = kind === "lessons", cards = await draw(c, list, lesson);
  return { name: NAMES[kind], cards, due: { new: lesson ? list.length : 0, learning: 0, review: lesson ? 0 : list.length }, later: null, undo: false, counted, more: "ways" };
}

/** WaniKani counts the meaning and the reading by themselves, each until it is right. It has no place for how long that took. */
function answersFor(s: Subject, rating: number): number {
  const { incorrect_meaning_answers, incorrect_reading_answers } = mistakes(s, rating);
  return 1 + incorrect_meaning_answers + (isRead(s) ? 1 + incorrect_reading_answers : 0);
}

/** What was not known comes again after some others. All of it stays in here. */
async function sittingTurn(c: Connection, { way, waiting }: Sitting, answer: StudyStep["answer"]): Promise<StudyTurn> {
  const one = answer && waiting.find((w) => String(w.id) === answer.card), subject = one && (await subjectOf(c, one.subject));
  let counted = false;
  const looked = one && subject && waiting.includes(one);
  if (looked) {
    waiting.splice(waiting.indexOf(one), 1);
    counted = answer.rating >= ANSWERS[isRead(subject) ? "both" : "meaning"].length;
    if (!counted) waiting.splice(AGAIN_AFTER, 0, one);
  }
  const cards = await draw(c, waiting, false, WAYS[way]);
  return { name: WAYS[way], cards, due: { new: 0, learning: 0, review: waiting.length }, later: null, undo: false, counted, more: null, practice: true, ...(looked ? { given: { item: String(one.subject), answers: 0 } } : {}) };
}

const FILE = /^(picture|sound)-(\d+)$/;

export const wanikaniStudy: Study = {
  async decks(c) {
    const review = (await listOf(c, "reviews", "fresh")).length, lessons = (await listOf(c, "lessons", "fresh")).length;
    return { decks: [{ id: "reviews", name: NAMES.reviews, new: 0, learning: 0, review }, { id: "lessons", name: NAMES.lessons, new: lessons, learning: 0, review: 0 }], syncing: false };
  },

  async turn(c, { deck, answer }) {
    const open = sittings.get(c.id), sitting = open?.deck === deck && open.secret === c.secret ? open : await sit(c, deck);
    if (sitting) return sittingTurn(c, sitting, answer);
    const kind = kindOf(deck), list = await listOf(c, kind, "kept");
    const one = answer && list.find((w) => String(w.id) === answer.card && w.since === answer.stamp);
    const counted = answer ? await giveAnswer(c, kind, list, answer) : false;
    // A lesson takes time as well, and is no answer yet.
    const given = one && (kind === "lessons" ? { item: String(one.subject), answers: 0 } : counted ? { item: String(one.subject), answers: answersFor((await subjectOf(c, one.subject))!, answer.rating) } : undefined);
    // More can have become due since that list was made.
    return { ...(await turn(c, kind, list.length ? list : await listOf(c, kind, "fresh"), counted)), ...(given && { given }) };
  },

  async more(c) {
    const { learned, missed, burned } = await extrasOf(c);
    return offer([ofDays("lessons", (days) => learned.filter(within(days)).length, "none"), ofDays("mistakes", (days) => missed.filter(within(days)).length, "none"), ofCards("burned", burned, "none")]);
  },

  async begin(c, _deck, { way, amount }) {
    const deck = `${way}:${amount}`, sitting = await sit(c, deck);
    if (!sitting?.waiting.length) throw new StudyProblem("WaniKani has none of\u00a0those.");
    return deck;
  },

  async file(c, name, had) {
    const [, kind, id] = FILE.exec(name) ?? [];
    // What is under a name never changes.
    if (id && had) return "same";
    const subject = id && (await subjectOf(c, Number(id)));
    if (!subject) return null;
    const url = kind === "sound" ? subject.pronunciation_audios?.[speech(subject)]?.url : subject.character_images?.find((i) => i.content_type === "image/svg+xml")?.url;
    if (!url) return null;
    // Without the token, which these addresses do not need.
    const reply = await requestBytes(url, { allowPrivate: false, maxBytes: LARGEST_FILE });
    return reply.status === 200 ? { bytes: reply.bytes, version: `"${name}"` } : null;
  },
};
