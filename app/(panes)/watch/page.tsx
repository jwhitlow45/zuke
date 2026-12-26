import { redirect } from "next/navigation";
import { Episodes, LibraryWatch } from "@/components/pages/Library";
import { Unanswered } from "@/components/pages/Unanswered";
import { SongReader } from "@/components/pages/Song";
import { Watch, WatchHome, WatchList } from "@/components/pages/Watch";
import { Pane } from "@/components/Shell";
import { OnStage } from "@/components/Stage";
import { Card, Empty, PageTitle } from "@/components/ui";
import { listBooks } from "@/lib/books";
import { one, query } from "@/lib/db";
import { episodes, listLibraries, viewing } from "@/lib/media";
import { explainError } from "@/lib/net";
import { requireUser } from "@/lib/session";
import { songById, songPlaying } from "@/lib/songs";
import { studyRefs } from "@/lib/study";
import type { User } from "@/lib/auth";
import { lookupVideo, namedVideo } from "@/lib/youtube";
import { pageForLink, startSeconds } from "@/lib/youtubeIds";
import { youtubeBackground } from "@/lib/youtubeSound";
import { readParams } from "@/lib/params";

const KNOWN = ["v", "t", "url", "c", "id", "show", "q", "s", "now"] as const;

async function listed(user: User) {
  const [recent, books, words, libraries, song, cards] = await Promise.all([
    query<{ video: string; title: string; series: string | null }>(
      `SELECT video, title, series FROM (
         SELECT DISTINCT ON (media_ref->>'youtube') media_ref->>'youtube' AS video, title, series, occurred_at FROM entries
         WHERE user_id = $1 AND status = 'logged' AND media_ref ? 'youtube' ORDER BY media_ref->>'youtube', occurred_at DESC
       ) v ORDER BY occurred_at DESC LIMIT 12`,
      [user.id],
    ),
    listBooks(user.id),
    one<{ n: number }>("SELECT count(*)::int AS n FROM saved_words WHERE user_id = $1", [user.id]),
    listLibraries(user.id),
    songPlaying(user.id),
    studyRefs(user.id),
  ]);
  return { song, recent, books, words: words?.n ?? 0, cards: cards.length > 0, libraries: libraries.length };
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const search = await readParams(searchParams);
  const { v: id, t, url, c, id: item, show, q, s, now } = search;
  // For phone shortcuts and scripts, which have a link and not an id.
  const linked = typeof url === "string" ? pageForLink(url) : null;
  const user = await requireUser({ returnTo: linked ?? `/watch?${new URLSearchParams(KNOWN.flatMap((key) => (typeof search[key] === "string" ? [[key, search[key]]] : [])))}` });
  if (linked) redirect(linked);
  if (c && (item || show)) {
    try {
      if (show) return <Pane user={user}><Episodes connection={c} items={await episodes(user.id, c, show)} /></Pane>;
      return (
        <Pane user={user} beneath={<WatchList {...await listed(user)} search="" />}>
          <OnStage id={`${c}:${item}`}><LibraryWatch connection={c} viewing={await viewing(user, c, item!)} startAt={startSeconds(t)} /></OnStage>
        </Pane>
      );
    } catch (err) {
      return (
        <Pane user={user}>
          <PageTitle back="/watch">Library</PageTitle>
          <Card><Empty>This could not be opened. {explainError(err)}</Empty></Card>
        </Pane>
      );
    }
  }
  if (s) {
    let problem: string | null = null;
    const song = await songById(user.id, s).catch((err: unknown) => { problem = explainError(err); return null; });
    if (!song) return <Pane user={user}><PageTitle back="/watch">Library</PageTitle><Card><Empty>{problem ? `This could not be opened. ${problem}` : `Spotify has no details for that\u00a0song.`}</Empty></Card></Pane>;
    return (
      <Pane user={user} beneath={<WatchList {...await listed(user)} search="" />}>
        {/* One stage for all songs, so that going on with the next one builds nothing anew. */}
        <OnStage id="song"><SongReader song={song} follows={now === "1"} language={user.languages[0]!.language} startAt={startSeconds(t)} /></OnStage>
      </Pane>
    );
  }
  if (!id) return <Pane user={user}><WatchHome {...await listed(user)} search={(q ?? "").slice(0, 100)} /></Pane>;
  let refused = false;
  const video = await lookupVideo(id).catch((err: unknown) => {
    refused = true;
    console.warn(`YouTube video ${id}: ${explainError(err)}`);
    return namedVideo(id).catch(() => null);
  });
  const languages = user.languages.map((l) => l.language);
  const language = video?.language ?? video?.likelyLanguage ?? languages[0]!;
  if (!video) return <Pane user={user}><PageTitle back="/watch">Library</PageTitle><Card>{refused ? <Unanswered key={id} /> : <Empty>YouTube has no details for that video. It may be private or{"\u00a0"}removed.</Empty>}</Card></Pane>;
  return (
    <Pane user={user} beneath={<WatchList {...await listed(user)} search="" />}>
      <OnStage id={video.id}>
        <Watch videoId={video.id} title={video.title} channel={video.channel} language={language} music={video.music === true} tracked={languages.includes(language)} startAt={startSeconds(t)} background={youtubeBackground()} />
      </OnStage>
    </Pane>
  );
}
