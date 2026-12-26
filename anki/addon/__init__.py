"""
Signs this Anki in to AnkiWeb when Zuke asks, keeps it synced, and gives out
its cards to be answered in Zuke, for an Anki on a server where nobody sees its
window.

Anki does all of it with its own code. This only stands in for the person who
would type into its dialogs and click their buttons. It listens beside
AnkiConnect: the same address, the next port, and the same key if one is set.
"""

import json
import os
import time
from concurrent.futures import Future
from hmac import compare_digest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

import aqt.sync
from anki.errors import Interrupted, NetworkError, SyncError, SyncErrorKind
from aqt import gui_hooks, mw
from aqt.progress import ProgressDialog
from aqt.qt import QApplication, QDialog, QMessageBox
from aqt.utils import tr

from .more import begin, more
from .study import decks, study

MINUTE = 60
# AnkiWeb is asked this often while something changes, and less and less while nothing does.
OFTEN, SELDOM = 10 * MINUTE, 30 * MINUTE
# One sync takes along all the answers of a sitting. It waits for the end of it, because it also takes away Undo.
SITTING = 2 * MINUTE
# Somebody who opens their cards in Zuke may just have answered some on another device.
FRESH = MINUTE
LOOK_SECONDS = 15
MAX_BYTES = 10_000


class Last:
    """How the last sync went."""

    at = None
    # When it began, on a clock that nobody sets.
    begun = -SELDOM
    # When the collection had last changed as of the last one that worked.
    had = None
    wait = OFTEN
    # The last answer from Zuke that has not been synced.
    answered = None
    problem = None
    # Set when only a person can say which side to keep.
    asking = None
    # What they said, for the sync that comes next.
    keep = None
    # That one is about to start.
    due = False


def kind(err):
    if isinstance(err, SyncError) and err.kind is SyncErrorKind.AUTH:
        return "auth"
    if isinstance(err, NetworkError):
        return "offline"
    return "outdated" if str(err) == tr.sync_client_too_old() else "other"


def failed(_mw, err):
    if isinstance(err, Interrupted):
        return
    Last.problem = {"kind": kind(err), "text": str(err)}
    print("Sync failed:", err)
    if Last.problem["kind"] == "auth":
        # The name stays, so that Zuke can say who has to sign in again.
        mw.pm.set_sync_key(None)
        mw.pm.set_current_sync_url(None)


def replace_one_side(_mw, out, on_done):
    """Anki and AnkiWeb are too different to merge, so one takes the place of the other."""
    cards = mw.col.card_count()
    changed, synced = mw.col.db.first("select mod > ls, ls > 0 from col")
    ankiweb_is_empty = out.required == out.FULL_UPLOAD
    # An empty collection never takes the place of cards by itself, on either side.
    if not cards:
        replace = aqt.sync.full_download
    elif Last.keep == "here" or (ankiweb_is_empty and not synced):
        replace = aqt.sync.full_upload
    # With nothing new here since the last sync, there is nothing to lose. It was another device that changed.
    elif Last.keep == "ankiweb" or not (changed or ankiweb_is_empty):
        replace = aqt.sync.full_download
    else:
        Last.asking = {"cards": cards, "ankiwebIsEmpty": ankiweb_is_empty}
        return on_done()
    media = out.server_media_usn if mw.pm.media_syncing_enabled() else None
    mw.closeAllWindows(lambda: replace(mw, media, on_done))


# In place of the ones that open a dialog and wait. Every sync goes through them, also those Anki starts by itself.
aqt.sync.handle_sync_error = failed
aqt.sync.full_sync = replace_one_side


def sync_starts():
    Last.problem = Last.asking = Last.answered = None
    Last.begun = time.monotonic()


def sync_ended():
    Last.keep = None
    if not Last.problem and not Last.asking:
        Last.at = int(time.time())
        # The collection's own time of change moves along with changes from either side.
        now = mw.col.mod if mw.col else None
        Last.wait = min(Last.wait + OFTEN, SELDOM) if now == Last.had else OFTEN
        Last.had = now
    # Anki itself stores the sign-in only when it closes properly, which a power cut or a reboot does not wait for.
    mw.pm.save()


def sync():
    Last.due = False
    if mw.pm.sync_auth():
        mw._sync_collection_and_media(lambda: None)


def sync_soon():
    Last.due = True
    # Waits for whatever Anki is in the middle of.
    mw.progress.single_shot(0, sync)


def sync_when_due():
    now = time.monotonic()
    if Last.answered:
        due = now - Last.answered > SITTING
    else:
        changed = mw.col and mw.col.mod != Last.had
        due = now - Last.begun > (OFTEN if changed else Last.wait)
    if due:
        sync()


def on_main(work):
    """Anki's window and settings may only be touched from the main thread, and requests arrive on others."""
    done = Future()

    def run():
        try:
            done.set_result(work())
        except Exception as err:
            done.set_exception(err)

    mw.taskman.run_on_main(run)
    return done.result(timeout=20)


def status():
    return {
        "zuke": 1,
        "user": mw.pm.profile.get("syncUser"),
        "signedIn": bool(mw.pm.sync_auth()),
        "syncing": Last.due or bool(mw.progress.busy()),
        "syncedAt": Last.at,
        "problem": Last.problem,
        "asking": Last.asking,
    }


def sign_in(email, password):
    key = mw.col.sync_login(username=email, password=password, endpoint=on_main(mw.pm.custom_sync_url)).hkey

    def store():
        # The address AnkiWeb gave to whoever was signed in before.
        mw.pm.set_current_sync_url(None)
        mw.pm.set_sync_key(key)
        mw.pm.set_sync_username(email)
        mw.pm.save()
        sync_starts()
        sync_soon()

    on_main(store)


def sign_out():
    mw.pm.clear_sync_auth()
    mw.pm.save()
    sync_starts()


def freshen():
    if not Last.answered and time.monotonic() - Last.begun > FRESH:
        sync_soon()


def collection():
    if not mw.col:
        # For the moment it takes to put another collection in its place.
        raise LookupError("Anki is syncing. Try again in a moment.")
    return mw.col


def one_step(request):
    step = study(collection(), request)
    if step["counted"] or request.get("undo"):
        Last.answered = time.monotonic()
    return step


def begin_more(request):
    tags = [[str(request[key])] if request.get(key) else [] for key in ("tag", "without")]
    deck = begin(collection(), int(request["deck"]), str(request["way"]), int(request.get("amount") or 0), *tags)
    # The answers that follow go in the same sync.
    Last.answered = time.monotonic()
    return str(deck)


def picture_or_sound(name):
    """Where a file of the cards is, if it is one of theirs."""
    folder = Path(mw.pm.profileFolder(create=False), "collection.media")
    file = folder / name
    return file if file.parent == folder and file.is_file() else None


def answer(request):
    action = request.get("action")
    try:
        if action == "study":
            return {"zuke": 1, "study": on_main(lambda: one_step(request))}
        if action == "more":
            return {"zuke": 1, "more": on_main(lambda: more(collection(), int(request["deck"])))}
        if action == "begin":
            return {"zuke": 1, "deck": on_main(lambda: begin_more(request))}
        if action == "decks":
            # Before the sync, which would keep them waiting. Zuke asks again once it is over.
            found = on_main(lambda: decks(mw.col) if mw.col else [])
            on_main(freshen)
            return {**on_main(status), "decks": found}
        if action == "signIn":
            sign_in(str(request["email"]).strip(), str(request["password"]))
        elif action == "signOut":
            on_main(sign_out)
        elif action in ("sync", "keepAnkiWeb", "keepHere"):
            Last.keep = {"keepAnkiWeb": "ankiweb", "keepHere": "here"}.get(action)
            on_main(sync_soon)
    except Exception as err:
        return {**on_main(status), "error": {"kind": kind(err), "text": str(err)}}
    return on_main(status)


class Handler(BaseHTTPRequestHandler):
    timeout = 10

    def do_POST(self):
        # Browsers name the page a request comes from, and no page has any business here.
        if self.headers.get("Origin"):
            return self.reply(403, {})
        try:
            size = int(self.headers.get("Content-Length") or 0)
            request = dict(json.loads(self.rfile.read(size))) if 0 < size <= MAX_BYTES else {}
        except (ValueError, TypeError):
            request = {}
        wanted = beside()["apiKey"]
        if wanted and not request:
            # Zuke says hello before it hands over the key.
            return self.reply(200, {"zuke": 1})
        if wanted and not compare_digest(str(request.get("key")).encode(), wanted.encode()):
            return self.reply(401, {})
        if request.get("action") == "media":
            return self.send_file(picture_or_sound(str(request.get("name"))), request.get("had"))
        self.reply(200, answer(request))

    def send_file(self, file, had):
        if not file:
            return self.reply(404, {})
        about = file.stat()
        version = f'"{about.st_mtime_ns:x}-{about.st_size:x}"'
        if had == version:
            self.send_response(304)
            return self.end_headers()
        self.send_response(200)
        self.send_header("Content-Length", str(about.st_size))
        self.send_header("ETag", version)
        self.end_headers()
        with file.open("rb") as content:
            # Not a byte more than announced, should it grow meanwhile.
            self.wfile.write(content.read(about.st_size))

    def reply(self, code, value):
        body = json.dumps(value).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


def beside():
    """AnkiConnect's settings, which hold for this too."""
    config = mw.addonManager.getConfig("2055492159") or {}
    return {"address": config.get("webBindAddress") or "127.0.0.1", "port": int(config.get("webBindPort") or 8765) + 1, "apiKey": config.get("apiKey")}


def say_no():
    """Closes dialogs that nobody can see, since one that waits for an answer holds up what is behind it."""
    for dialog in QApplication.topLevelWidgets():
        if not isinstance(dialog, QDialog) or isinstance(dialog, ProgressDialog) or not dialog.isVisible():
            continue
        button = None
        if isinstance(dialog, QMessageBox):
            print("Closed a dialog:", dialog.text())
            no = [b for b in dialog.buttons() if dialog.buttonRole(b) in (QMessageBox.ButtonRole.RejectRole, QMessageBox.ButtonRole.NoRole)]
            button = no[0] if no else dialog.defaultButton()
        else:
            print("Closed a window:", dialog.windowTitle())
        # Whoever asked hears of a click, but not of a dialog that just goes away.
        button.click() if button else dialog.reject()


def start():
    gui_hooks.profile_did_open.remove(start)
    if QApplication.platformName() == "offscreen":
        # New versions come with a new image.
        mw.pm.set_update_check(False)
        mw.pm.set_check_for_addon_updates(False)
        mw.pm.set_custom_sync_url(os.environ.get("ANKI_SYNC_URL") or None)
        mw.progress.timer(3000, say_no, True, False, parent=mw)
    gui_hooks.sync_will_start.append(sync_starts)
    gui_hooks.sync_did_finish.append(sync_ended)
    mw.progress.timer(LOOK_SECONDS * 1000, sync_when_due, True, parent=mw)
    at = beside()
    server = ThreadingHTTPServer((at["address"], at["port"]), Handler)
    server.daemon_threads = True
    Thread(target=server.serve_forever, daemon=True).start()


gui_hooks.profile_did_open.append(start)
