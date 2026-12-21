import { redirect } from "next/navigation";
import { Episodes, LibraryWatch } from "@/components/pages/Library";
import { Watch, WatchHome } from "@/components/pages/Watch";
import { Shell } from "@/components/Shell";
import { OnStage } from "@/components/Stage";
import { Card, Empty, PageTitle } from "@/components/ui";
import { one, query } from "@/lib/db";
import { episodes, listLibraries, viewing } from "@/lib/media";
import { explainError } from "@/lib/net";
import { requireUser } from "@/lib/session";
import { lookupVideo } from "@/lib/youtube";
import { pageForLink, startSeconds } from "@/lib/youtubeIds";
import { readParams } from "@/lib/params";

const KNOWN = ["v", "t", "url", "c", "id", "show", "q"] as const;

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const search = await readParams(searchParams);
  const { v: id, t, url, c, id: item, show, q } = search;
  // For phone shortcuts and scripts, which have a link and not an id.
  const linked = typeof url === "string" ? pageForLink(url) : null;
  const user = await requireUser({ returnTo: linked ?? `/watch?${new URLSearchParams(KNOWN.flatMap((key) => (typeof search[key] === "string" ? [[key, search[key]]] : [])))}` });
  if (linked) redirect(linked);
  if (c && (item || show)) {
    try {
      if (show) return <Shell user={user}><Episodes connection={c} items={await episodes(user.id, c, show)} /></Shell>;
      return (
        <Shell user={user} stage>
          <OnStage id={`${c}:${item}`}><LibraryWatch connection={c} viewing={await viewing(user, c, item!)} startAt={startSeconds(t)} /></OnStage>
        </Shell>
      );
    } catch (err) {
      return (
        <Shell user={user}>
          <PageTitle back="/watch">Watch</PageTitle>
          <Card><Empty>This could not be opened. {explainError(err)}</Empty></Card>
        </Shell>
      );
    }
  }
  if (!id) {
    const recent = await query<{ video: string; title: string; series: string | null }>(
      `SELECT video, title, series FROM (
         SELECT DISTINCT ON (media_ref->>'youtube') media_ref->>'youtube' AS video, title, series, occurred_at FROM entries
         WHERE user_id = $1 AND status = 'logged' AND media_ref ? 'youtube' ORDER BY media_ref->>'youtube', occurred_at DESC
       ) v ORDER BY occurred_at DESC LIMIT 12`,
      [user.id],
    );
    const words = await one<{ n: number }>("SELECT count(*)::int AS n FROM saved_words WHERE user_id = $1", [user.id]);
    const libraries = await listLibraries(user.id);
    return <Shell user={user}><WatchHome recent={recent} words={words?.n ?? 0} libraries={libraries.length} search={(q ?? "").slice(0, 100)} /></Shell>;
  }
  const video = await lookupVideo(id).catch(() => null);
  const languages = user.languages.map((l) => l.language);
  const language = video?.language ?? video?.likelyLanguage ?? languages[0]!;
  if (!video) return <Shell user={user}><PageTitle back="/watch">Watch</PageTitle><Card><Empty>YouTube has no details for that video. It may be private or{"\u00a0"}removed.</Empty></Card></Shell>;
  return (
    <Shell user={user} stage>
      <OnStage id={video.id}>
        <Watch videoId={video.id} title={video.title} channel={video.channel} language={language} tracked={languages.includes(language)} startAt={startSeconds(t)} />
      </OnStage>
    </Shell>
  );
}
