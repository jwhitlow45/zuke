<p align="center">
  <img src="docs/icon.svg" alt="" width="112" height="112">
</p>

<h1 align="center">Zuke 漬け</h1>

<p align="center">A self-hosted immersion tracker for language learners</p>

<p align="center">
  <a href="https://hub.docker.com/r/jwhitlow45/zuke"><img src="docs/docker-hub/button.png" width="240" alt="Get it on Docker Hub"></a>
</p>

<p align="center">
  <a href="https://github.com/jwhitlow45/zuke/actions/workflows/test.yml"><img src="https://img.shields.io/github/actions/workflow/status/jwhitlow45/zuke/test.yml?branch=main&amp;label=tests&amp;logo=githubactions&amp;logoColor=white" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
  <a href="https://hub.docker.com/r/jwhitlow45/zuke"><img src="https://img.shields.io/docker/pulls/jwhitlow45/zuke?logo=docker&amp;logoColor=white&amp;label=pulls&amp;color=blue" alt="Docker pulls"></a>
  <a href="https://hub.docker.com/r/jwhitlow45/zuke/tags"><img src="https://img.shields.io/docker/image-size/jwhitlow45/zuke/latest?logo=docker&amp;logoColor=white&amp;label=size&amp;color=blue" alt="Size of the Docker image"></a>
  <img src="https://img.shields.io/badge/platforms-amd64%20%7C%20arm64-blue?logo=linux&amp;logoColor=white" alt="Platforms: amd64 and arm64">
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#contributing">Contributing</a> ·
  <a href="#license">License</a>
</p>

Zuke logs the time you spend with a language you are learning. It follows what you play on Plex, Jellyfin, Emby, Spotify, YouTube on a TV, and in your browser, works out which language you heard, and counts only the languages you are learning. You can also watch, read, look up words, and study flashcards inside it.

The name means "pickled", as in 日本語漬け (*nihongo-zuke*): steeped in Japanese.

<!-- GitHub scrolls a <pre> sideways, and wraps or shrinks pictures in anything else. -->
<pre align="center"><img src="docs/dashboard.png" width="220" alt="Today on a phone, with an onigiri filling up toward the daily goal and a card for a goal with a date"> <img src="docs/fill.png" width="220" alt="Choosing what fills up each day, from a pickle jar to a taco"> <img src="docs/library.png" width="220" alt="The Library page, with videos to go on with, flashcards that are due, and saved playlists"> <img src="docs/transcript.png" width="220" alt="A video above its transcript, with a tapped word explained: 食べさせられました, taken apart into 食べる, causative, passive, and past"> <img src="docs/flashcard.png" width="220" alt="A flashcard with its answer, and buttons for how well it was remembered"> <img src="docs/novel.png" width="220" alt="A novel with furigana, and a tapped word explained below it"> <img src="docs/recap.png" width="220" alt="One page of the recap of a month, with 31 hours of Japanese and a bar for each activity"> <img src="docs/months.png" width="220" alt="A month at a glance, with an onigiri for every day"> <img src="docs/log.png" width="220" alt="Logging something by hand on a phone"> <img src="docs/history.png" width="220" alt="The history, with what was watched and studied on each day"></pre>

## Features

### Track your time

- **Automatic logging** from [more than ten services](docs/sources.md), and from YouTube, Netflix, Crunchyroll, and other sites with the [browser extension](docs/browser-extension.md).
- **Language detection** that handles wrong audio tags. Anime is often tagged English when the audio is Japanese. Zuke notices, asks once, and remembers the answer for the show or the whole library. Real dubs are skipped.
- **Subtitles recorded**, so the stats show how much you watched with English subtitles, with subtitles in the language, or with none.
- **Everything else** from a link, a history file from YouTube, Netflix, or Spotify, a timer, or a script.
- **Goals and stats** for each language: hours per day or [total hours by a date](docs/today-and-goals.md), streaks, graphs, a recap of each month and year, and a pickle jar, an onigiri, or another container that fills up toward the day's goal.

### Watch, listen, and read

- **Transcripts** that follow along beside YouTube videos and your own Plex, Jellyfin, and Emby library, with furigana, lines that stay blurred until you tap them, and a pause or repeat after each line.
- **Playlists** that mix videos from YouTube, Plex, Jellyfin, and Emby and go on from one to the next, and videos saved for later. Hold a video to mark it as watched on your server, or to log it.
- **Lyrics** that follow the song playing in Spotify.
- **A Library page** you put together yourself, from what is new on your server to the videos you know the most words of.
- **Novels and manga**, as EPUB, plain text, or manga with the text [Mokuro](https://github.com/kha-white/mokuro) found in it. The time and the characters you read log themselves.

### Look up and save words

- **Tap any word** in a transcript, a song, or a book to look it up. The dictionaries are on your own server.
- **[Text in videos](docs/watching-and-reading.md#text-in-the-video)**: signs and title cards in Japanese videos, and manga pages, read by your own server.
- **Japanese explained**: conjugated words piece by piece, a table of a word's other forms, pitch accent, and what a particle means in that sentence.
- **Flashcards in context**: words go to Anki, jpdb, or Mochi with the sentence you found them in, and with the audio of the line where that is possible.
- **What you know already**: the share of known words in a video, song, or book, and the ones you do not know, most frequent first.

### Study

- **Anki, jpdb, and WaniKani cards** answered inside Zuke, on each app's own schedule, or beyond it with [custom study](docs/flashcards.md#custom-study). Answers can show the [pitch accent, stress, or tones](docs/flashcards.md#pitch-accent-stress-and-tones) of their word.
- **Voice recordings** added to the cards you have.
- **Anki without a computer**: Anki can run beside Zuke and sync with AnkiWeb by itself.

### Run it for your household

- **An account for each person**, with their own languages, goals, and sources.
- **Two-factor codes** and [single sign-on](docs/single-sign-on.md) through OpenID Connect.
- **Nightly backups**, restored from the settings page.
- **Phones first**: it installs on the Home Screen, and has light and dark themes.

## Quick start

Run Zuke as an app on your computer, or on a server that your phone can reach too.

### On your computer

| System | Download |
| --- | --- |
| Windows 10 and 11 | [x64](https://github.com/jwhitlow45/zuke/releases/latest/download/Zuke-windows.exe) |
| macOS 15 and later | [Apple silicon](https://github.com/jwhitlow45/zuke/releases/latest/download/Zuke-macos-arm64.dmg), [Intel](https://github.com/jwhitlow45/zuke/releases/latest/download/Zuke-macos-x64.dmg) |
| Ubuntu 24.04, Debian 12, and later | [x64](https://github.com/jwhitlow45/zuke/releases/latest/download/Zuke-linux-amd64.deb), [ARM](https://github.com/jwhitlow45/zuke/releases/latest/download/Zuke-linux-arm64.deb) |
| Other Linux | [x64](https://github.com/jwhitlow45/zuke/releases/latest/download/Zuke-linux-x86_64.AppImage), [ARM](https://github.com/jwhitlow45/zuke/releases/latest/download/Zuke-linux-arm64.AppImage) |

The app is not signed, so Windows and macOS stop it the first time. [Desktop app](docs/desktop.md#first-start) says how to open it.

### On a server

You need Docker with Compose, on an Intel, AMD, or 64-bit ARM machine.

```sh
mkdir zuke && cd zuke
curl -fLO https://github.com/jwhitlow45/zuke/releases/latest/download/docker-compose.yml
curl -fLo .env https://github.com/jwhitlow45/zuke/releases/latest/download/env.example
echo "APP_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d
```

Open <http://localhost:3939> and create an account. A few questions set up your languages, goal, and sources.

> [!IMPORTANT]
> Whoever creates the first account is the admin, so create it before opening the server to anyone else.

Zuke listens only on the machine it runs on. To open it on your phone, follow [Access from other devices](docs/self-hosting.md#access-from-other-devices).

## Documentation

| Guide | What is in it |
| --- | --- |
| [Desktop app](docs/desktop.md) | Opening it for the first time, what it tracks while the computer is off, updates, and moving to a server |
| [Self-hosting](docs/self-hosting.md) | Access from a phone or the internet, settings, updates, backups, and lost passwords |
| [Single sign-on](docs/single-sign-on.md) | Signing in through Authelia, Pocket ID, Authentik, Keycloak, Google, and others |
| [Sources](docs/sources.md) | Everything Zuke can track, and the limits of each service |
| [Browser extension](docs/browser-extension.md) | Installing it in Chrome, Edge, Brave, and Firefox, and looking up words on any page |
| [Today and goals](docs/today-and-goals.md) | Arranging the Today page, the daily goal, and total hours by a date |
| [Watching and reading](docs/watching-and-reading.md) | Transcripts, text in videos, lyrics, books, manga, and dictionaries |
| [Flashcards](docs/flashcards.md) | Studying inside Zuke, Anki on the server, audio on cards, and pitch accents, stress, and tones |

[Releases](https://github.com/jwhitlow45/zuke/releases) lists what changed in each version.

## Contributing

Bug reports and ideas go in [Issues](https://github.com/jwhitlow45/zuke/issues). [CONTRIBUTING.md](CONTRIBUTING.md) covers running Zuke from source, the tests, and where things are in the code. Report a security problem privately, as [SECURITY.md](SECURITY.md) describes.

## License

Zuke is under the [GNU Affero General Public License v3.0](LICENSE) only. The dictionaries and recordings it downloads, and the model that reads text in videos and manga, keep their own licenses, listed in [CREDITS.md](CREDITS.md). What the browser extension sends is in [PRIVACY.md](PRIVACY.md).
