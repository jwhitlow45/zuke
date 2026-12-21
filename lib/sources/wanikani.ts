import { requestJson } from "../net";
import { localDay } from "../time";
import type { Connection, PollResult, Source } from "./types";

/**
 * WaniKani reports how many answers were given, but never how long they took.
 * It also stopped keeping individual reviews. So answers are counted from the
 * change in each subject's running totals, and the time is an estimate.
 */

type Stats = {
  pages: { next_url: string | null };
  data: { data: { subject_id: number; meaning_correct: number; meaning_incorrect: number; reading_correct: number; reading_incorrect: number } }[];
};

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
    let answers = 0;
    let url: string | null = `${BASE}/review_statistics${since ? `?updated_after=${encodeURIComponent(since)}` : ""}`;
    while (url) {
      const page: Stats = await get<Stats>(c, url);
      for (const { data: s } of page.data) {
        const total = s.meaning_correct + s.meaning_incorrect + s.reading_correct + s.reading_incorrect;
        // The first pass only records where things stand. Counting it would log
        // years of reviews as if they happened today.
        if (since) answers += Math.max(0, total - (totals[s.subject_id] ?? 0));
        totals[s.subject_id] = total;
      }
      // Followed only within WaniKani, since the token goes along with it.
      url = page.pages.next_url?.startsWith(`${BASE}/`) ? page.pages.next_url : null;
    }
    const state = { totals, since: startedAt.toISOString() };
    if (answers === 0) return { state };
    const perAnswer = Number(c.config.secondsPerAnswer) || DEFAULT_SECONDS_PER_ANSWER;
    const entries: PollResult["entries"] = [
      {
        onDuplicate: "add",
        entry: {
          status: "logged",
          language: "ja",
          language_reason: "WaniKani teaches Japanese.",
          category: "study",
          title: "WaniKani reviews",
          series: "WaniKani",
          source: "wanikani",
          occurred_at: startedAt,
          seconds: answers * perAnswer,
          estimated: true,
          units: answers,
          unit_name: "answers",
          connection_id: c.id,
          external_id: `wanikani:${c.id}:${localDay(startedAt, timezone, dayStartHour)}`,
        },
      },
    ];
    return { entries, state };
  },
};
