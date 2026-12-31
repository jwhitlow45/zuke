# Zuke 漬け

A self-hosted immersion tracker for language learners. Zuke means "pickled", as in 日本語漬け (*nihongo-zuke*): steeped in Japanese.

It watches what you play on Plex, Jellyfin, Emby, Spotify, the YouTube app on your TV, and in your browser. It works out which language you heard, and counts only the languages you are learning. You can also watch, read, look words up, and study flashcards inside Zuke.

![The dashboard on a phone](https://raw.githubusercontent.com/jwhitlow45/zuke/main/docs/dashboard.png)

The source and everything there is to know about it are [on GitHub](https://github.com/jwhitlow45/zuke). It is free software under the GNU AGPL v3.0. The app for Windows, macOS, and Linux, which needs no server, is there too.

## Start

Zuke is this image twice, as the website and as the worker that does the tracking, and Postgres. The compose file starts all three:

```sh
mkdir zuke && cd zuke
curl -fLO https://github.com/jwhitlow45/zuke/releases/latest/download/docker-compose.yml
curl -fLo .env https://github.com/jwhitlow45/zuke/releases/latest/download/env.example
echo "APP_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d
```

Open <http://localhost:3939>. Whoever creates the first account is the admin, so create it before opening the server to anyone else.

[Reaching it from your phone](https://github.com/jwhitlow45/zuke/blob/main/docs/self-hosting.md#access-from-other-devices), [single sign-on](https://github.com/jwhitlow45/zuke/blob/main/docs/single-sign-on.md), and [backups](https://github.com/jwhitlow45/zuke/blob/main/docs/self-hosting.md#backups) are explained on GitHub.

## Tags

Every tag is for `linux/amd64` and `linux/arm64`.

- `latest`: the newest release. The compose file uses it.
- `1` and `1.4`: the newest release of that line.
- `1.10.1`: one release. Set `ZUKE_VERSION=1.10.1` in `.env` to stay on it.

The newest release is built again every week under the same tags, since [yt-dlp](https://github.com/yt-dlp/yt-dlp) inside the image goes out of date when websites change.

## Update

```sh
docker compose pull
docker compose up -d
```

The database updates itself at the next start. [Releases](https://github.com/jwhitlow45/zuke/releases) lists what changed.
