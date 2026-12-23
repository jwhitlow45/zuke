/**
 * Runs as part of the page, because only the site's own player knows which
 * audio track is on. That matters: YouTube dubs videos by itself, and Netflix
 * offers one show in several languages.
 */
(() => {
  const youtube = () => {
    const player = document.querySelector("#movie_player");
    if (!player?.getVideoData) return null;
    // Nothing new: the video goes on after its advert, and is still the same one.
    if (player.classList.contains("ad-showing")) return undefined;
    const track = player.getAudioTrack?.();
    const about = track?.getLanguageInfo?.() ?? Object.values(track ?? {}).find((v) => v && typeof v === "object" && "isAutoDubbed" in v);
    const { video_id, title, author } = player.getVideoData();
    // "und" is a video with one track, where Zuke finds the language out by itself.
    const language = about && about.id !== "und" ? about.id.split(".")[0] : null;
    return { id: video_id, title, series: author, audio: language && { language, name: about.name }, subtitles: player.getOption?.("captions", "track")?.languageCode ?? "none" };
  };

  const netflix = () => {
    const app = window.netflix?.appContext?.state?.playerApp;
    const players = app?.getAPI?.()?.videoPlayer;
    const session = players?.getAllPlayerSessionIds?.().find((id) => id.startsWith("watch"));
    const player = session && players.getVideoPlayerBySessionId(session);
    if (!player) return null;
    const audio = player.getAudioTrack?.();
    const text = player.getTimedTextTrack?.();
    const video = app.getState?.()?.videoPlayer?.videoMetadata?.[player.getMovieId?.()]?._metadata?.video;
    const season = video?.seasons?.find((s) => s.episodes?.some((e) => e.id === video.currentEpisode));
    const episode = season?.episodes.find((e) => e.id === video.currentEpisode);
    return {
      title: episode ? `S${season.seq}E${episode.seq} ${episode.title}` : video?.title, series: episode ? video.title : null,
      audio: audio?.bcp47 && { language: audio.bcp47, name: null }, subtitles: !text || text.isNoneTrack ? "none" : text.bcp47,
    };
  };

  const read = location.hostname.endsWith("netflix.com") ? netflix : youtube;
  setInterval(() => {
    let playing = null;
    // Players change without notice. Counting goes on without these details.
    try { playing = read(); } catch {}
    if (playing === undefined) return;
    document.dispatchEvent(new CustomEvent("zuke-playing", { detail: JSON.stringify(playing) }));
  }, 1000);
})();
