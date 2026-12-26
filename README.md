<p align="center">
  <img src="docs/icon.svg" alt="" width="112" height="112">
</p>

<h1 align="center">Zuke 漬け</h1>

<p align="center">
  <a href="https://hub.docker.com/r/jwhitlow45/zuke"><img src="docs/docker-hub/button.png" width="240" alt="Get it on Docker Hub"></a>
</p>

<p align="center">
  <a href="https://github.com/jwhitlow45/zuke/actions/workflows/test.yml"><img src="https://img.shields.io/github/actions/workflow/status/jwhitlow45/zuke/test.yml?branch=main&amp;label=tests&amp;logo=githubactions&amp;logoColor=white" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
  <a href="https://hub.docker.com/r/jwhitlow45/zuke"><img src="https://img.shields.io/docker/pulls/jwhitlow45/zuke?logo=docker&amp;logoColor=white&amp;label=pulls" alt="Docker pulls"></a>
  <a href="https://hub.docker.com/r/jwhitlow45/zuke/tags"><img src="https://img.shields.io/docker/image-size/jwhitlow45/zuke/latest?logo=docker&amp;logoColor=white&amp;label=size" alt="Size of the Docker image"></a>
  <img src="https://img.shields.io/badge/platforms-amd64%20%7C%20arm64-blue?logo=linux&amp;logoColor=white" alt="Platforms: amd64 and arm64">
</p>

A self-hosted immersion tracker for language learners. Zuke means "pickled", as in 日本語漬け (*nihongo-zuke*): steeped in Japanese.

It watches what you play on Plex, Jellyfin, Emby, Spotify, the YouTube app on your TV, and in your browser. It works out which language you heard, and counts only the languages you are learning. Anything it cannot see for itself takes a link or a few taps.

<p>
  <img src="docs/dashboard.png" width="260" alt="The dashboard on a phone, with an onigiri filling up toward the daily goal">
  <img src="docs/log.png" width="260" alt="Logging something by hand on a phone">
  <img src="docs/fill.png" width="260" alt="Choosing what fills up each day, from a pickle jar to a taco">
</p>

- **Any language**, and several at once, each with its own daily goal.
- **Wrong audio tags handled.** Anime is often tagged English when the audio is Japanese. Zuke notices, asks once, and remembers the answer for the show or the whole library. Real dubs are still skipped.
- **Subtitles recorded.** Japanese audio with English subtitles counts in full, and the dashboard shows the split. When a source does not say which subtitles were on, Zuke asks. That can be turned off.
- **Watch inside Zuke.** Play YouTube, or your own Plex, Jellyfin, and Emby library, beside a transcript that follows along. Tap a word to look it up. For Japanese, the ending is explained piece by piece, and a table has the word's other forms. A particle shows the meaning it has in the sentence first, where the grammar settles it. The video plays on in a corner while you use the rest of Zuke. Songs that play in Spotify show their lyrics the same way.
- **Read inside Zuke.** Add novels as EPUB or plain text, and manga with the text Mokuro found in it. The same taps look words up, and the time and characters you read log themselves.
- **Save words with their sentence**, send them to Anki, jpdb, or Mochi, and manage the decks there. A card in Anki or Mochi also explains the form the word has in that sentence, such as how it is conjugated. From your own Plex, Jellyfin, or Emby, it has the audio of the sentence too.
- **Study flashcards inside Zuke.** Answer what is due in Anki, jpdb, and WaniKani, on their own schedule, or go beyond it with custom study, and tap the words on a card to look them up.
- **Several people**, with two-factor codes for servers open to the internet.

## Start

You need Docker with Compose, on an Intel, AMD, or 64-bit ARM machine.

```sh
mkdir zuke && cd zuke
curl -fLO https://github.com/jwhitlow45/zuke/releases/latest/download/docker-compose.yml
curl -fLo .env https://github.com/jwhitlow45/zuke/releases/latest/download/env.example
echo "APP_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d
```

Open <http://localhost:3939>. The first account becomes the admin, and a few questions set up your languages, goal, and sources.

Whoever creates the first account is the admin, so create it before opening the server to anyone else. `APP_SECRET` encrypts saved connections and two-factor codes. Backups do not include it, and nothing can read those without it.

### From your phone

Zuke listens only on the machine it runs on until you choose one of these.

**Tailscale**, which also gives you HTTPS:

```sh
tailscale serve --bg 3939
```

Set `APP_URL` in `.env` to the `https://` address it prints, then run `docker compose up -d`.

**Home network**: set `APP_BIND=0.0.0.0` in `.env`, then run `docker compose up -d`. Zuke is then at `http://`, the address of the machine, and `:3939`, such as `http://192.168.1.20:3939`.

**The internet**: put a reverse proxy with HTTPS in front, and set `APP_URL`, `REQUIRE_MFA=true`, and `TRUST_PROXY=true`.

### Single sign-on

Zuke can sign people in through any identity provider that supports OpenID Connect, such as Authelia, Pocket ID, Authentik, Keycloak, or Google. Passwords keep working beside it unless you turn them off.

Add a client at the provider:

| Setting | Value |
| --- | --- |
| Redirect URI | `APP_URL` followed by `/api/sso/callback`, such as `https://zuke.example.com/api/sso/callback` |
| Client type | Confidential, with a client secret. A public client without a secret also works. |
| Client authentication | `client_secret_basic`, or `client_secret_post` if the provider offers only that |
| Grant and response type | `authorization_code` and `code` |
| PKCE | `S256`. Zuke always sends it, so the provider can require it. |
| Scopes | `openid profile email` |

Then set these in `.env` and run `docker compose up -d`:

```sh
OIDC_ISSUER=https://auth.example.com
OIDC_CLIENT_ID=zuke
OIDC_CLIENT_SECRET=the-client-secret
OIDC_PROVIDER_NAME=Authelia
```

`APP_URL` must be set too. Zuke refuses to start without it, since the redirect URI is made from it. The provider may be on a private address, such as your home network or a tailnet.

Each person links their account in Settings, under Signing in, and can then sign in with the provider. Zuke recognizes people by the issuer and the `sub` claim of the ID token, never by email or username. It reads `preferred_username`, `email`, and `name` only to show who is linked and to name new accounts, from the ID token or else from userinfo. Signing in through the provider skips Zuke's own two-factor code, so have the provider ask for its own second factor. `REQUIRE_MFA` still applies to passwords.

`OIDC_AUTO_CREATE=true` makes an account, without an invitation, for anyone the provider signs in who has none yet. The account is never an admin, has no password, and starts with the usual setup questions. Its username comes from `preferred_username`, or the part of the email before the @. Deciding who may sign in is then the provider's job, so limit which users may use the client there before turning this on. With a provider anyone can sign up to, such as Google, restrict the client to your own accounts first.

`OIDC_PASSWORD_LOGIN=false` hides the password form and refuses passwords. **While the provider is down, nobody can sign in.** To get back in, set it to `true` and run `docker compose up -d`. The first account is still made with a password, on the setup page, so link it to the provider right after.

## What it tracks

| How | Sources |
| --- | --- |
| On its own | Plex, Jellyfin, Emby, Spotify, YouTube on a TV or console, a YouTube playlist, Audiobookshelf, Anki, Mochi, jpdb, WaniKani |
| In a desktop browser | YouTube, Netflix, Crunchyroll, Disney+, Prime Video, HIDIVE, Viki, TVer, Niconico, ABEMA, U-NEXT, and any site you add |
| From a link | YouTube videos and playlists, podcasts, AniList, MyAnimeList, TMDB (needs a free `TMDB_API_KEY` in `.env`), Niconico, Twitch, TVer, and most video pages |
| From a file | YouTube history (Google Takeout), Netflix history, Spotify history, or a CSV with the columns `title` and `minutes` |
| By hand | A timer, one tap for Bunpro, Duolingo, and other study apps, or anything you type |
| From a script | `POST /api/ingest` with a token from Settings |

Some of these have limits worth knowing:

- **Plex and Jellyfin** are checked every few seconds while something plays. Pauses do not count.
- **YouTube on a TV** uses the same unofficial connection as casting from a phone. YouTube could change it at any time. The TV may show that a device connected.
- **YouTube on a phone** cannot be watched by anyone but YouTube. Share videos to Zuke, or save them to a playlist it follows. Both count the full length of the video.
- **YouTube can take a server for a bot**, mostly in a data center or behind a VPN. Videos still play in Zuke and count, but transcripts are missing, and links to log are refused. With a `YOUTUBE_API_KEY` from Google in `.env`, links work again. Transcripts come back once YouTube lets the server in.
- **Anki** needs the [AnkiConnect](https://ankiweb.net/shared/info/2055492159) add-on, and answers only while Anki is open on a computer. Reviews done on a phone arrive after syncing. Zuke can also run [Anki on its own server](#anki-without-a-computer).
- **WaniKani** reports answers but not time, so time is estimated.
- **jpdb** reports neither. Zuke compares when each word is due, once an hour, and estimates the time. A word counts once per look, however often it came back before it was right.
- **Mochi** reports both, also for the past. Reviews from before it kept the time count as 8 seconds. New ones show up within an hour, and cards learned for the first time within 12.
- **Spotify** names the language of a podcast but never of a song, so songs count only if you ask for them and their names settle it. Tracking needs Premium and your own app from the [Spotify developer dashboard](https://developer.spotify.com/dashboard), with the redirect address that Zuke shows you. Importing history needs neither.
- **Plex, Jellyfin, Emby, Audiobookshelf, and Anki** can also bring in what you did before you connected them.

### Anki without a computer

Anki can run beside Zuke, in a container that is off by default. Reviews from a phone and saved words then sync by themselves, with no computer on, and the cards can be [studied inside Zuke](#studying-flashcards).

```sh
echo "COMPOSE_PROFILES=anki" >> .env
docker compose up -d
```

Then an admin opens Settings, Sources, Anki, and signs in with an AnkiWeb account. The cards download by themselves. If both sides have cards that cannot be merged, Zuke asks which to keep.

- It holds one person's cards, downloads 360 MB once, and needs about 250 MB of memory. Set `TZ` in `.env` to your time zone.
- The password goes to Anki once and is stored nowhere. Anki keeps a key for your account, as it does on a computer. [AnkiWeb's terms](https://ankiweb.net/account/terms) allow syncing through Anki itself, which is what this does.
- No port is published. Anyone who can reach this container can read and delete the cards, so keep it that way.
- For a sync server of your own, set `ANKI_SYNC_URL` to its address.
- Backups made by Zuke do not hold these cards. AnkiWeb has them.

If you already run Anki on a server, copy [`anki/addon`](anki/addon) into its `addons21/zuke` folder and restart it. The same sign-in then works for that connection, and its cards can be studied in Zuke. The add-on listens on the port after AnkiConnect's, usually 8766, with the same address and key.

### Browser extension

In Zuke on your computer, open Settings, Sources, Browser extension, and choose your browser.

- **Chrome, Edge, Brave**: the download already holds your address and a key, so there is nothing to set up. Unzip it, open `chrome://extensions`, turn on Developer mode, click Load unpacked, and choose the folder.
- **Firefox** (140 or newer): Firefox only keeps add-ons that Mozilla has signed, which is free and needs a Mozilla account. Upload the download at [addons.mozilla.org](https://addons.mozilla.org/developers/addon/submit/distribution), choose "On your own", and open the signed file in Firefox. Then click the Zuke icon while Zuke is open, and click Connect. The file holds no address and no key, so Mozilla never sees either, and one signed file works for everybody in the house. To try it without signing, open `about:debugging`, This Firefox, Load Temporary Add-on. That lasts until Firefox closes.

For the Chrome Web Store, `pnpm extension:store` writes `dist/zuke-chrome-store.zip`, which holds no address and no key and is connected like the one for Firefox. Never upload the Chrome download from Zuke itself. What the extension sends is in [PRIVACY.md](PRIVACY.md).

It counts only while something with sound plays, and never counts previews or skipped parts. On YouTube and Netflix it knows which audio track is on. Other sites do not say, so Zuke asks once in History and remembers the answer. The stats add up each site under one name and show how much came from the TV, a browser, or a file. Under Settings, What counts, any of them can be left out of your time, such as music.

It also looks words up. Hold Shift and point at a word in captions, in YouTube's transcript, or in the text of a page, and it opens what Zuke knows about it: reading, how it is conjugated, and meanings. The video waits meanwhile. A saved word goes to your flashcards like one saved in Zuke, with its sentence and the audio of the line where that is possible:

- On YouTube, Zuke gets the audio itself if `EXPERIMENTAL_YOUTUBE_AUDIO` is on.
- On other sites, the extension plays the line once more and records it.
- Protected video, such as on Netflix, cannot be recorded. There, and for the text of a page, Anki reads the sentence aloud.

This works on the built-in video sites at once. The switch behind the Zuke icon allows it on every site. Without that, select a word, right click it, and choose Look up in Zuke.

### From a phone

- **Android**: open Zuke over HTTPS, install it from the browser menu, and it appears when you share a video.
- **iPhone**: Settings, Shortcuts and tokens has two descriptions to paste into the Shortcuts app. One opens a shared video in Zuke, and the other logs it without opening anything.
- **Links**: `https://your-zuke/watch?url=<link>` opens any YouTube link beside its transcript.

### Transcripts

YouTube videos use their own captions. Library videos use the subtitle files and tracks on your server, except picture subtitles such as PGS. Shows without Japanese subtitles can get them from [Jimaku](https://jimaku.cc), which needs a free account and its API key under Sources, or from a file you add. Zuke fits their timing to your copy by comparing them with any other subtitles it has. You can also shift them by hand.

The button with two letters holds the options: text size, furigana over the kanji, highlighted words, lines that stay blurred until you tap them, and what happens after each line. The video can go on, pause, or repeat the line until you tap the arrow beside it. A name that is read in more than one way, such as 翔, has no furigana. Tapping it lists the readings, the most common first.

For Japanese, the ring shows how many of the words said you know, in percent. Tap it for the ones you do not, the most frequent first, and mark or save them there. Zuke knows a word from Anki or Mochi once its card has 3 days between reviews, from WaniKani at Guru, from jpdb once it is known there, and from you when you tick it. Furigana can be left off the words you know.

Saved words opens from the number of words at the top of the Library page. Tap a word there to find every other time it was said in what you watched, each a tap away from playing. For that, Zuke gets the transcripts of videos you watched elsewhere too, one YouTube video every few minutes so that YouTube does not turn it away. Pictures on the Library page show how much of a video you know.

### Lyrics

While a song plays in Spotify, it is on the Library page. Open it there, or an earlier one from History, and its lyrics follow along. Spotify plays on in its own app, on any device, and the page goes on with the next song by itself. Words work as in a transcript. Tap the time beside a line to go there, which Spotify allows only with Premium. If you connected Spotify before Zuke could do this, sign in to it again under Sources. Songs still count only through the Spotify connection, so an open page adds no time.

The lyrics come from [LRCLIB](https://lrclib.net), where people share them. Zuke brings none of its own. They can be missing or wrong, and some have no times, so they do not follow the song. Zuke asks LRCLIB only when somebody opens a song. It sends the title, artist, and length, and keeps the answer. If there are none, it asks again after a month. Music videos on YouTube get lyrics the same way, in place of automatic captions, if the video is as long as the song. Lines that come too early or too late can be shifted by hand.

If LRCLIB has none for a song, or the wrong ones, copy the lyrics from anywhere and tap **Paste some** or **Paste others** on the page of the song or music video. Plain text works, text from an LRC file also follows the song, and everybody on your server sees what you paste.

### Books and manga

Add a book on the Library page. Zuke remembers where you are in it on every device, and counts the time while you scroll, turn pages, or tap words. Characters count the first time you read them. Tap a word to look it up, and save it with its sentence. The link on a saved word leads back to its paragraph. Furigana can stand over everything, only where the book has its own, or not at all.

- **EPUB**: books with copy protection (DRM) cannot be opened.
- **Plain text**: files from [Aozora Bunko](https://www.aozora.gr.jp) keep their furigana and chapters.
- **Manga**: a `.cbz` or `.zip` of pictures. Zuke does not find text in pictures itself. Run the volume through [Mokuro](https://github.com/kha-white/mokuro) first, then add the pictures with the `.mokuro` file inside, or choose the two files together. Tap a speech bubble to read its text and look up its words. Without that file, a manga can still be read, and its time and pages count.

For Japanese, Zuke lists the words of each chapter in the background, which takes a few minutes for a novel. After that the ring shows how many of them you know.

A book can be up to 1 GB. The text is in the database, and the pictures are in a Docker volume of their own. For another disk, set `BOOK_FOLDER` in `.env` to a folder that belongs to user 1001, the way it works for [backups](#backups). A proxy in front of Zuke may have a lower limit for uploads.

### Studying flashcards

Once Anki, jpdb, WaniKani, or Mochi is connected, the Library page has a link to Flashcards, which lists every deck and what is due in it. The app a card is from decides which one comes next and when it returns. Zuke shows the card as its deck designed it, passes the answer on, and stores neither.

- **Anki** needs the add-on that comes with Zuke, so this works with [Anki on a server](#anki-without-a-computer). Undo goes back to the last sync. Scripts in card templates do not run, answers are not typed in, and nothing loads from other websites.
- **WaniKani** has its reviews and lessons here, and its Extra Study: recent lessons, recent mistakes, and burned items. That needs an API token that may create reviews and start assignments. An answer cannot be taken back.
- **jpdb** has its reviews here, for words, and new words in the order of their deck. Its kanji cards stay on jpdb, because its API leaves them out. An answer cannot be taken back.
- **Mochi** offers no way for another app to answer a card. Zuke shows what is due and links to Mochi.

A deck can be studied beyond what is due with Custom study:

| | Anki | jpdb |
| --- | --- | --- |
| More new cards today | Yes | Yes |
| More reviews today | Yes | |
| Forgotten cards | Yes | Yes |
| Review ahead | Yes | Yes |
| Preview new cards | Yes | |
| By state | Yes | Yes |
| By tag | Yes | |

Anki collects the cards in a deck named Custom Study Session, the same one its own custom study uses.

Zuke is not made or endorsed by any of them.

Syncing is kept light on the services:

- Anki asks AnkiWeb every 10 minutes while something changes, and every 30 minutes while nothing does. All answers of a sitting go in one sync, two minutes after the last. Opening Flashcards syncs first, at most once a minute.
- What is due in WaniKani and jpdb is asked for once per sitting, and what is on their cards is asked for once. After that, each answer is one request.
- Mochi is asked every 15 minutes what is due. All its cards are read only after reviews, or twice a day. The words of jpdb are read once an hour.

### Audio on cards

A word saved from your own Plex, Jellyfin, or Emby puts the audio of its sentence on the card in Anki or Mochi. In Anki, a card without audio has the sentence read aloud by the voice of the device.

Experimental: `EXPERIMENTAL_YOUTUBE_AUDIO=true` in `.env` does the same for words saved from YouTube. Zuke then downloads those few seconds with yt-dlp, without an account. YouTube's terms do not allow downloading, and it can start to refuse at any time.

Cards that are in a deck already can get a recording of a person saying their word, in Anki and Mochi. Open a deck in Settings, Words and decks, and turn on "Voice recordings". Zuke adds them to the cards in that deck and in the decks inside it, and to new cards as they come. jpdb takes no audio from other apps.

- **Verbs and adjectives in Japanese** come from [OJAD](https://www.gavo.t.u-tokyo.ac.jp/ojad/), the accent dictionary of the University of Tokyo: a man for the dictionary form, and a woman for the ます form. A card that shows both forms gets both. OJAD is for education and research. Do not use its recordings commercially, and do not publish a deck that has them.
- **Everything else** comes from [Wikimedia Commons](https://commons.wikimedia.org), for every language with a dictionary. Most of it is from [Lingua Libre](https://lingualibre.org) and Wiktionary.

No recording is better than a wrong one. A card whose word can be read in more than one way, such as 辛い or 開く, gets one only when its kana, furigana, or meaning say which, and a file only counts when it says the same. Of 198 common words in Japanese, 171 got a recording.

In Anki, only the text of one field changes: an empty field for the audio of the word, or the end of a field that is shown with the answer and never with the question. Fields, note types, and cards that have a recording already stay as they are. Anki has to be open. Turned off, a deck keeps its recordings, and the trash can beside their number takes exactly those off again.

The recordings are cut to the word and made equally loud. Those from Commons are free to share, most of them under a license that asks for credit. So each file names whoever made it, the license, its page on Commons, and that it was changed, in the tags of the MP3. That goes along when you share a deck. Keep it there.

### Sound on a locked iPhone

Videos from Plex, Jellyfin, and Emby go on as sound when an iPhone is locked or shows another app, with the usual buttons on the lock screen. The picture comes back when you do.

Experimental: `EXPERIMENTAL_YOUTUBE_BACKGROUND=true` in `.env` does the same for YouTube. iOS stops YouTube's own player, so Zuke then plays the sound itself. The server finds it with yt-dlp and passes it on, without an account or storing it. YouTube's terms do not allow this, and it can start to refuse at any time.

### Dictionaries

Zuke downloads a dictionary into its own database for each language somebody is learning, so lookups never leave your server. Once a week, at night, it looks for a newer version of each. Set `DICTIONARY=off` in `.env` to skip this.

## Looking after it

Update:

```sh
docker compose pull
docker compose up -d
```

[Releases](https://github.com/jwhitlow45/zuke/releases) lists what changed. The database updates itself at the next start. `ZUKE_VERSION=1.0.0` in `.env` stays on that version until you change it. A release that needs a newer `docker-compose.yml` says so in its notes.

Links and transcripts from many sites rely on [yt-dlp](https://github.com/yt-dlp/yt-dlp), which is inside the image. When they stop working, an update usually fixes it, even without a new version of Zuke: the newest release is built again every week with the yt-dlp of that week.

Someone locked out: an admin opens Settings, People, and sends them a password reset link. For the only admin, or a lost second factor, on the server:

```sh
docker compose exec worker node dist/cli.cjs reset-password <username>
docker compose exec worker node dist/cli.cjs disable-mfa <username>
```

### Backups

Zuke backs itself up every night at 4 am, and keeps the newest seven and one a week for four weeks before those. Admins find them in Settings, under Backups. Restoring one first makes a backup of the present, so it can be undone. Backups made by hand, before a restore, or added from a file are kept until there are five newer ones.

A backup holds everything but the dictionaries, which are downloaded again, and the pictures of books and manga. After a restore on another machine, their text and your place are there, and the pictures say that they are missing. The `.env` file is not included. Restored with another `APP_SECRET`, connections need their keys again and two-factor codes are turned off.

They are in a Docker volume, on the same disk as the rest. For another disk, make a folder there that belongs to user 1001:

```sh
sudo mkdir -p /mnt/disk/zuke && sudo chown 1001 /mnt/disk/zuke
```

Then set `BACKUP_FOLDER=/mnt/disk/zuke` in `.env` and run `docker compose up -d`. Earlier backups stay in the Docker volume, and Zuke no longer lists them.

To move to another machine, start Zuke there with the same `APP_SECRET`, create an account, add the downloaded backup under Backups, and restore it. Then sign in with an account from the backup. Restore only files you trust, since the accounts in them replace yours. Backups from an older version of Zuke work in a newer one, but not the other way around.

## Development

To run Zuke from its source, clone the repository, set `APP_SECRET` in `.env` as above, and run `docker compose up -d --build`. The first build takes a few minutes.

On a machine that already runs Zuke, the one from source uses the same database. Copy the `.env` you have into the clone. With a new `APP_SECRET`, two-factor codes and connections stop working.

To work on it, you need Node 24, pnpm, and Docker for Postgres.

```sh
pnpm install
echo "APP_SECRET=$(openssl rand -hex 32)" > .env.local
pnpm dev:db        # Postgres and the site on :3939
pnpm dev:worker    # in a second terminal: polling, imports, dictionary
pnpm db:demo       # half a year of made-up data in an account named "demo"
```

`pnpm test` runs against a temporary database when Postgres is up, and skips those tests when it is not. `pnpm typecheck` checks types. GitHub runs both on every push and pull request, and starts everything once with Docker.

To make a release, set the version in `package.json`, run `pnpm docker-button`, and push a signed tag such as `v1.2.0`. GitHub builds the images for both kinds of processor, starts them, publishes them on Docker Hub and in GitHub's own registry, and lists the `feat`, `fix`, and `perf` commits since the last one. What Docker Hub says about them is in `docs/docker-hub`.

| Where | What |
| --- | --- |
| `lib/decide.ts` | Which language something was in, and whether to ask |
| `lib/live.ts` | Turning "now playing" checks into watched time |
| `lib/sources/` | One file per service. Add new ones in `index.ts` and `catalog.ts` |
| `lib/media.ts`, `components/Stage.tsx` | Playing library videos, and keeping the open one across pages |
| `lib/align.ts` | Fitting the timing of subtitles to a video |
| `anki/`, `lib/sources/ankiServer.ts` | Anki in a container, with the add-on that signs it in, and how Zuke talks to it |
| `lib/study.ts`, `components/CardFace.tsx` | Answering flashcards, and showing a card from a deck anyone could have made |
| `extension/`, `lib/browser.ts` | The browser extension, and judging what it reports |
| `lib/cardWords.ts`, `lib/recordings.ts`, `lib/cardRecordings.ts` | Voice recordings on cards: what to say, finding it, and which decks get it |
| `lib/japanese.ts`, `lib/dictionary.ts` | Undoing verb endings, and looking words up |
| `lib/names.ts`, `lib/namesInText.ts` | Names in Japanese text: the lists of them, and where in a line they are and how they are read |
| `components/Vessel.tsx`, `lib/vessels.ts` | The things that fill up |
| `worker/` | The background process |
| `lib/backup.ts` | Backups. A new table has to be named there |
| `db/schema.sql` | Applied on every start, so every statement must be safe to repeat |

## Credits

Japanese word lookup uses [JMdict](https://www.edrdg.org/wiki/JMdict-EDICT_Dictionary_Project.html) and, for how names are read, [JMnedict](https://www.edrdg.org/enamdict/enamdict_doc.html), both the property of the [Electronic Dictionary Research and Development Group](https://www.edrdg.org/), used under its [license](https://www.edrdg.org/edrdg/licence.html), in the [jmdict-simplified](https://github.com/scriptin/jmdict-simplified) format, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). How common each reading of a name is was counted among 214,000 people on [Wikidata](https://www.wikidata.org), which is in the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). `scripts/names.mts` counts them. Pitch accents are from [UniDic](https://clrd.ninjal.ac.jp/unidic/) of the National Institute for Japanese Language and Linguistics, under its [BSD license](db/pitch-license.txt), and only shown where Wiktionary says the same. `scripts/pitch.mts` puts them together. Which word a sentence means was learned from the [Tanaka Corpus](https://www.edrdg.org/wiki/Tanaka_Corpus.html) of [Tatoeba](https://tatoeba.org), under [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/). Every other language uses [Wiktionary](https://en.wiktionary.org) by way of [wty](https://github.com/yomidevs/wiktionary-to-yomitan), under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Voice recordings on cards are from [OJAD](https://www.gavo.t.u-tokyo.ac.jp/ojad/) and from the volunteers of [Lingua Libre](https://lingualibre.org) and [Wikimedia Commons](https://commons.wikimedia.org), as [above](#audio-on-cards).

## License

Zuke is under the GNU Affero General Public License v3.0 only, in [LICENSE](LICENSE). The dictionaries it downloads keep their own licenses, listed under Credits.
