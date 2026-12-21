import { createAccount, createInvite } from "../lib/auth";
import type { Category } from "../lib/categories";
import { one, pool, query, transaction } from "../lib/db";
import { insertEntry, type NewEntry } from "../lib/entries";

/**
 * Fills an account named "demo" with half a year of made-up immersion, for
 * working on the interface. Running it again replaces that account and touches
 * no other. Refuses to run in production, because the password is public.
 */
const USERNAME = "demo";
const PASSWORD = "pickled plums";

type Show = { series: string; title: (n: number) => string; category: Category; source: string; library?: string; played?: string; minutes: number; subtitles?: string | null; weight: number; estimated?: boolean };

const SHOWS: Show[] = [
  { series: "Shirokuma Cafe", title: (n) => `S01E${String((n % 50) + 1).padStart(2, "0")}`, category: "watching", source: "plex", minutes: 24, subtitles: "ja", weight: 9 },
  { series: "Midnight Diner", title: (n) => `S01E${String((n % 10) + 1).padStart(2, "0")}`, category: "watching", source: "browser", library: "Netflix", minutes: 23, subtitles: "en", weight: 5 },
  { series: "Kitchen Diaries", title: (n) => `Episode ${n + 1}`, category: "watching", source: "youtube-tv", minutes: 19, subtitles: "none", weight: 6 },
  { series: "Shirokuma Cafe", title: (n) => `S02E${String((n % 20) + 1).padStart(2, "0")}`, category: "watching", source: "player", played: "plex", minutes: 24, subtitles: "ja", weight: 2 },
  { series: "Comprehensible Japanese", title: (n) => `Story ${n + 1}`, category: "watching", source: "browser", library: "YouTube", minutes: 11, subtitles: "ja", weight: 4 },
  { series: "Terrace House", title: (n) => `Week ${(n % 46) + 1}`, category: "watching", source: "jellyfin", minutes: 38, subtitles: "none", weight: 3 },
  { series: "Slow Japanese Walks", title: (n) => `朝の散歩 #${n + 1}`, category: "watching", source: "youtube", minutes: 17, subtitles: "none", weight: 7 },
  { series: "Nihongo con Teppei", title: (n) => `第${n + 1}回`, category: "listening", source: "spotify", library: "Spotify (Podcasts)", minutes: 15, weight: 8 },
  { series: "Songs on Spotify", title: () => "Songs", category: "listening", source: "spotify", library: "Spotify (Music)", minutes: 34, weight: 4 },
  { series: "コンビニ人間", title: () => "Audiobook", category: "listening", source: "audiobookshelf", minutes: 31, weight: 4 },
  { series: "よつばと！", title: (n) => `Volume ${(n % 15) + 1}`, category: "reading", source: "manual", minutes: 26, weight: 3 },
  { series: "Tutor", title: () => "Conversation lesson", category: "speaking", source: "manual", minutes: 45, weight: 1 },
];

/** A fixed sequence, so two runs draw the same charts and screenshots can be compared. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("This is for development only.");
  await query("DELETE FROM users WHERE username = $1", [USERNAME]);
  const admin = await one<{ id: string }>("SELECT id FROM users WHERE is_admin LIMIT 1", []);
  const userId = await createAccount({
    username: USERNAME,
    password: PASSWORD,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    languages: [{ language: "ja", goal_minutes: 90 }],
    invite: admin ? await createInvite(admin.id, null) : undefined,
  });

  await query("UPDATE users SET onboarded_at = now(), vessel = 'onigiri' WHERE id = $1", [userId]);

  const next = random(7);
  const weighted = SHOWS.flatMap((s) => Array<Show>(s.weight).fill(s));
  const entries: NewEntry[] = [];
  for (let daysAgo = 180; daysAgo >= 0; daysAgo--) {
    const day = new Date();
    day.setDate(day.getDate() - daysAgo);
    if (next() < 0.12 && daysAgo > 12) continue;
    // Habits grow, so later days hold more than early ones.
    const sessions = 1 + Math.floor(next() * (2 + (180 - daysAgo) / 45));
    for (let i = 0; i < sessions; i++) {
      const show = weighted[Math.floor(next() * weighted.length)]!;
      const at = new Date(day);
      at.setHours(daysAgo === 0 ? 0 : 8 + Math.floor(next() * 14), Math.floor(next() * 60), 0, 0);
      entries.push({
        category: show.category, title: show.title(daysAgo + i), series: show.series, source: show.source, library: show.library ?? null, media_ref: show.played ? { [show.played]: "demo" } : {}, language: "ja", occurred_at: at,
        seconds: show.minutes * 60 * (0.6 + next() * 0.5), subtitle_language: show.subtitles ?? null, language_reason: show.source === "manual" ? null : "The audio track is Japanese.",
      });
    }
    const anki = new Date(day);
    anki.setHours(daysAgo === 0 ? 0 : 7, 30, 0, 0);
    entries.push({ category: "study", title: "Core 2k", series: "Core 2k", source: "anki", language: "ja", occurred_at: anki, seconds: 500 + next() * 900, units: 80 + Math.floor(next() * 90), unit_name: "reviews" });
  }
  for (let i = 0; i < 3; i++) {
    entries.push({
      status: "review", category: "watching", title: `S01E0${i + 1}`, series: "Mushi-Shi", source: "plex", library: "Anime", language: "ja", tagged_language: "en", subtitle_language: "en",
      occurred_at: new Date(Date.now() - (i + 1) * 86_400_000), seconds: 1420, language_reason: "The only audio track is tagged English, but the show is originally Japanese.",
    });
  }
  entries.push({ status: "skipped", category: "watching", title: "S02E05", series: "The Office", source: "plex", library: "TV", language: "en", occurred_at: new Date(Date.now() - 90_000_000), seconds: 1300, language_reason: "The audio track is English." });

  await transaction(async (db) => {
    for (const entry of entries) await insertEntry(db, userId, entry);
  });
  console.log(`${entries.length} entries. Sign in as "${USERNAME}" with the password "${PASSWORD}".`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
