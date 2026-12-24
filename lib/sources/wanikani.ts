import { requestJson } from "../net";
import { localDay } from "../time";
import type { Connection, LearnedCard, PollResult, Source } from "./types";

/**
 * WaniKani reports how many answers were given, but never how long they took.
 * It also stopped keeping individual reviews. So answers are counted from the
 * change in each subject's running totals, and the time is an estimate.
 */

type Stats = {
  pages: { next_url: string | null };
  data: { data_updated_at?: string; data: { subject_id: number; meaning_correct: number; meaning_incorrect: number; reading_correct: number; reading_incorrect: number } }[];
};

type Pages<T> = { pages: { next_url: string | null }; data: { id: number; data: T }[] };
/** Followed only within WaniKani, since the token goes along with it. */
const nextPage = (page: { pages: { next_url: string | null } }) => (page.pages.next_url?.startsWith(`${BASE}/`) ? page.pages.next_url : null);
const SUBJECTS_AT_ONCE = 500;

const BASE = "https://api.wanikani.com/v2";
const DEFAULT_SECONDS_PER_ANSWER = 5;

const get = <T>(c: Connection, url: string) =>
  requestJson<T>(url, { allowPrivate: false, headers: { Authorization: `Bearer ${c.secret}`, "Wanikani-Revision": "20170710" } });

export const wanikani: Source = {
  intervalSeconds: 900,

  async test(c) {
    const user = await get<{ data: { username: string; level: number } }>(c, `${BASE}/user`);
    return { message: `Connected as ${user.data.username}, level ${user.data.level}. Reviews are counted from now on.` };
  },

  async poll(c, { timezone, dayStartHour }) {
    const totals = { ...(c.state.totals as Record<string, number> | undefined) };
    const since = typeof c.state.since === "string" ? c.state.since : null;
    const startedAt = new Date();
    /** Answers of each day. WaniKani says when a subject was last answered, which can be before midnight, or days ago when Zuke was off. */
    const days = new Map<string, { answers: number; first: Date }>();
    let url: string | null = `${BASE}/review_statistics${since ? `?updated_after=${encodeURIComponent(since)}` : ""}`;
    while (url) {
      const page: Stats = await get<Stats>(c, url);
      for (const { data_updated_at, data: s } of page.data) {
        const total = s.meaning_correct + s.meaning_incorrect + s.reading_correct + s.reading_incorrect;
        const answers = total - (totals[s.subject_id] ?? 0);
        totals[s.subject_id] = total;
        // The first pass only records where things stand. Counting it would log
        // years of reviews as if they happened today.
        if (!since || answers <= 0) continue;
        const at = new Date(Math.min(Date.parse(data_updated_at ?? "") || Infinity, startedAt.getTime()));
        const day = localDay(at, timezone, dayStartHour);
        const known = days.get(day);
        days.set(day, { answers: (known?.answers ?? 0) + answers, first: known && known.first < at ? known.first : at });
      }
      url = nextPage(page);
    }
    const state = { totals, since: startedAt.toISOString() };
    if (days.size === 0) return { state };
    const perAnswer = Number(c.config.secondsPerAnswer) || DEFAULT_SECONDS_PER_ANSWER;
    const entries: PollResult["entries"] = [...days].map(([day, { answers, first }]) => ({
      onDuplicate: "add",
      entry: {
        status: "logged",
        language: "ja",
        language_reason: "WaniKani teaches Japanese.",
        category: "study",
        title: "WaniKani reviews",
        series: "WaniKani",
        source: "wanikani",
        occurred_at: first,
        seconds: answers * perAnswer,
        estimated: true,
        units: answers,
        unit_name: "answers",
        connection_id: c.id,
        external_id: `wanikani:${c.id}:${day}`,
      },
    }));
    return { entries, state };
  },

  /** Guru and above, which is also when WaniKani moves on to the next words. */
  async learned(c, languages, had) {
    if (!languages.includes("ja")) return { cards: [], added: [] };
    const cards: string[] = [], added: LearnedCard[] = [];
    let url: string | null = `${BASE}/assignments?subject_types=vocabulary,kana_vocabulary&srs_stages=5,6,7,8,9`;
    while (url) {
      const page: Pages<{ subject_id: number }> = await get(c, url);
      cards.push(...page.data.map((a) => String(a.data.subject_id)));
      url = nextPage(page);
    }
    const missing = cards.filter((id) => !had.has(id));
    for (let i = 0; i < missing.length; i += SUBJECTS_AT_ONCE) {
      url = `${BASE}/subjects?ids=${missing.slice(i, i + SUBJECTS_AT_ONCE).join(",")}`;
      while (url) {
        const page: Pages<{ characters: string; readings?: { reading: string }[] }> = await get(c, url);
        added.push(...page.data.map((s) => ({ card: String(s.id), kind: "vocabulary", fields: [s.data.characters, ...(s.data.readings ?? []).map((r) => r.reading)] })));
        url = nextPage(page);
      }
    }
    return { cards, added };
  },
};
