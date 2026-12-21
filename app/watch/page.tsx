import { redirect } from "next/navigation";
import { Watch, WatchHome } from "@/components/pages/Watch";
import { Shell } from "@/components/Shell";
import { OnStage } from "@/components/Stage";
import { Card, Empty } from "@/components/ui";
import { one, query } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { lookupVideo } from "@/lib/youtube";
import { pageForLink, startSeconds } from "@/lib/youtubeIds";

export default async function Page({ searchParams }: { searchParams: Promise<{ v?: string; t?: string; url?: string }> }) {
  const { v: id, t, url } = await searchParams;
  // For phone shortcuts and scripts, which have a link and not an id.
  const linked = typeof url === "string" ? pageForLink(url) : null;
  const user = await requireUser({ returnTo: linked ?? (id ? `/watch?${new URLSearchParams({ v: id, ...(t ? { t } : {}) })}` : undefined) });
  if (linked) redirect(linked);
  if (!id) {
    const recent = await query<{ video: string; title: string; series: string | null }>(
      `SELECT video, title, series FROM (
         SELECT DISTINCT ON (media_ref->>'youtube') media_ref->>'youtube' AS video, title, series, occurred_at FROM entries
         WHERE user_id = $1 AND status = 'logged' AND media_ref ? 'youtube' ORDER BY media_ref->>'youtube', occurred_at DESC
       ) v ORDER BY occurred_at DESC LIMIT 12`,
      [user.id],
    );
    const words = await one<{ n: number }>("SELECT count(*)::int AS n FROM saved_words WHERE user_id = $1", [user.id]);
    return <Shell user={user}><WatchHome recent={recent} words={words?.n ?? 0} /></Shell>;
  }
  const video = await lookupVideo(id).catch(() => null);
  const languages = user.languages.map((l) => l.language);
  const language = video?.language ?? video?.likelyLanguage ?? languages[0]!;
  if (!video) return <Shell user={user}><Card><Empty>YouTube has no details for that video. It may be private or removed.</Empty></Card></Shell>;
  return (
    <Shell user={user} stage>
      <OnStage id={video.id}>
        <Watch videoId={video.id} title={video.title} channel={video.channel} language={language} tracked={languages.includes(language)} startAt={startSeconds(t)} />
      </OnStage>
    </Shell>
  );
}
