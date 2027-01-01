# Self-hosting

How to reach Zuke from other devices, change its settings, and keep it running. To install it, follow [Quick start](../README.md#on-a-server). The app for Windows, macOS, and Linux has [a guide of its own](desktop.md).

- [Access from other devices](#access-from-other-devices)
- [Settings](#settings)
- [Updates](#updates)
- [Lost passwords](#lost-passwords)
- [Backups](#backups)

## Access from other devices

Zuke listens only on the machine it runs on until you choose one of these.

### Tailscale

This also gives you HTTPS:

```sh
tailscale serve --bg 3939
```

Set `APP_URL` in `.env` to the `https://` address it prints, then run `docker compose up -d`.

### Home network

Set `APP_BIND=0.0.0.0` in `.env`, then run `docker compose up -d`. Zuke is then at `http://`, the address of the machine, and `:3939`, such as `http://192.168.1.20:3939`.

Zuke has a page of its own for when it cannot be reached. Browsers keep that only over HTTPS, and show their own error over `http://`.

### The internet

Put a reverse proxy with HTTPS in front, and set `APP_URL`, `REQUIRE_MFA=true`, and `TRUST_PROXY=true`.

## Settings

These go in `.env`. Run `docker compose up -d` after changing one.

| Setting | Default | What it does |
| --- | --- | --- |
| `APP_SECRET` | | Required. Encrypts saved connections and two-factor codes. Backups do not include it, and nothing can read those without it. |
| `POSTGRES_PASSWORD` | `zuke` | The password of the database, read only at the first start |
| `APP_URL` | | The address you open Zuke at. Needed when it starts with `https://`, for single sign-on, and to create the first account at a domain of your own. |
| `APP_BIND` | `127.0.0.1` | The address to listen on. `0.0.0.0` is every network the machine is in. |
| `APP_PORT` | `3939` | The port to listen on |
| `REQUIRE_MFA` | `false` | Has every account set up two-factor codes |
| `TRUST_PROXY` | `false` | Limits sign-in attempts per visitor. Only for a proxy that sets `X-Forwarded-For`. |
| `OIDC_…` | | [Single sign-on](single-sign-on.md) |
| `ZUKE_VERSION` | | Stays on one version, such as `1.13.0`. Empty takes the newest. |
| `YOUTUBE_API_KEY` | | A [key from Google](sources.md#a-key-for-youtube), for playlists from YouTube, and for its videos when their pages stop answering |
| `TMDB_API_KEY` | | Logs links to themoviedb.org, and looks up how long a film was that Plex has since deleted |
| `BACKUP_FOLDER` | | A folder for [backups](#backups), in place of a Docker volume |
| `BOOK_FOLDER` | | The same for the pictures of [books and manga](watching-and-reading.md#books-and-manga) |
| `COMPOSE_PROFILES` | | `anki` runs [Anki beside Zuke](flashcards.md#anki-without-a-computer) |
| `TZ` | `UTC` | The time zone in which the days of that Anki end, such as `Europe/Paris` |
| `ANKI_SYNC_URL` | | A sync server of your own for that Anki, in place of AnkiWeb |
| `DICTIONARY` | `on` | `off` downloads no [dictionaries](watching-and-reading.md#dictionaries) |
| `UPDATE_CHECK` | `on` | `off` no longer looks for a [newer version](#updates) |
| `EXPERIMENTAL_YOUTUBE_AUDIO` | `false` | [Audio from YouTube on cards](flashcards.md#audio-on-cards) |
| `EXPERIMENTAL_YOUTUBE_BACKGROUND` | `false` | [YouTube's sound on a locked phone](watching-and-reading.md#sound-on-a-locked-phone) |

Reading [text in videos](watching-and-reading.md#text-in-the-video) and manga takes about 250 MB of memory, from the first time until five minutes after the last. The server reads one frame, screenshot, or page at a time.

## Updates

```sh
docker compose pull
docker compose up -d
```

[Releases](https://github.com/jwhitlow45/zuke/releases) lists what changed. Zuke asks GitHub once a day for the newest version, and admins see in Settings when it is newer than theirs. `UPDATE_CHECK=off` in `.env` turns that off. The database updates itself at the next start. `ZUKE_VERSION=1.13.0` in `.env` stays on that version until you change it. A release that needs a newer `docker-compose.yml` says so in its notes.

Links and transcripts from many sites rely on [yt-dlp](https://github.com/yt-dlp/yt-dlp), which is inside the image. When they stop working, an update usually fixes it, even without a new version of Zuke: the newest release is built again every week with the yt-dlp of that week.

## Lost passwords

An admin opens Settings, People, and sends a password reset link. For the only admin, or a lost second factor, run one of these on the server:

```sh
docker compose exec worker node dist/cli.cjs reset-password <username>
docker compose exec worker node dist/cli.cjs disable-mfa <username>
```

## Backups

Zuke backs itself up every night at 4 am, and keeps the newest seven and one a week for four weeks before those. Admins find them in Settings, under Backups. Restoring one first makes a backup of the present, so it can be undone. Backups made by hand, before a restore, or added from a file are kept until there are five newer ones.

A backup holds everything but the dictionaries, which are downloaded again, and the pictures of books and manga. After a restore on another machine, their text and your place are there, and the pictures are not. The `.env` file is not included. Restored with another `APP_SECRET`, connections need their keys again and two-factor codes are turned off.

They are in a Docker volume, on the same disk as the rest. For another disk, make a folder there that belongs to user 1001:

```sh
sudo mkdir -p /mnt/disk/zuke && sudo chown 1001 /mnt/disk/zuke
```

Then set `BACKUP_FOLDER=/mnt/disk/zuke` in `.env` and run `docker compose up -d`. Earlier backups stay in the Docker volume, and Zuke no longer lists them.

### Moving to another machine

Start Zuke there with the same `APP_SECRET`, create an account, add the downloaded backup under Backups, and restore it. Then sign in with an account from the backup. Restore only files you trust, since the accounts in them replace yours. Backups from an older version of Zuke work in a newer one, but not the other way around.
