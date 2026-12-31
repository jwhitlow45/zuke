# Sources

Everything Zuke can track. You connect services in Settings, under Sources, and log the rest on the Log page.

| How | Sources |
| --- | --- |
| On its own | Plex, Jellyfin, Emby, Spotify, YouTube on a TV or console, a YouTube playlist, Audiobookshelf, Anki, Mochi, jpdb, WaniKani |
| In a [desktop browser](browser-extension.md) | YouTube, Netflix, Crunchyroll, Disney+, Prime Video, HIDIVE, Viki, TVer, Niconico, ABEMA, U-NEXT, and any site you add |
| From a link | YouTube videos and playlists, podcasts, AniList, MyAnimeList, TMDB (needs a free `TMDB_API_KEY` in `.env`), Niconico, Twitch, TVer, and most video pages |
| From a file | YouTube history (Google Takeout), Netflix history, Spotify history, or a CSV with the columns `title` and `minutes` |
| By hand | A timer, one tap for Bunpro, Duolingo, and other study apps, or anything you type |
| From a script | `POST /api/ingest` with a token from Settings |

## While Zuke is off

Once Zuke runs again, it looks up what you watched meanwhile on Plex, Jellyfin, and Emby, and logs each video at its full length. Audiobookshelf, Anki, jpdb, Mochi, WaniKani, and YouTube playlists keep a record too, and the browser extension holds on to its time until Zuke answers. Spotify remembers the last 50 songs, but not podcasts. YouTube on a TV leaves nothing to look up.

## Limits

- **Subtitles** are not always known. Such a video counts, and waits in History under Review until you say which were on. A switch in Settings, under Language choices, turns the question off.
- **Plex and Jellyfin** are checked every few seconds while something plays. Pauses do not count.
- **YouTube on a TV** uses the same unofficial connection as casting from a phone. YouTube could change it at any time. The TV may show that a device connected.
- **YouTube on a phone** cannot be watched by anyone but YouTube. Share videos to Zuke, or save them to a playlist it follows. Both count the full length of the video. Zuke looks at the playlist every 10 to 20 minutes while you add videos, and otherwise about once an hour, because YouTube turns away a server that asks too often. Opening Today or History brings the next look forward. When YouTube refuses to say more about a new video, Zuke asks again for two hours, and then logs it with its title, channel, and length. A video watched again counts again once it is taken out of the playlist and saved to it again. The round arrow on anything in History does the same in one tap.
- **YouTube can take a server for a bot**, mostly in a data center or behind a VPN, and since December 2026 also at home. Videos still play in Zuke and count, but transcripts can be missing, and links to log are refused. With [a key from Google](#a-key-for-youtube), links and playlists work again. Transcripts come back once YouTube lets the server in.
- **Anki** needs the [AnkiConnect](https://ankiweb.net/shared/info/2055492159) add-on, and answers only while Anki is open on a computer. Reviews done on a phone arrive after syncing. Zuke can also run [Anki on its own server](flashcards.md#anki-without-a-computer). Each deck counts as the language you choose for it. A new deck waits in History, under Review, with the language that its cards or its name suggest, and its past reviews count once you answer.
- **WaniKani** reports answers but not time, so time is estimated for answers not given in Zuke.
- **jpdb** reports neither. Zuke compares when each word is due, once an hour, and estimates the time of words not answered in Zuke. A word counts once per look, however often it came back before it was right.
- **Mochi** reports both, also for the past. Reviews from before it kept the time count as 8 seconds. New ones show up within an hour, and cards learned for the first time within 12.
- **Spotify** names the language of a podcast but never of a song, so songs count only if you ask for them and their names settle it. Tracking needs Premium and your own app from the [Spotify developer dashboard](https://developer.spotify.com/dashboard), with the redirect address that Zuke shows you. Importing history needs neither.
- **Plex, Jellyfin, Emby, Audiobookshelf, and Anki** can also bring in what you did before you connected them.

## A key for YouTube

Google's official API answers a server that YouTube takes for a bot. The key is free, and 10,000 questions a day are included. One look at a playlist takes about three.

Only whoever runs the server needs one. It works for everybody on it, and Zuke works without one too.

1. Open the [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) in the Google Cloud console and sign in. Google asks for a project if there is none, and any name works.
2. Press **Enable**, then **Create credentials**.
3. Under **Which API are you using?**, choose **YouTube Data API v3**. Under **What data will you be accessing?**, choose **Public data**, which makes an API key. **User data** makes an OAuth client, which Zuke does not use.
4. Press **Next** and copy the key.
5. Open [Credentials](https://console.cloud.google.com/apis/credentials), select the key, and under **API restrictions** choose **YouTube Data API v3**. A key that gets into the wrong hands is then good for nothing else.
6. Set `YOUTUBE_API_KEY` in `.env`, and start Zuke again with `docker compose up -d`.

Playlists then come from the API, and one that is followed is looked at every 10 to 20 minutes. So do the titles and lengths of videos when their own pages are refused. The API does not hand out transcripts of other people's videos, nor the sound for a locked phone.

## Sharing from a phone

- **Android**: open Zuke over HTTPS, install it from the browser menu, and it appears when you share a video.
- **iPhone**: Settings, Shortcuts and tokens has two descriptions to paste into the Shortcuts app. One opens a shared video in Zuke, and the other logs it without opening anything.
- **Links**: `https://your-zuke/watch?url=<link>` opens any YouTube video beside its transcript, or a YouTube playlist.
