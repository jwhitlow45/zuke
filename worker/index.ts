import { backUpWhenDue, WORKER } from "../lib/backup";
import { clearUploads } from "../lib/bookFiles";
import { lookAtNextDecks, workOnCards } from "../lib/cardRecordings";
import { audioOf, fetchNextClip, forgetClips } from "../lib/clips";
import { appSecret } from "../lib/crypto";
import { forgetTranscripts } from "../lib/connections";
import { pool, query, ready } from "../lib/db";
import { findNextUndecided } from "../lib/deckQuestions";
import { dictionaryOutdated, dictionaryReady, loadDictionary } from "../lib/dictionary";
import { updateNextDictionary } from "../lib/dictionaryUpdates";
import { forgetFailed, importNext } from "../lib/importQueue";
import { hasDictionary } from "../lib/languages";
import { readNextLearned } from "../lib/learned";
import { NAMES, loadNames, namesOutdated } from "../lib/names";
import { explainError } from "../lib/net";
import { findNextRecording } from "../lib/recordings";
import { lookForRelease } from "../lib/releases";
import { forgetVocabularies, prepareNextVocabulary } from "../lib/vocabulary";
import { fetchNextWanted, forgetWanted, wantWatched } from "../lib/wanted";
import { sendWordsNow } from "../lib/words";
import { forgetOld } from "../lib/youtubeAnswers";
import { log } from "./log";
import { finishAbandoned, pollDue } from "./polling";

/**
 * The background half of Zuke: polls every connection, works through imports,
 * and cleans up. Separate from the web server so tracking does not depend on
 * anyone having the site open, or on Next's request lifecycle.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let stopping = false;
// Restoring a backup ends the connections of this name. The worker then stops, and starts again with what was restored.
process.env.PGAPPNAME = WORKER;

/** Gives the sound of a sentence from YouTube to the words that waited for it, and sends their cards. */
async function fetchClip() {
  const words = await fetchNextClip();
  for (const { id } of words) await audioOf(id);
  for (const userId of new Set(words.map((w) => w.user_id))) await sendWordsNow(userId);
}

async function cleanUp() {
  await query("DELETE FROM entries WHERE status = 'skipped' AND COALESCE(skipped_at, created_at) < now() - interval '14 days'");
  await query("DELETE FROM deleted_viewings WHERE deleted_at < now() - interval '7 days'");
  await query("DELETE FROM sessions WHERE expires_at < now()");
  await query("DELETE FROM invites WHERE expires_at < now()");
  await query("DELETE FROM login_failures WHERE failed_at < now() - interval '1 day'");
  await forgetFailed();
  // One can still be on its way as its connection is removed.
  await forgetTranscripts();
  await forgetVocabularies();
  await forgetWanted();
  // Somebody may have shared the words by now.
  await query("DELETE FROM missing_lyrics WHERE asked_at < now() - interval '30 days'");
  await forgetClips();
  await forgetOld();
  await clearUploads();
}

const dictionaryRetryAt = new Map<string, number>();

/** Fetches a dictionary for each language somebody studies, one at a time, and newer versions of those that are there. */
async function ensureDictionaries() {
  if (process.env.DICTIONARY === "off") return;
  const wanted = await query<{ language: string }>("SELECT DISTINCT language FROM user_languages");
  for (const { language } of wanted) {
    if (!hasDictionary(language) || Date.now() < (dictionaryRetryAt.get(language) ?? 0) || ((await dictionaryReady(language)) && !(await dictionaryOutdated(language)))) continue;
    // Set before trying, so a failure does not download it all again every minute.
    dictionaryRetryAt.set(language, Date.now() + 3600_000);
    await loadDictionary(language, log);
  }
  // Last, since words are looked up without them too.
  if (wanted.some((w) => w.language === "ja") && Date.now() >= (dictionaryRetryAt.get(NAMES) ?? 0) && (await namesOutdated())) {
    dictionaryRetryAt.set(NAMES, Date.now() + 3600_000);
    await loadNames(log);
  }
  await updateNextDictionary(log);
}

/** Runs a job forever, one run at a time. One job failing never stops the others. */
async function every(seconds: number, name: string, job: () => Promise<unknown>) {
  let lastError = "";
  while (!stopping) {
    try {
      await job();
      lastError = "";
    } catch (err) {
      const message = explainError(err);
      if (message !== lastError) log(`${name} failed: ${message}`);
      lastError = message;
    }
    await sleep(seconds * 1000);
  }
}

/** Leaves out a few runs after one that found nothing to do, where finding that out takes longer the more cards there are. */
function restful(job: () => Promise<boolean>): () => Promise<void> {
  let left = 0;
  return async () => {
    if (left > 0) left--;
    else if (!(await job())) left = 5;
  };
}

async function main() {
  appSecret();
  for (;;) {
    try {
      await ready();
      break;
    } catch (err) {
      log(`waiting for postgres: ${(err as Error).message}`);
      await sleep(3000);
    }
  }
  // Two workers would count every minute twice, so the second one waits here
  // until the first goes away.
  const lock = await pool().connect();
  await lock.query("SELECT pg_advisory_lock(7285002)");
  // Losing this connection loses the lock, so stop and let Docker or the desktop app start again.
  lock.on("error", () => process.exit(1));
  log("worker started");
  void every(5, "polling", pollDue);
  void every(60, "finishing viewings", finishAbandoned);
  // YouTube starts refusing clients that ask faster than this for long.
  void every(3, "importing", importNext);
  void every(2, "youtube audio", fetchClip);
  void every(3600, "clean up", cleanUp);
  void every(3600, "looking for a newer Zuke", lookForRelease);
  void every(20, "dictionary", ensureDictionaries);
  void every(600, "looking for missing transcripts", wantWatched);
  void every(15, "transcripts of watched videos", () => fetchNextWanted());
  void every(10, "words in transcripts and books", async () => { while (!stopping && (await prepareNextVocabulary())); });
  void every(60, "learned words", readNextLearned);
  void every(10, "looking for decks without a language", findNextUndecided);
  void every(5, "decks with voice recordings", lookAtNextDecks);
  void every(3, "voice recordings on cards", restful(workOnCards));
  void every(2, "looking for voice recordings", restful(findNextRecording));
  void every(60, "backup", () => backUpWhenDue());
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    stopping = true;
    // Playback in progress is already in the database, so there is nothing to flush.
    process.exit(0);
  });
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
