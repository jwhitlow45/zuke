import { escapeHtml } from "../cards";
import { request, requestBytes } from "../net";
import { StudyProblem, type Connection, type Study, type StudyCard, type StudyStep, type StudyTurn } from "./types";
import { get, headersFor, nextPage, WANIKANI, type Pages } from "./wanikaniApi";

/**
 * Reviews of WaniKani, through its official API. It takes one answer per
 * request, and at most 60 requests a minute. Everything else is therefore asked
 * for in one go and kept: what is due for some minutes, and what is on the
 * cards for as long as Zuke runs, as WaniKani asks its apps to do.
 *
 * Its lessons are left to WaniKani, since they teach rather than ask.
 */

type Assignment = { subject_id: number; subject_type: string; available_at: string | null; hidden: boolean };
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

const DECK = "reviews", NAME = "Reviews";
/** For how long the list stays as it is: when somebody looks at what is due, and in the middle of answering. */
const LIST_LASTS = { fresh: 5 * 60_000, kept: 60 * 60_000 };
const SUBJECTS_AT_ONCE = 100;
/** A page can be 500 long. Somebody with more than this to do has enough until the next look. */
const LONGEST_LIST = 1000;
const MOST_SUBJECTS = 5000;
const LARGEST_FILE = 10 * 1024 * 1024;
const ALL_LEVELS = 60;

const lists = new Map<string, { at: number; secret: string; waiting: Waiting[] }>();
const subjects = new Map<number, Subject>();

/** Without a subscription only the first levels are open, and answers for others are refused. */
async function levels(c: Connection): Promise<string> {
  const { data } = await get<{ data: { subscription?: { max_level_granted?: number } } }>(c, `${WANIKANI}/user`);
  const most = data.subscription?.max_level_granted ?? ALL_LEVELS;
  return most >= ALL_LEVELS ? "" : `&levels=${Array.from({ length: most }, (_, i) => i + 1).join(",")}`;
}

function shuffled<T>(items: T[]): T[] {
  const all = [...items];
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [all[i], all[j]] = [all[j]!, all[i]!];
  }
  return all;
}

async function listOf(c: Connection, how: keyof typeof LIST_LASTS): Promise<Waiting[]> {
  const kept = lists.get(c.id);
  // Another token can be another account.
  if (kept?.secret === c.secret && Date.now() - kept.at < LIST_LASTS[how]) return kept.waiting;
  const waiting: Waiting[] = [];
  let url: string | null = `${WANIKANI}/assignments?srs_stages=1,2,3,4,5,6,7,8&hidden=false&available_before=${encodeURIComponent(new Date().toISOString())}${await levels(c)}`;
  while (url && waiting.length < LONGEST_LIST) {
    const page: Pages<Assignment> = await get(c, url);
    for (const { id, data } of page.data) if (data.available_at && Date.parse(data.available_at) <= Date.now()) waiting.push({ id, subject: data.subject_id, type: data.subject_type, since: data.available_at });
    url = nextPage(page);
  }
  const list = { at: Date.now(), secret: c.secret, waiting: shuffled(waiting) };
  lists.set(c.id, list);
  return list.waiting;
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

function drawCard(w: Waiting, s: Subject): StudyCard {
  const picture = s.character_images?.some((i) => i.content_type === "image/svg+xml") ? `<img src="picture-${w.subject}" alt="">` : "";
  const text = s.characters ? escapeHtml(s.characters) : picture;
  const front = `<div class="kind">${KINDS[w.type] ?? ""}</div><div class="subject${(s.characters?.length ?? 0) > 5 ? " long" : ""}" lang="ja">${text}</div>`;
  const [first, ...rest] = byImportance(s.meanings).map((m) => escapeHtml(m.meaning));
  const readings = byImportance(s.readings ?? []);
  const kind = readings[0]?.type ? READINGS[readings[0].type] : undefined;
  const asksReading = isRead(s);
  return {
    id: String(w.id), stamp: w.since, kind: "review", deck: NAME, css: CSS, number: 1, autoplay: true, replays: false, front,
    back: [
      front,
      `<div class="meaning">${first ?? ""}</div>`,
      rest.length ? `<div class="also">${rest.join(", ")}</div>` : "",
      readings.length ? `<div class="reading" lang="ja">${readings.map((r) => escapeHtml(r.reading)).join("\u3001")}</div>` : "",
      kind ? `<div class="how">${kind}</div>` : "",
      speech(s) >= 0 ? `<div><zuke-sound name="sound-${w.subject}"></zuke-sound></div>` : "",
      `<details><summary>Mnemonic</summary><p>${hint(s.meaning_mnemonic)}</p>${s.reading_mnemonic ? `<p>${hint(s.reading_mnemonic)}</p>` : ""}</details>`,
    ].join(""),
    ...(asksReading ? { asks: "Which were right?" } : {}),
    answers: (asksReading ? ["Neither", "Meaning", "Reading", "Both"] : ["Wrong", "Right"]).map((label) => ({ label })),
  };
}

/** How many of each were wrong, by the answers of `drawCard`. */
function mistakes(s: Subject, rating: number): { incorrect_meaning_answers: number; incorrect_reading_answers: number } {
  if (!isRead(s)) return { incorrect_meaning_answers: rating === 1 ? 1 : 0, incorrect_reading_answers: 0 };
  return { incorrect_meaning_answers: rating === 1 || rating === 3 ? 1 : 0, incorrect_reading_answers: rating === 1 || rating === 2 ? 1 : 0 };
}

async function giveAnswer(c: Connection, list: Waiting[], { card, stamp, rating }: NonNullable<StudyStep["answer"]>): Promise<boolean> {
  const at = list.findIndex((w) => String(w.id) === card && w.since === stamp), one = list[at];
  if (!one) return false;
  const subject = await subjectOf(c, one.subject);
  // Off the list first, so the same answer arriving again meanwhile finds nothing.
  if (!subject || list[at] !== one) return false;
  list.splice(at, 1);
  const refused = (problem: Error) => { list.unshift(one); return problem; };
  const reply = await request(`${WANIKANI}/reviews`, {
    allowPrivate: false, method: "POST", headers: { ...headersFor(c), "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ review: { assignment_id: one.id, ...mistakes(subject, rating) } }),
  }).catch((err: Error) => { throw refused(err); });
  if (reply.status === 401 || reply.status === 403) throw refused(new StudyProblem("This WaniKani token may only read. Answering takes one that may create\u00a0reviews."));
  if (reply.status === 429) throw refused(new StudyProblem("WaniKani takes 60 requests a minute, and that is used up. Try again in a\u00a0minute."));
  // Answered already, on WaniKani itself or in another app.
  if (reply.status === 422 || reply.status === 404 || reply.status === 409) return false;
  if (reply.status < 200 || reply.status >= 300) throw refused(new StudyProblem(`WaniKani did not take the answer. It said ${reply.status}.`));
  return true;
}

async function turn(c: Connection, list: Waiting[], counted: boolean): Promise<StudyTurn> {
  const cards: StudyCard[] = [];
  while (cards.length < 2 && list.length > cards.length) {
    const one = list[cards.length]!, subject = await subjectOf(c, one.subject, list.map((w) => w.subject));
    if (subject) cards.push(drawCard(one, subject));
    else list.splice(cards.length, 1);
  }
  return { name: NAME, cards, due: { new: 0, learning: 0, review: list.length }, later: null, undo: false, counted };
}

const FILE = /^(picture|sound)-(\d+)$/;

export const wanikaniStudy: Study = {
  async decks(c) {
    return { decks: [{ id: DECK, name: NAME, new: 0, learning: 0, review: (await listOf(c, "fresh")).length }], syncing: false };
  },

  async turn(c, { answer }) {
    const list = await listOf(c, "kept");
    const counted = answer ? await giveAnswer(c, list, answer) : false;
    // More can have become due since that list was made.
    return turn(c, list.length ? list : await listOf(c, "fresh"), counted);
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
