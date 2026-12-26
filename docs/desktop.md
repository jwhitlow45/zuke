# Desktop app

Zuke for Windows, macOS, and Linux, with everything it needs inside. The downloads are in [Quick start](../README.md#on-your-computer).

- [First start](#first-start)
- [While the computer is off](#while-the-computer-is-off)
- [Connecting sources](#connecting-sources)
- [Settings](#settings)
- [Updates](#updates)
- [Moving to a server](#moving-to-a-server)
- [Removing it](#removing-it)

## First start

The app has no paid certificate from Microsoft or Apple, so they stop it once:

- **Windows** shows "Windows protected your PC". Choose **More info**, then **Run anyway**.
- **macOS** says that Zuke was not opened. Choose **Done**, open System Settings, Privacy & Security, scroll down, and choose **Open Anyway** beside Zuke.
- **Linux** starts the `.deb` like any other package. The AppImage has to be made executable first, with `chmod +x Zuke-linux-*.AppImage`. Ubuntu 24.04 and later do not let it start its sandbox, so use the `.deb` there.

Then create an account. It stays on your computer. If you forget its password, **Forgot your password?** on the sign-in page lets you choose a new one.

## While the computer is off

Zuke tracks only while it runs. Closing the window leaves it running in the menu bar or the taskbar, and **Open at login** in Settings, Desktop app, starts it with the computer. [While Zuke is off](sources.md#while-zuke-is-off) lists what it finds out afterwards. For YouTube on a TV and podcasts on Spotify, a computer that is always on works better.

## Connecting sources

- **Anki, Plex, Jellyfin, and other servers on the same computer** are at `127.0.0.1`, such as `http://127.0.0.1:32400` for Plex.
- **Spotify** opens its sign-in page inside Zuke. Google does not allow signing in there, so an account made with Google needs a code by email from Spotify, or a password.
- **The browser extension** connects to `http://127.0.0.1:3939`. If another program had that port at the first start, Zuke took the next free one, which **Open in browser** in the menu bar or taskbar shows.

## Settings

Zuke keeps everything in one folder. **Show** in Settings, Desktop app, opens it.

| System | Folder |
| --- | --- |
| Windows | `%LOCALAPPDATA%\Zuke` |
| macOS | `~/Library/Application Support/Zuke` |
| Linux | `~/.local/share/zuke` |

A file named `.env` in it holds [settings](self-hosting.md#settings), such as `TMDB_API_KEY=…`, and counts from the next start. `APP_BIND=0.0.0.0` opens Zuke to your home network, so that a phone reaches it at the address of the computer and the port, such as `http://192.168.1.20:3939`. Your computer then asks whether Zuke may accept connections.

`zuke.log` in the same folder says what went wrong when something did.

## Updates

On Windows and with the AppImage, Zuke downloads a new version by itself, and puts it in place when you quit or choose **Restart and update**. On macOS and with the `.deb`, it tells you that a new version is out and opens the download. yt-dlp, which reads links and transcripts from video sites, is renewed once a day without a new version of Zuke.

## Moving to a server

1. Download a backup in Settings, Backups.
2. Install Zuke [on the server](../README.md#on-a-server), with the `appSecret` from `keys.json` in Zuke's folder as `APP_SECRET`. With another one, connections need their keys again, and two-factor codes are turned off.
3. Create an account there, add the backup under Settings, Backups, and restore it. Then sign in with your account from the app.
4. Quit Zuke on the computer, so that nothing is logged twice.

Moving from a server to the app works the same way, without the secret.

## Removing it

Remove Zuke like any other app. Its folder stays, with your log in it, until you delete it.
