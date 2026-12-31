import { cache } from "react";
import { redirect } from "next/navigation";
import { Episodes } from "@/components/pages/Library";
import { LibraryWatch } from "@/components/pages/LibraryWatch";
import { WatchHome, WatchList } from "@/components/pages/LibraryHome";
import { Playing } from "@/components/pages/Playing";
import { Playlist } from "@/components/pages/Playlist";
import { Unanswered } from "@/components/pages/Unanswered";
import { SongReader } from "@/components/pages/Song";
import { Watch } from "@/components/pages/Watch";
import { Pane } from "@/components/Shell";
import { SaveTool } from "@/components/SaveTool";
import { OnStage } from "@/components/Stage";
import { Card, Empty, PageTitle } from "@/components/ui";
import { mediaItem, showItem, youtubeItem } from "@/lib/items";
import { libraryPage } from "@/lib/libraryPage";
import { episodes as episodesOf, viewing as viewingOf } from "@/lib/media";
import { explainError } from "@/lib/net";
import { openVideo } from "@/lib/player";
import { isPlaylist, keptPlaylist } from "@/lib/playlists";
import { isKept, keptAs } from "@/lib/saved";
import { currentUser, requireUser } from "@/lib/session";
import { songById as songOf } from "@/lib/songs";
import { pageForLink, startSeconds } from "@/lib/youtubeIds";
import { youtubeBackground } from "@/lib/youtubeSound";
import { readParams } from "@/lib/params";

const KNOWN = ["v", "t", "url", "c", "id", "show", "q", "s", "now", "list"] as const;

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
      if (show) return <Pane user={user}><Episodes connection={c} show={show} items={await episodes(user.id, c, show)} kept={await isKept(user.id, showItem(c, show))} /></Pane>;
      const opened = { connection: c, viewing: await viewing(user, c, item!), kept: await isKept(user.id, mediaItem(c, item!)) };
      return (
        <Pane user={user} beneath={<WatchList {...await libraryPage(user)} search="" />}>
          {list
            ? <OnStage id={`list:${list}`}><Playing opened={{ item: mediaItem(c, item!), ...opened }} list={list} startAt={startSeconds(t)} background={youtubeBackground()} /></OnStage>
            : <OnStage id={`${c}:${item}`}><LibraryWatch {...opened} startAt={startSeconds(t)} /></OnStage>}
        </Pane>
      );
    } catch (err) {
      const name = show ? showItem(c, show) : mediaItem(c, item!), kept = await keptAs(user.id, name);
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
      <Pane user={user} beneath={<WatchList {...await libraryPage(user)} search="" />}>
        {/* One stage for all songs, so that going on with the next one builds nothing anew. */}
        <OnStage id="song"><SongReader song={song} follows={now === "1"} language={user.languages[0]!.language} startAt={startSeconds(t)} /></OnStage>
      </Pane>
    );
  }
  if (!id && list) return <Pane user={user}><Playlist key={list} id={list} kept={await playlist(user.id, list)} /></Pane>;
  if (!id) return <Pane user={user}><WatchHome {...await libraryPage(user)} search={(q ?? "").slice(0, 100)} /></Pane>;
  const { video, refused } = await videoById(user, id);
  if (!video) {
    // One that is gone for good can still be taken off the Library page.
    const kept = await keptAs(user.id, youtubeItem(id));
    return (
      <Pane user={user}>
        <PageTitle back={back} aside={kept && <SaveTool item={youtubeItem(id)} {...kept} kept />}>Library</PageTitle>
        <Card>{refused ? <Unanswered key={id} /> : <Empty>YouTube has no details for that video. It may be private or{"\u00a0"}removed.</Empty>}</Card>
      </Pane>
    );
  }
  return (
    <Pane user={user} beneath={<WatchList {...await libraryPage(user)} search="" />}>
      {/* One stage for all of a playlist, so that going on with the next video keeps the player. */}
      {list
        ? <OnStage id={`list:${list}`}><Playing opened={{ item: youtubeItem(id), video }} list={list} startAt={startSeconds(t)} background={youtubeBackground()} /></OnStage>
        : <OnStage id={video.id}><Watch video={video} startAt={startSeconds(t)} background={youtubeBackground()} /></OnStage>}
    </Pane>
  );
}
