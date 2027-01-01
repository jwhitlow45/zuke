# Watching and reading

Videos, songs, and books open on the Library page, with words you can tap.

- [The Library page](#the-library-page)
- [Holding a video](#holding-a-video)
- [Transcripts](#transcripts)
- [Text in the video](#text-in-the-video)
- [Video quality](#video-quality)
- [Keys](#keys)
- [Playlists and saved videos](#playlists-and-saved-videos)
- [Lyrics](#lyrics)
- [Books and manga](#books-and-manga)
- [Sound on a locked phone](#sound-on-a-locked-phone)
- [Dictionaries](#dictionaries)

## The Library page

It starts with what you were watching on your servers, flashcards that are due, what you saved, what was added to your servers last, books, and the last videos from YouTube. The pencil at the top changes that: take sections off with the minus, add others with the plus, and drag the two lines beside one to move it. **Reset** goes back to the sections it starts with. Each person on your server has a page of their own.

These can be added:

- **Easiest for you**: Japanese videos you saved or began, the ones with the most words you know first.
- **New words**: the words you saved last.
- **Songs**: what you heard last on Spotify, with its lyrics.
- **Watch again**: videos you finished more than a month ago.
- **Surprise me**: one of the videos you saved or put in a playlist, at random.
- **A playlist** of your own, from where you are in it.

The field at the top finds a title on your servers, or opens a link from YouTube. The button with the clipboard does the same with what you copied last, in one tap. Log has one too. Browsers let Zuke read the clipboard only over https or on localhost, so over plain http the button is not there.

Holding a book, word, or song shows its whole title. Holding a video also opens [a menu](#holding-a-video).

Zuke opens with the Library page. **Settings > Start page and bar** can make that Today or Log. It also sets up the bar at the bottom of a phone: three to six tabs, their order, and the look, such as floating, colored, transparent, or hidden while scrolling. A page without a tab is listed in Settings, or on the page it belongs to.

Holding a tab opens a menu of shortcuts, such as a timer or 30 minutes on Log, and the last videos on Library. The icon of Today fills up with the time of the day. With a tab for flashcards, the number on it is how many are due, asked every few minutes.

## Holding a video

Hold a video on the Library page, in a series, or in a playlist, and a menu opens beside it. Let go and tap, or slide onto one and let go. On a keyboard, the menu key or Shift+F10 opens it.

- **Watched** marks the video on Plex, Jellyfin, or Emby, and every app there shows it. Tap it again to take the mark away. For a series, it marks every episode. YouTube lets no app mark a video, so there the mark is only in Zuke, for playlists and **Easiest for you**.
- **Save** and **Playlist** keep the video, as the bookmark on its page does.
- **Mark earlier episodes too** marks this episode and every one before it, for a series you began somewhere else.
- **Start over** opens the video from its beginning.
- **Log it** adds the whole length to your log, for something you watched where Zuke could not see it. A video in a language you are not learning is not logged.
- **All episodes** opens the series.
- **Open in Plex**, Jellyfin, or Emby, or **Open on YouTube**, leaves Zuke.
- **Remove from this list** takes a video off Continue watching, on Plex or Emby too. It keeps its place. On Plex it comes back when it plays again anywhere, on Emby when it plays in Zuke. Jellyfin has no way to hide a video.

A mark adds no time to your log. It does clear the place where you stopped. **Undo** at the bottom of the page brings both back for eight seconds.

Plex lets Zuke act only for the owner of the server. A connection that follows somebody else there has no marks.

## Transcripts

YouTube videos use their own captions. Library videos use the subtitle files and tracks on your server, except picture subtitles such as PGS. Videos without subtitles in your language can get them from two collections, or from a file you add. Each collection needs a free account and its API key under Sources.

- [Jimaku](https://jimaku.cc) has Japanese subtitles, mostly for anime and dramas. Zuke finds the season an episode belongs to on [AniList](https://anilist.co), by the name of the show and the day it aired.
- [SubDL](https://subdl.com) has many languages, mostly for films and Western shows. Zuke asks it when Jimaku has nothing, by the number the title has on IMDb or TMDB. Files that SubDL marks as translated by a machine are left out. A free account allows a limited number of searches and downloads a day.

Zuke fits the timing of the subtitles to your copy by comparing them with any other subtitles it has. You can also shift them by hand.

Plex can show these subtitles too. Under Sources, **Change** on Plex, then **Test connection**, has the switch "Add subtitles to Plex", which is off at first. Zuke then adds what it found, or what you added, to the video in Plex under the name Zuke, usually within a minute, and replaces it when the timing changes. Plex keeps these subtitles in its own database, so the folder of the video stays as it is. Turned off, Zuke removes them again.

On a phone, the buttons for the transcript and for a YouTube video are in one row under the lines. For a video from Plex, Jellyfin, or Emby, they are on the video itself: subtitles and settings at the top, a wider view and full screen at the bottom. On a computer they are all at the bottom.

The timeline of such a video runs along the bottom edge of the video. It has a gap wherever a chapter begins, and the name of the current one is beside the time. Tap the name to see all of them and to go to one. Chapters come from the file. For a file without any, the intro and credits that Plex or Emby found divide the video instead. The chapters of a YouTube video are in YouTube's own player.

The subtitles button puts the current line on the video, in one of five sizes. Under a YouTube video it has its own strip, because YouTube allows nothing over its videos. In full screen the buttons are under the video too, and go away after three seconds. Zuke remembers the choice for full screen and for the page separately, on each device.

The button with two letters holds the options: text size, furigana over the kanji, highlighted words, lines that stay blurred until you tap them, whether the video pauses while a word is open, and what happens after each line. There the video can go on, pause, or repeat the line until you tap the arrow beside it. A name that is read in more than one way, such as 翔, has no furigana. Tapping it lists the readings, the most common first.

On a computer, three buttons above the video choose how its lines are shown:

- **Transcript beside the video.** Drag the bar between them to give one of them more room. A double click puts it back.
- **Transcript below the video**, and just as wide. Here the bar moves up and down, and the transcript can be as low as two lines. Its options and lists open without moving the video or the transcript: in the empty edge of a wide window, over the right side of a video from Plex, Jellyfin, or Emby, and under a video from YouTube, which allows nothing on top of it.
- **One line**, the one being said, with the video at its largest. It takes the place of the transcript.

Each device remembers its own layout. In a transcript, a word opens at its line, and with **Open words in a pop-up** turned off, next to the lines. A transcript below the video that is too low for a pop-up has its words open where its options do.

For Japanese, the ring shows how many of the words said you know, in percent. Tap it for the ones you do not, the most frequent first, and mark or save them there. Zuke knows a word from Anki or Mochi once its card has 3 days between reviews, from WaniKani at Guru, from jpdb once it is known there, and from you when you tick it. Furigana can be left off the words you know.

Saved words opens from the number of words at the top of the Library page and of Flashcards. Tap a word there to find every other time it was said in what you watched, each a tap away from playing. For that, Zuke gets the transcripts of videos you watched elsewhere too, one YouTube video every few minutes so that YouTube does not turn it away. Pictures on the Library page show how much of a video you know.

## Text in the video

Signs, title cards, and letters in a Japanese video can be looked up like its lines. On a video from Plex, Jellyfin, or Emby, the button with a T in a frame pauses it and reads what is on screen, horizontal and vertical. Each row gets an outline, and the text takes the place of the transcript. Tap a word in either one to look it up and save it. Its card has the sentence and a link to that second of the video. The X goes back to the video, which plays on if it was playing.

Zuke can't read text straight from a YouTube video, so it reads a screenshot instead. **Read text from a screenshot** is the first row in the options of the transcript. Its picture button opens a screenshot saved on your device. Its clipboard button pastes what you copied last, and is left out where the browser keeps the clipboard to itself. On a computer, Cmd+V or Ctrl+V on the page of the video works too. When you take a screenshot of Zuke on your phone and paste it there, Zuke crops it to the video if it can find it. Any other image is read whole. Words you save link to the video that is open.

Your server reads the text, usually in one to three seconds, and keeps neither the image nor the text. Printed text and subtitles are nearly always right. Small, slanted, or handwritten letters are often wrong or left out, and furigana can turn up as a row of its own.

## Video quality

Videos from Plex, Jellyfin, and Emby play in the quality of their file, called Source. The settings button on the video, a gear, has the speed and the quality. It offers 1080p, 720p, 480p, and 360p, where the file is larger and takes more data than that, and says how much each takes in an hour. Your server converts the video for it, and it goes on at the same second. Emby sends 480p a little smaller, as 405p.

The choice is for that video. It is still there when you come back to it within an hour, and after that the video plays in the usual quality again. **Use for all videos** makes it the usual quality on that device, and so does **Settings > Video quality**. A file that takes less data than the usual quality plays as it is.

On a phone, and in Safari on a computer, your server converts Source too, at the size of the file, because only converted videos can be cut exactly where the player asks.

The quality of a YouTube video is in the menu of YouTube's own player.

## Keys

On a computer, a video answers these keys. **?** shows them in Zuke. They are the ones of YouTube, plus A, S, and D from Language Reactor. T is the one YouTube has for its wide view.

| Key | |
| --- | --- |
| Space, K | Play or pause |
| Left, Right | 5 seconds back or ahead |
| J, L | 10 seconds back or ahead |
| A, S, D | The line before, the same line again, the next line |
| 0 to 9 | 0% to 90% of the video |
| `<`, `>` | Slower or faster |
| M | Sound on or off |
| C | Subtitles on or off. On the page they take the place of the transcript |
| T | The transcript beside the video or below it |
| F | Full screen |
| R | Reads the [text in the video](#text-in-the-video), or goes back to the video. For YouTube, Cmd V or Ctrl V reads a screenshot |
| Esc | Closes an open word, then the text it read, then leaves full screen |
| Shift P, Shift N | The video before or after it in a playlist |

A click in YouTube's player takes the keyboard for a moment, and then Zuke has it again.

## Playlists and saved videos

The bookmark on the page of a video, series, or playlist keeps it under Saved on the Library page, or in a playlist of your own. One playlist can mix videos from YouTube, Plex, Jellyfin, and Emby. Tap New playlist on the Library page, or in the list behind the bookmark, to start one.

On the page of your playlist:

- **The plus** adds videos by title or link. It also lists what you saved, and the playlists on your servers.
- **The pencil** is for changing the name and the order, taking something out again, and deleting the playlist. Drag the two lines beside a video to move it.

A series, or a playlist from YouTube, Plex, Jellyfin, or Emby, goes in as a whole and stays one row. Zuke takes on what changes in it on its own site, and it comes out again in one tap. To take only some of its videos, open it with the arrow beside it while adding, and add them one by one. A playlist holds up to 500 rows.

When a video ends, the next one starts, also from one site to another, in full screen, and while it plays in the corner of another page. It starts at its beginning. One you pick from the playlist, or go back to with the arrow, goes on where you left it. A video that is in the playlist twice plays once. Videos that cannot be played, because their owner does not let them play on other sites or because your server does not answer, are skipped. The page of the playlist shows what you have watched, which is when at least 80% of a video is in your log, and which one is next.

With **Autoplay** turned off, the playlist stops after each video. The switch is at the top of the video on a phone and behind the settings button on a computer. For a YouTube video, and while only the sound plays, it is in the options of the transcript. Each device remembers its own.

To open a playlist from YouTube without saving it, paste its link on the Library page. It has to be public or unlisted. YouTube shows Watch later and liked videos to nobody but you, and makes up its mixes anew for each viewer. Zuke opens the first 1,000 videos of a playlist. A saved one opens even while YouTube does not answer, as it was when Zuke last looked at it.

## Lyrics

While a song plays in Spotify, it is on the Library page. Open it there, or an earlier one from History, and its lyrics follow along. Spotify plays on in its own app, on any device, and the page goes on with the next song by itself. Words work as in a transcript, and on a computer they open under the title. Tap the time beside a line to go there, which Spotify allows only with Premium. If you connected Spotify before Zuke could do this, sign in to it again under Sources. Songs still count only through the Spotify connection, so an open page adds no time.

The lyrics come from [LRCLIB](https://lrclib.net), where people share them. Zuke brings none of its own. They can be missing or wrong, and some have no times, so they do not follow the song. Zuke asks LRCLIB only when somebody opens a song. It sends the title, artist, and length, and keeps the answer. If there are none, it asks again after a month. Music videos on YouTube get lyrics the same way, in place of automatic captions, if the video is as long as the song. Lines that come too early or too late can be shifted by hand.

If LRCLIB has none for a song, or the wrong ones, copy the lyrics from anywhere and tap **Paste some** or **Paste others** on the page of the song or music video. Plain text works, text from an LRC file also follows the song, and everybody on your server sees what you paste.

## Books and manga

Add a book on the Library page. Zuke remembers where you are in it on every device, and counts the time while you scroll, turn pages, or tap words. Characters count the first time you read them. Tap a word to look it up, and save it with its sentence. The link on a saved word leads back to its paragraph. Furigana can stand over everything, only where the book has its own, or not at all.

- **EPUB**: books with copy protection (DRM) cannot be opened.
- **Plain text**: files from [Aozora Bunko](https://www.aozora.gr.jp) keep their furigana and chapters.
- **Manga**: a `.cbz` or `.zip` of pictures. Tap a speech bubble to read its text and look up its words. To have the bubbles of a whole volume, run it through [Mokuro](https://github.com/kha-white/mokuro) first, then add the pictures with the `.mokuro` file inside, or choose the two files together. On a page of a Japanese manga without any, the button with a T in a frame finds them, and they stay until you leave the book. Without the Mokuro file, the time and the pages count, and with it the characters.

For Japanese, Zuke lists the words of each chapter in the background, which takes a few minutes for a novel. After that the ring shows how many of them you know.

A book can be up to 1 GB. The text is in the database, and the pictures are in a Docker volume of their own. For another disk, set `BOOK_FOLDER` in `.env` to a folder that belongs to user 1001, the way it works for [backups](self-hosting.md#backups). A proxy in front of Zuke may have a lower limit for uploads.

## Sound on a locked phone

Videos from Plex, Jellyfin, and Emby go on as sound when an iPhone or Android phone is locked or shows another app, with the usual buttons on the lock screen. The picture comes back when you do. The time counts as usual.

On a phone or tablet, the headphones button under the transcript leaves only the sound of a video. The transcript takes the place of the picture, and the video goes on when the phone is locked. It stays that way for the rest of a playlist. The next video opened from elsewhere has its picture again.

On an iPhone, the play button on the lock screen works for ten minutes after a pause. After that iOS puts Zuke to sleep, and the video waits where it was until you open Zuke and press play. In a playlist, an iPhone shows the buttons for the video before and after it in place of the ones that jump 15 seconds.

Experimental: `EXPERIMENTAL_YOUTUBE_BACKGROUND=true` in `.env` does the same for YouTube. Phones stop YouTube's own player, so Zuke then plays the sound itself. The server finds it with yt-dlp and passes it on, without an account or storing it. That takes about ten seconds from when you open a video. If you leave Zuke sooner, the sound starts as soon as it is found. The headphones button works from then on. YouTube's terms do not allow this, and it can start to refuse at any time.

## Dictionaries

Zuke downloads a dictionary into its own database for each language somebody is learning, so lookups never leave your server. Once a week, at night, it looks for a newer version of each. Set `DICTIONARY=off` in `.env` to skip this.

Where spelling leaves it out, a word comes with its [pitch accent, stress, or tones](flashcards.md#pitch-accent-stress-and-tones).
