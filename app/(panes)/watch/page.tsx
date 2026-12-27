import { cache } from "react";
import { redirect } from "next/navigation";
import { Episodes, LibraryWatch } from "@/components/pages/Library";
import { Playing } from "@/components/pages/Playing";
import { Playlist } from "@/components/pages/Playlist";
import { Unanswered } from "@/components/pages/Unanswered";
import { SongReader } from "@/components/pages/Song";
import { Watch, WatchHome, WatchList } from "@/components/pages/Watch";
import { Pane } from "@/components/Shell";
import { SaveTool } from "@/components/SaveTool";
import { OnStage } from "@/components/Stage";
import { Card, Empty, PageTitle } from "@/components/ui";
import { listBooks } from "@/lib/books";
import { one, query } from "@/lib/db";
import { episodes as episodesOf, listLibraries, viewing as viewingOf } from "@/lib/media";
import { explainError } from "@/lib/net";
import { openVideo } from "@/lib/player";
import { isPlaylist, keptPlaylist } from "@/lib/playlists";
import { isKept, keptAs, savedOf } from "@/lib/saved";
import { currentUser, requireUser } from "@/lib/session";
import { songById as songOf, songPlaying } from "@/lib/songs";
import { studyRefs } from "@/lib/study";
import type { User } from "@/lib/auth";
import { pageForLink, startSeconds } from "@/lib/youtubeIds";
import { youtubeBackground } from "@/lib/youtubeSound";
import { readParams } from "@/lib/params";

const KNOWN = ["v", "t", "url", "c", "id", "show", "q", "s", "now", "list"] as const;

async function listed(user: User) {
  const [recent, books, words, libraries, song, cards, saved] = await Promise.all([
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
    savedOf(user.id),
  ]);
  return { song, saved, recent, books, words: words?.n ?? 0, cards: cards.length > 0, libraries: libraries.length };
}

/**
 * Asked for once, though both the page and its title need them. Links to one of
 * these have `prefetch={false}`: a page loaded ahead asks YouTube or a media
 * server about every video in view, and YouTube takes a server that asks about
 * many at once for a bot.
 */
const episodes = cache(episodesOf), viewing = cache(viewingOf), songById = cache(songOf);
const playlist = cache(keptPlaylist), videoById = cache(openVideo);

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ searchParams }: Props) {
  const [user, { v, c, id, show, s, now, list }] = await Promise.all([currentUser(), readParams(searchParams)]);
  const named = async () => {
    if (!user) return null;
    if (c && show) return (await episodes(user.id, c, show))[0]?.series;
    if (c && id) return (await viewing(user, c, id)).item.title;
    // One that follows what plays goes on to other songs.
    if (s) return now === "1" ? "Lyrics" : (await songById(user.id, s))?.title;
    if (v) return (await videoById(user, v)).video?.title;
    return list && ((await playlist(user.id, list))?.title ?? "Playlist");
  };
  // What went wrong is said on the page.
  return { title: (await named().catch(() => null)) || "Library" };
}

export default async function Page({ searchParams }: Props) {
  const search = await readParams(searchParams);
  const { v: id, t, url, c, id: item, show, q, s, now } = search;
  const list = search.list && isPlaylist(search.list) ? search.list : null;
  const back = list ? `/watch?list=${list}` : "/watch";
  // For phone shortcuts and scripts, which have a link and not an id.
  const linked = typeof url === "string" ? pageForLink(url) : null;
  const user = await requireUser({ returnTo: linked ?? `/watch?${new URLSearchParams(KNOWN.flatMap((key) => (typeof search[key] === "string" ? [[key, search[key]]] : [])))}` });
  if (linked) redirect(linked);
  if (c && (item || show)) {
    try {
      if (show) return <Pane user={user}><Episodes connection={c} show={show} items={await episodes(user.id, c, show)} kept={await isKept(user.id, `show:${c}:${show}`)} /></Pane>;
      const opened = { connection: c, viewing: await viewing(user, c, item!), kept: await isKept(user.id, `media:${c}:${item}`) };
      return (
        <Pane user={user} beneath={<WatchList {...await listed(user)} search="" />}>
          {list
            ? <OnStage id={`list:${list}`}><Playing opened={{ item: `media:${c}:${item}`, ...opened }} list={list} startAt={startSeconds(t)} background={youtubeBackground()} /></OnStage>
            : <OnStage id={`${c}:${item}`}><LibraryWatch {...opened} startAt={startSeconds(t)} /></OnStage>}
        </Pane>
      );
    } catch (err) {
      const name = show ? `show:${c}:${show}` : `media:${c}:${item}`, kept = await keptAs(user.id, name);
      return (
        <Pane user={user}>
          <PageTitle back={back} aside={kept && <SaveTool item={name} {...kept} kept />}>Library</PageTitle>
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
  if (!id && list) return <Pane user={user}><Playlist key={list} id={list} kept={await playlist(user.id, list)} /></Pane>;
  if (!id) return <Pane user={user}><WatchHome {...await listed(user)} search={(q ?? "").slice(0, 100)} /></Pane>;
  const { video, refused } = await videoById(user, id);
  if (!video) {
    // One that is gone for good can still be taken off the Library page.
    const kept = await keptAs(user.id, `youtube:${id}`);
    return (
      <Pane user={user}>
        <PageTitle back={back} aside={kept && <SaveTool item={`youtube:${id}`} {...kept} kept />}>Library</PageTitle>
        <Card>{refused ? <Unanswered key={id} /> : <Empty>YouTube has no details for that video. It may be private or{"\u00a0"}removed.</Empty>}</Card>
      </Pane>
    );
  }
  return (
    <Pane user={user} beneath={<WatchList {...await listed(user)} search="" />}>
      {/* One stage for all of a playlist, so that going on with the next video keeps the player. */}
      {list
        ? <OnStage id={`list:${list}`}><Playing opened={{ item: `youtube:${id}`, video }} list={list} startAt={startSeconds(t)} background={youtubeBackground()} /></OnStage>
        : <OnStage id={video.id}><Watch video={video} startAt={startSeconds(t)} background={youtubeBackground()} /></OnStage>}
    </Pane>
  );
}
