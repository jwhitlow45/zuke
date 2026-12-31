# Contributing

Bug reports and ideas go in [Issues](https://github.com/jwhitlow45/zuke/issues). Report a security problem privately, as [SECURITY.md](SECURITY.md) describes.

- [Run it from source](#run-it-from-source)
- [Work on it](#work-on-it)
- [Tests](#tests)
- [Desktop app](#desktop-app)
- [Where things are](#where-things-are)
- [Commits](#commits)
- [Releases](#releases)

## Run it from source

Clone the repository, set `APP_SECRET` in `.env` as in [Quick start](README.md#quick-start), and run `docker compose up -d --build`. The first build takes a few minutes.

On a machine that already runs Zuke, the one from source uses the same database. Copy the `.env` you have into the clone. With a new `APP_SECRET`, two-factor codes and connections stop working.

## Work on it

You need Node 24, pnpm, and Docker for Postgres.

```sh
pnpm install
echo "APP_SECRET=$(openssl rand -hex 32)" > .env.local
pnpm build:ocr     # once, for text in pictures: gets the model, 23 MB
pnpm dev:db        # Postgres and the site on :3939
pnpm dev:worker    # in a second terminal: polling, imports, dictionary
pnpm db:demo       # half a year of made-up data in an account named "demo"
```

## Tests

`pnpm test` runs against a temporary database when Postgres is up, and skips those tests when it is not. `pnpm typecheck` checks types. GitHub runs both on every push and pull request, and starts everything once with Docker.

## Desktop app

`desktop/` is a project of its own. It starts the same server and worker as the containers do, with a database, ffmpeg, and yt-dlp that it brings along, and shows the site in a window.

```sh
rm -rf node_modules && pnpm_config_node_linker=hoisted pnpm install
pnpm_config_node_linker=hoisted pnpm build
cd desktop && pnpm install
pnpm run bundle    # puts the server and the programs in desktop/bundle
pnpm start         # ZUKE_DATA=/some/folder keeps it apart from a Zuke you use
pnpm run pack      # installers for the system you are on, in desktop/out/dist
node scripts/smoke.mts <program>    # makes an account, quits, starts again, and cuts it off
```

The first two lines lay the packages out in plain folders, since the links that pnpm makes do not survive an installer. A branch named `try/…` has GitHub make the installers and use each on its own system.

## Where things are

| Where | What |
| --- | --- |
| `lib/decide.ts` | Which language something was in, and whether to ask |
| `lib/live.ts` | Turning "now playing" checks into watched time |
| `lib/sources/` | One file per service. Add new ones in `index.ts` and `catalog.ts` |
| `lib/media.ts`, `components/Stage.tsx` | Playing library videos, and keeping the open one across pages |
| `lib/ocr.ts`, `lib/readPicture.ts` | Finding and reading the text in a picture, and the thread and the waiting line for it |
| `components/PictureText.tsx`, `lib/pictureText.ts` | Showing that text over a video, and turning it into lines whose words can be tapped |
| `lib/align.ts` | Fitting the timing of subtitles to a video |
| `anki/`, `lib/sources/ankiServer.ts` | Anki in a container, with the add-on that signs it in, and how Zuke talks to it |
| `lib/study.ts`, `components/CardFace.tsx` | Answering flashcards, and showing a card from a deck anyone could have made |
| `extension/`, `lib/browser.ts` | The browser extension, and judging what it reports |
| `lib/cardWords.ts`, `lib/recordings.ts`, `lib/cardRecordings.ts` | Voice recordings on cards: what to say, finding it, and which decks get it |
| `lib/japanese.ts`, `lib/dictionary.ts` | Undoing verb endings, and looking words up |
| `lib/japaneseLookup.ts`, `lib/jmdict.ts` | Finding the word that was tapped in a Japanese line, and the dictionary it is looked up in |
| `lib/names.ts`, `lib/namesInText.ts` | Names in Japanese text: the lists of them, and where in a line they are and how they are read |
| `components/Vessel.tsx`, `lib/vessels.ts` | The things that fill up |
| `worker/` | The background process |
| `desktop/src/main.ts`, `lib/desktopBridge.ts` | The desktop app, and what its window and the site know of each other |
| `lib/backup.ts` | Backups. A new table has to be named there |
| `db/schema.sql` | Applied on every start, so every statement must be safe to repeat |

## Commits

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), such as `fix(ui): the player keeps its place`. The `feat`, `fix`, and `perf` lines become the release notes, so they say what changed for the person using Zuke.

## Releases

Set the version in `package.json`, run `pnpm docker-button`, and push a signed tag such as `v1.2.0`. GitHub builds the images for both kinds of processor, starts them, publishes them on Docker Hub and in GitHub's own registry, makes the installers of the desktop app, and lists the `feat`, `fix`, and `perf` commits since the last one. What Docker Hub says about them is in `docs/docker-hub`.

### Browser extension

The extension has a version of its own, in `extension/manifest.json`.

- **Firefox**: write what is new in `docs/firefox-store/notes.md`, with the version on its first line, and push a signed tag such as `extension-v1.9`. GitHub sends the extension to Mozilla, with the texts and pictures in `docs/firefox-store`. It is public once Mozilla has looked at it. A tag such as `extension-v1.9-page` sends only the texts, the icon, and the pictures, and `extension-v1.9-page2` does it once more.
- **Chrome Web Store**: `pnpm extension:store` writes `dist/zuke-chrome-store.zip`, which holds no address and no key and is connected like the one for Firefox. The Chrome download from Zuke itself holds both, so it stays out of the store.
