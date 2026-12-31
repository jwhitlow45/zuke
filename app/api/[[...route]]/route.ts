import { Readable } from "node:stream";
import { after, NextResponse, type NextRequest } from "next/server";
import { ankiBeside, ankiServer, changeAnkiServer } from "@/lib/ankiServer";
import * as auth from "@/lib/auth";
import { iconPng } from "@/components/vesselIcon";
import { addBackup, backUp, fileName, openBackup, restoreBackup } from "@/lib/backup";
import { addText, openPicture, receiveBook, removeFiles, unpackBook } from "@/lib/bookFiles";
import { booksOf, deleteBook, openChapter, placeIn, printedIn, recordReading, setBookLanguage } from "@/lib/books";
import { recordBrowsing } from "@/lib/browser";
import { removeVoices, setVoices, voiceStateFor } from "@/lib/cardRecordings";
import { setDeckAudio, setDeckAccents, setDeckKana, setDeckPlay } from "@/lib/deckAudio";
import { ankiFile } from "@/lib/cards";
import { readBar } from "@/lib/bar";
import { isRange } from "@/lib/categories";
import { beginSignIn, createConnection, deleteConnection, finishSignIn, forgetTranscripts, listConnections, testConnection, updateConnection } from "@/lib/connections";
import { DatabaseUnavailable, one, query, ready, transaction } from "@/lib/db";
import { createDeck, listDecks, removeDeck, renameDeck, wordDeckChoices } from "@/lib/decks";
import { proofOf } from "@/lib/crypto";
import { isDesktop } from "@/lib/desktop";
import { dictionaryReady, lookupAt } from "@/lib/dictionary";
import { deleteEntry, fillSubtitles, insertEntry, InvalidInput, languageContext, parseEntry, withoutExported, withoutHeard, withoutSeen, type NewEntry } from "@/lib/entries";
import { EXTENSION_TOKEN, firefoxId, packExtension, type Recipient } from "@/lib/extension";
import { duration } from "@/lib/format";
import { deleteGoal, goalsFor, saveGoal } from "@/lib/goals";
import { logAgain } from "@/lib/history";
import { isDay } from "@/lib/historyFilter";
import { readNetflixCsv, readSpotify, readTakeout, readZukeCsv, toCsv, unpack } from "@/lib/imports";
import { mediaItem } from "@/lib/items";
import { hasDictionary, languageName, normalizeLanguage } from "@/lib/languages";
import { LAYOUT_NAMES, setLayout } from "@/lib/layouts";
import { easiest, lastWatched } from "@/lib/libraryPage";
import { explainError } from "@/lib/net";
import { lookupLink } from "@/lib/links";
import { isOwnAddress } from "@/lib/ownAddress";
import { applySubtitles, browse, joinStream, mediaTranscript, newest, picture, resetSubtitles, shiftSubtitles, startStream, streamPart, subtitleChoices, viewing } from "@/lib/media";
import { menuCounts } from "@/lib/menu";
import { placeOf, type Origin } from "@/lib/places";
import { aboutVideo, recordWatching } from "@/lib/player";
import { isAnkiAction } from "@/lib/sources/ankiServer";
import { changeRule, changeSubtitleRule, resolve } from "@/lib/review";
import { dismissRelease } from "@/lib/releases";
import { clearSessionCookie, clientInfo, currentUser, lookNow, rememberLook, rememberVessel, safeReturn, sessionToken, setSessionCookie, setSsoCookie, takeSsoCookie } from "@/lib/session";
import { finishSso, linkIdentity, readFlow, signInWithIdentity, SsoFailed, ssoConfig, startSso, unlinkIdentity } from "@/lib/sso";
import { isLook } from "@/lib/themes";
import { isVessel } from "@/lib/vessels";
import { PLAYED, seriesUsed, setCounting } from "@/lib/stats";
import { askDueSoon, dueDecks } from "@/lib/dueCounts";
import { listCards, moreCards, openCard, readSearch, removeCard, suspendCard } from "@/lib/deckCards";
import { studyBegin, studyDue, studyFile, studyMore, studyOver, studyAccents, studyTurn } from "@/lib/study";
import { isTimezone, zonedTime } from "@/lib/time";
import { furiganaOf } from "@/lib/furigana";
import { whereSaid } from "@/lib/said";
import { savedBesides } from "@/lib/savedPlaces";
import { isKept, save, unsave } from "@/lib/saved";
import { addTo, createPlaylist, deletePlaylist, findToAdd, lookInside, openPlaylist, orderPlaylist, renamePlaylist, takeFrom, whereIs } from "@/lib/playlists";
import { sayKnown, vocabulary } from "@/lib/vocabulary";
import { sharesOf } from "@/lib/wanted";
import { jump, pasteLyrics, resetLyrics, shiftLyrics, songLyrics, songNow, songPlaying, videoTranscript, type Sung } from "@/lib/songs";
import { AudioPending, audioOf, audioReply, canCut } from "@/lib/clips";
import { formHtml, formsOf } from "@/lib/wordForm";
import { chooseAudio, highlightWord, knownWords, listWords, removeWord, saveWord, sendWordsNow, wantsAudio } from "@/lib/words";
import { version } from "@/lib/version";
import { fromPage, settleSound, wordCard } from "@/lib/wordCard";
import { lookupPlaylist, videoUrl } from "@/lib/youtube";
import { PLAYLIST_ID, VIDEO_ID } from "@/lib/youtubeIds";
import { prepareSound, soundPiece, soundPlaylist, youtubeBackground } from "@/lib/youtubeSound";

/** Every API route. Each handler validates through lib/, so pages and scripts meet the same rules. */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ route?: string[] }> };
type Body = Record<string, unknown>;

const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const download = (name: string, type: string, body: string) =>
  new Response(body, { headers: { "Content-Type": `${type}; charset=utf-8`, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
const notFound = () => fail("Not found.", 404);
const ok = () => json({ ok: true });
/** The browser also lets go of every file it keeps of Zuke. */
const emptied = () => NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store", "Clear-Site-Data": '"cache"' } });

const MAX_JSON = 1024 * 1024;
const MAX_IMPORT = 200 * 1024 * 1024;
const MAX_SUBTITLES = 5 * 1024 * 1024;
const MAX_MOKURO = 30 * 1024 * 1024;

async function readBytes(req: NextRequest, max: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (req.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > max) throw new InvalidInput("That is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const readText = async (req: NextRequest, max: number) => (await readBytes(req, max)).toString("utf8");

async function readBody(req: NextRequest): Promise<Body> {
  const text = await readText(req, MAX_JSON);
  if (!text) return {};
  try {
    // Postgres cannot hold this character, and nobody types it.
    const body: unknown = JSON.parse(text, text.includes("\\u0000") ? (_, value: unknown) => (typeof value === "string" ? value.replaceAll("\0", "") : value) : undefined);
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Body;
  } catch {
    // Falls through to the same answer.
  }
  throw new InvalidInput("The request was not valid JSON.");
}

/** Another site failing is news for the person who asked, not a fault of this server. */
const fromOutside = <T>(work: Promise<T>): Promise<T> =>
  work.catch((err: unknown) => {
    throw err instanceof InvalidInput || err instanceof DatabaseUnavailable ? err : new InvalidInput(explainError(err));
  });

/**
 * Refuses writes that another website started. SameSite cookies stop most of
 * these already, but a sibling subdomain counts as the same site and would get
 * through.
 */
function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin || !URL.canParse(origin)) return false;
  const hosts = [req.headers.get("host"), req.headers.get("x-forwarded-host")];
  if (process.env.APP_URL && URL.canParse(process.env.APP_URL)) hosts.push(new URL(process.env.APP_URL).host);
  return hosts.includes(new URL(origin).host);
}

async function handle(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof InvalidInput) return fail(err.message);
    if (err instanceof auth.TooManyAttempts) return fail(err.message, 429);
    if (err instanceof DatabaseUnavailable) return fail("The database is not reachable.", 503);
    console.error(err);
    return fail("Something went wrong on the server.", 500);
  }
}

// ------------------------------------------------------------ before sign in

async function publicPost(path: string, req: NextRequest): Promise<Response | null> {
  const client = await clientInfo();
  switch (path) {
    case "login": {
      const body = await readBody(req);
      const { token, needsCode } = await auth.signIn(String(body.username ?? ""), String(body.password ?? ""), client);
      await setSessionCookie(token);
      return json({ needsCode });
    }
    case "login/code": {
      const body = await readBody(req);
      const pending = await sessionToken();
      if (!pending) throw new InvalidInput("That took too long. Sign in again.");
      await setSessionCookie(await auth.submitCode(pending, String(body.code ?? "").slice(0, 40), client.userAgent));
      return ok();
    }
    case "signup": {
      const origin = req.headers.get("origin")!;
      if (!isOwnAddress(origin) && !(await auth.hasUsers())) throw new InvalidInput(`The first account can only be created at an address Zuke knows. Set APP_URL in .env to ${new URL(origin).origin}, run docker compose up -d, and try again.`);
      const id = await auth.createAccount(await readBody(req));
      await setSessionCookie(await auth.startVerifiedSession(id, client.userAgent));
      return ok();
    }
    case "reset-password": {
      const body = await readBody(req);
      await auth.resetPassword(String(body.token ?? ""), String(body.password ?? ""));
      return ok();
    }
    default:
      return null;
  }
}

// ----------------------------------------------------------------- signed in

const bulkInsert = (userId: string, entries: Parameters<typeof insertEntry>[2][]) =>
  transaction(async (db) => {
    let added = 0;
    for (const entry of entries) if (await insertEntry(db, userId, entry)) added++;
    return added;
  });

const queueVideos = async (userId: string, items: { url: string; title: string; occurred_at: Date }[]) => {
  const [urls, titles, times] = [items.map((i) => i.url), items.map((i) => i.title), items.map((i) => i.occurred_at)];
  // Importing the file again is how somebody asks for another try at what failed, which stays listed for a week.
  const again = await query(
    `UPDATE import_items SET error = NULL, attempts = 0, retry_at = now()
     WHERE user_id = $1 AND error IS NOT NULL AND (url, occurred_at) IN (SELECT * FROM unnest($2::text[], $3::timestamptz[])) RETURNING id`,
    [userId, urls, times],
  );
  const added = await query(
    `INSERT INTO import_items (user_id, url, title, occurred_at)
     SELECT $1, * FROM unnest($2::text[], $3::text[], $4::timestamptz[]) ON CONFLICT DO NOTHING RETURNING id`,
    [userId, urls, titles, times],
  );
  return again.length + added.length;
};

/** The start of the day they chose, by their own clock. */
function sinceDate(req: NextRequest, user: auth.User): Date {
  const day = req.nextUrl.searchParams.get("since");
  if (!day) return new Date(0);
  if (!isDay(day)) throw new InvalidInput("That start date could not be read.");
  return zonedTime(day, user.day_start_hour, 0, user.timezone);
}

const exported = async (req: NextRequest, wanted: RegExp, name: string) => unpack(await readBytes(req, MAX_IMPORT), wanted, name);

async function runImport(kind: string | undefined, req: NextRequest, user: auth.User): Promise<Response> {
  const targets = user.languages.map((l) => l.language);
  switch (kind) {
    case "csv":
      return json({ added: await bulkInsert(user.id, await fillSubtitles(user.id, await withoutExported(user.id, readZukeCsv((await exported(req, /\.csv$/i, "CSV file"))[0]!, targets, user.timezone)))) });
    case "netflix": {
      const profile = req.nextUrl.searchParams.get("profile");
      const { rules, subtitles } = await languageContext(user.id, null);
      const { entries, profiles } = readNetflixCsv((await exported(req, /ViewingActivity\.csv$/i, "ViewingActivity.csv"))[0]!, profile, sinceDate(req, user), targets, rules, subtitles);
      // A household shares one file, so ask rather than import everyone's viewing.
      if (!profile && profiles.length > 1) return json({ profiles });
      return json({ added: await bulkInsert(user.id, await withoutSeen(user.id, entries)), review: entries.some((e) => e.status === "review") });
    }
    case "takeout":
      return json({ queued: await queueVideos(user.id, readTakeout((await exported(req, /watch-history\.json$/i, "watch-history.json"))[0]!, sinceDate(req, user))) });
    case "spotify": {
      const texts = await exported(req, /Streaming_?History[^/]*\.json$/i, "streaming history");
      const { rules } = await languageContext(user.id, null);
      const entries = readSpotify(texts, { since: sinceDate(req, user), songs: req.nextUrl.searchParams.has("songs"), targets, rules, timezone: user.timezone, dayStartHour: user.day_start_hour });
      return json({ added: await bulkInsert(user.id, await withoutHeard(user, entries)), review: entries.some((e) => e.status === "review") });
    }
    case "playlist": {
      const body = await readBody(req);
      const id = String(body.playlist ?? "");
      if (!PLAYLIST_ID.test(id)) throw new InvalidInput("That is not a playlist.");
      const list = await fromOutside(lookupPlaylist(id));
      const now = new Date();
      return json({ queued: await queueVideos(user.id, list.videos.map((v) => ({ url: videoUrl(v.id), title: v.title, occurred_at: now }))) });
    }
    default:
      return notFound();
  }
}

/** The address people open Zuke at, which is not always the one it listens on. */
function publicOrigin(req: NextRequest): string {
  if (process.env.APP_URL && URL.canParse(process.env.APP_URL)) return new URL(process.env.APP_URL).origin;
  // Checked against the host by sameOrigin() for every write.
  const origin = new URL(req.headers.get("origin")!);
  // Spotify accepts plain http only for this spelling of the same machine.
  if (origin.hostname === "localhost") origin.hostname = "127.0.0.1";
  return origin.origin;
}

function requireAdmin(user: auth.User) {
  if (!user.is_admin) throw new InvalidInput("Only an admin can do that.");
}

async function privatePost(route: string[], req: NextRequest, user: auth.User): Promise<Response> {
  const [area, id, action] = route;
  if (area === "import") return runImport(id, req, user);
  if (area === "transcript") return changeTranscript(id, req, user);
  if (area === "backups") return changeBackups(id, action, req, user);
  if (area === "books") return changeBooks(id, action, req, user);
  const body = await readBody(req);
  const token = (await sessionToken())!;
  switch (area) {
    case "logout":
      await auth.signOut(token);
      await clearSessionCookie();
      // Pictures of books, cards, and videos are kept for days, and their addresses would go on showing them to whoever uses the browser next.
      return emptied();
    case "reload":
      return emptied();
    case "entries": {
      if (id) return action === "again" && (await logAgain(user.id, id)) ? json({}, 201) : notFound();
      const [entry] = await fillSubtitles(user.id, [parseEntry(body, user.languages.map((l) => l.language))]) as [NewEntry];
      // The form names itself, so sending it again after a lost answer does not log it twice.
      const form = typeof body.form === "string" && /^[a-z0-9-]{8,64}$/i.test(body.form) ? `form:${body.form}` : null;
      return json({ id: await transaction((db) => insertEntry(db, user.id, { ...entry, external_id: form })) }, 201);
    }
    case "link":
      return json(await fromOutside(lookupLink(String(body.url ?? "").slice(0, 4000))));
    case "review":
      return json({ updated: await resolve(user.id, body) });
    case "watch":
      return json(await fromOutside(recordWatching(user, body)));
    case "youtube":
      if (action !== "left" || !VIDEO_ID.test(id ?? "") || !youtubeBackground()) return notFound();
      console.log(`YouTube video ${id} left a phone's screen, in milliseconds: ${String(body.steps ?? "").replace(/[^\w ,.:-]/g, "").slice(0, 3000)}`);
      return ok();
    case "song":
      if (id !== "jump") return notFound();
      await fromOutside(jump(user.id, body.to));
      return ok();
    case "saved":
      await save(user.id, body);
      return ok();
    case "goals": {
      const saved = await saveGoal(user, id ?? null, body);
      return saved ? json({ id: saved }) : notFound();
    }
    case "playlists":
      if (!id) return json(await createPlaylist(user.id, body));
      await addTo(user.id, id, body);
      return ok();
    case "shares":
      return json({ shares: await sharesOf(user, body.videos, body.soon) });
    case "vocabulary":
      await sayKnown(user.id, id ?? "", body.known === true);
      return ok();
    case "furigana": {
      const lines = Array.isArray(body.lines) ? body.lines.slice(0, 5000).map((l) => String(l).slice(0, 500)) : [];
      return json({ rubies: await furiganaOf(lines, body.book ? await printedIn(user.id, String(body.book), Number(body.chapter)) : []) });
    }
    case "words": {
      if (action === "highlight") return (await highlightWord(user.id, id ?? "", body.on === true)) ? ok() : notFound();
      const cut = async (word: string) => { if (await wantsAudio(word)) await audioOf(word).catch((err: unknown) => { if (!(err instanceof AudioPending)) throw err; }); };
      if (action === "audio") {
        if (!id || !(await chooseAudio(user.id, id, body.on === true))) return notFound();
        after(async () => { await cut(id); await sendWordsNow(user.id); });
        return ok();
      }
      const saved = await saveWord(user.id, fromPage(body));
      // First, since not every app that takes the word asks for it, and the list of saved words plays it too.
      after(async () => {
        await settleSound(saved, body);
        await cut(saved);
        await sendWordsNow(user.id);
      });
      return json({ id: saved, audio: canCut(body.heard_at) }, 201);
    }
    case "decks": {
      const work = { create: createDeck, rename: renameDeck, remove: removeDeck, audio: setDeckAudio, play: setDeckPlay, kana: setDeckKana, accents: setDeckAccents, voices: setVoices, "remove-voices": removeVoices }[action ?? ""];
      if (!id || !work) return notFound();
      await fromOutside(work(user, id, body));
      return ok();
    }
    case "study":
      if (!id) return notFound();
      if (action === "begin") return json(await studyBegin(user.id, id, body));
      if (action === "suspend" || action === "remove") {
        const card = String(body.card ?? "");
        await (action === "suspend" ? suspendCard(user, id, card, body.on === true) : removeCard(user, id, card));
        // A word that went with its card can have others, in other apps.
        if (action === "remove") after(() => sendWordsNow(user.id));
        return ok();
      }
      if (action !== "over") {
        // Along with asking for the card that is next then.
        if (body.suspend) await suspendCard(user, id, String((body.suspend as { card?: unknown }).card ?? ""), (body.suspend as { on?: unknown }).on === true);
        return json(await studyTurn(user, id, body));
      }
      await studyOver(user.id, id);
      return ok();
    case "anki":
      if (!isAnkiAction(id)) return notFound();
      return json({ server: await fromOutside(changeAnkiServer(user, id, body)) });
    case "connections":
      if (id === "test") return json(await testConnection(user, body));
      if (id === "sign-in") return json(await beginSignIn(user, body, publicOrigin(req)));
      return json({ id: await createConnection(user, body) }, 201);
    case "settings": {
      // Each part can be sent alone, since each has a screen of its own.
      if (body.languages !== undefined) await auth.setLanguages(user.id, auth.parseLanguages(body.languages));
      if (body.changes !== undefined) await auth.changeLanguages(user.id, body.changes);
      if (body.counting !== undefined) await setCounting(user.id, body.counting);
      if (typeof body.show_uncounted === "boolean") await query("UPDATE users SET show_uncounted = $2 WHERE id = $1", [user.id, body.show_uncounted]);
      if (typeof body.count_english_subtitles === "boolean") await query("UPDATE users SET count_english_subtitles = $2 WHERE id = $1", [user.id, body.count_english_subtitles]);
      if (typeof body.ask_subtitles === "boolean") await query("UPDATE users SET ask_subtitles = $2 WHERE id = $1", [user.id, body.ask_subtitles]);
      for (const page of LAYOUT_NAMES) if (body[page] !== undefined) await setLayout(user.id, page, body[page]);
      if (body.bar !== undefined) {
        const bar = readBar(body.bar);
        if (!bar) throw new InvalidInput("Choose from what is in Settings.");
        await query("UPDATE users SET bar = COALESCE(bar, '{}') || $2::jsonb WHERE id = $1", [user.id, JSON.stringify(bar)]);
        if (bar.order?.includes("cards")) await askDueSoon(user.id);
      }
      if (body.dismissed_release !== undefined) await dismissRelease(user, body.dismissed_release);
      if (typeof body.recaps === "boolean") await query("UPDATE users SET recaps = $2 WHERE id = $1", [user.id, body.recaps]);
      if (typeof body.highlight_everywhere === "boolean") await query("UPDATE users SET highlight_everywhere = $2 WHERE id = $1", [user.id, body.highlight_everywhere]);
      if (body.today_range !== undefined) {
        if (!isRange(body.today_range)) throw new InvalidInput("Choose 7, 30, or 90 days, or a year.");
        await query("UPDATE users SET today_range = $2 WHERE id = $1", [user.id, body.today_range]);
      }
      if (body.theme !== undefined || body.appearance !== undefined || body.graph_colors !== undefined || typeof body.same_theme === "boolean") {
        const look = { theme: body.theme ?? user.theme, appearance: body.appearance ?? user.appearance, graph_colors: body.graph_colors ?? user.graph_colors };
        if (!isLook(look)) throw new InvalidInput("Choose a theme from the list.");
        await auth.setLook(user.id, (await sessionToken())!, look, typeof body.same_theme === "boolean" ? body.same_theme : user.same_theme);
        await rememberLook(user.id, look);
      }
      if (body.timezone !== undefined || body.day_start_hour !== undefined) {
        const hour = Number(body.day_start_hour);
        if (!isTimezone(body.timezone)) throw new InvalidInput("Choose a time zone.");
        if (!Number.isInteger(hour) || hour < 0 || hour > 12) throw new InvalidInput("The day can start between midnight and noon.");
        await query("UPDATE users SET timezone = $2, day_start_hour = $3 WHERE id = $1", [user.id, body.timezone, hour]);
      }
      return ok();
    }
    case "vessel":
      if (!isVessel(body.vessel)) throw new InvalidInput("Choose one from the list.");
      await query("UPDATE users SET vessel = $2 WHERE id = $1", [user.id, body.vessel]);
      await rememberVessel(body.vessel);
      return ok();
    case "welcome":
      if (user.languages.length === 0) throw new InvalidInput("Choose at least one language.");
      await query("UPDATE users SET onboarded_at = now() WHERE id = $1", [user.id]);
      return ok();
    case "password":
      await auth.changePassword(user.id, body.current, body.next, token);
      return ok();
    case "mfa":
      if (id === "start") return json(await auth.beginMfa(user));
      if (id === "finish") return json({ codes: await auth.finishMfa(user, String(body.code ?? "").slice(0, 10), token) });
      if (id === "disable") {
        await auth.confirmPassword(user.id, body.password);
        await auth.disableMfa(user.id);
        return ok();
      }
      return notFound();
    case "sso": {
      const sso = ssoConfig();
      if (!sso) return notFound();
      if (id === "link") {
        const { url, cookie } = await startSso({ kind: "link", userId: user.id }).catch((err: unknown) => {
          console.error("sso:", explainError(err));
          throw new InvalidInput(`${sso.name} did not answer. ${explainError(err)}`);
        });
        await setSsoCookie(cookie);
        return json({ url });
      }
      if (id === "unlink") {
        await unlinkIdentity(user.id, sso.issuer);
        return ok();
      }
      return notFound();
    }
    case "extension": {
      if (id && id !== "firefox" && id !== "token") return notFound();
      // Firefox asks for its token later, from this very page.
      const token = id === "firefox" ? null : await auth.createApiToken(user.id, EXTENSION_TOKEN);
      if (id === "token") return json({ token, vessel: user.vessel }, 201);
      const recipient: Recipient = token ? { browser: "chrome", origin: req.headers.get("origin")!, token } : { browser: "firefox", id: firefoxId(user.id) };
      // One signed file serves everybody, so the one for Firefox carries the icon everybody starts with.
      const vessel = token && isVessel(user.vessel) ? user.vessel : "jar";
      const zip = await packExtension(recipient, async (size) => Buffer.from(await (await iconPng(vessel, "tab", size)).arrayBuffer()));
      return new Response(new Uint8Array(zip), { headers: { "Content-Type": "application/zip", "Cache-Control": "no-store" } });
    }
    case "tokens": {
      const name = String(body.name ?? "").trim().slice(0, 80);
      if (!name) throw new InvalidInput("Give the token a name.");
      return json(await auth.addApiToken(user.id, name), 201);
    }
    case "invites":
      requireAdmin(user);
      return json({ token: await auth.createInvite(user.id, null) }, 201);
    case "users":
      requireAdmin(user);
      if (action !== "reset-link" || !(await one("SELECT 1 FROM users WHERE id::text = $1", [id]))) return notFound();
      return json({ token: await auth.createInvite(user.id, id!) }, 201);
    default:
      return notFound();
  }
}

/**
 * For work that can take minutes. A phone hangs up when it hears nothing for one,
 * and so do many proxies, so spaces go ahead of the answer, which JSON allows.
 * By then it is too late for a status, so a failure shows only in what it says.
 */
function slowly(work: () => Promise<Response>): Response {
  const text = new TextEncoder();
  let beat: NodeJS.Timeout;
  const body = new ReadableStream({
    async start(out) {
      beat = setInterval(() => out.enqueue(text.encode(" ")), 5000);
      const answer = await handle(work);
      clearInterval(beat);
      // Nobody may be listening anymore. The work is done all the same.
      try { out.enqueue(text.encode(await answer.text())); out.close(); } catch {}
    },
    cancel: () => clearInterval(beat),
  });
  return new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}

/** `backups` makes one, `backups/file` takes one in, and `backups/<id>/restore` puts everything back to how it was in it. */
async function changeBackups(id: string | undefined, action: string | undefined, req: NextRequest, user: auth.User): Promise<Response> {
  requireAdmin(user);
  if (!id) return slowly(async () => { await backUp("manual"); return ok(); });
  if (id === "file" && !action) {
    await addBackup((req.body ?? []) as AsyncIterable<Uint8Array>);
    return ok();
  }
  const backup = action === "restore" ? await openBackup(id) : null;
  if (!backup) return notFound();
  await backup.file.close();
  const token = (await sessionToken())!;
  return slowly(async () => { await restoreBackup(id); return json({ signedIn: Boolean(await auth.userForSession(token)) }); });
}

/** `books` takes in the file of one, `books/<id>/text` the text of a manga, and `books/<id>/reading` what somebody read of it. */
async function changeBooks(id: string | undefined, action: string | undefined, req: NextRequest, user: auth.User): Promise<Response> {
  if (!id) {
    const name = (req.nextUrl.searchParams.get("name") ?? "").replace(/[\u0000-\u001f]/g, "").slice(0, 200);
    const received = await receiveBook((req.body ?? []) as AsyncIterable<Uint8Array>);
    return slowly(async () => json({ id: await unpackBook(user, received, name) }));
  }
  if (action === "text") {
    await addText(user.id, id, await readText(req, MAX_MOKURO));
    return ok();
  }
  return action === "reading" ? json(await recordReading(user, id, await readBody(req))) : notFound();
}

/** `transcript/file` carries a subtitle file as it is, and says what it is for in the address. With `s` or `v` it is about the lyrics of a song or of a video on YouTube. */
async function changeTranscript(what: string | undefined, req: NextRequest, user: auth.User): Promise<Response> {
  const search = req.nextUrl.searchParams;
  const body = what === "file" ? null : await readBody(req);
  const value = (key: string) => String((body ? body[key] : search.get(key)) ?? "");
  const language = normalizeLanguage(value("language"));
  if (!language) throw new InvalidInput("Choose a language.");
  const name = value("name").replace(/\0/g, "").slice(0, 200) || "Uploaded file";
  const sung: Sung | null = body?.s ? { song: value("s") } : body?.v ? { video: value("v") } : null;
  switch (what) {
    case "file":
      return json({ transcript: await fromOutside(applySubtitles(user, value("c"), value("id"), language, { name, bytes: await readBytes(req, MAX_SUBTITLES) })) });
    case "shared":
      return json({ transcript: await fromOutside(applySubtitles(user, value("c"), value("id"), language, { name, url: value("url") })) });
    case "paste":
      return sung ? json({ transcript: await pasteLyrics(user, sung, language, value("text")) }) : notFound();
    case "reset":
      if (sung) return json(await resetLyrics(user, sung, language));
      return json({ transcript: await fromOutside(resetSubtitles(user, value("c"), value("id"), language)) });
    case "shift":
      if (sung) await shiftLyrics(sung, language, Number(body!.shift));
      else await shiftSubtitles(user, value("c"), value("id"), language, Number(body!.shift));
      return ok();
    default:
      return notFound();
  }
}

// ------------------------------------------------------------ single sign-on

/** Pages are found at APP_URL, which behind a proxy is not the address a request arrives at. */
const pageAddress = (req: NextRequest, path: string) => new URL(path, process.env.APP_URL && URL.canParse(process.env.APP_URL) ? process.env.APP_URL : req.nextUrl.origin);

/**
 * The two stops of a sign-in at the identity provider: leaving for it, and coming
 * back. Each ends on a page rather than JSON, since the browser gets here by
 * following a link.
 */
async function ssoStep(step: "login" | "callback", req: NextRequest): Promise<Response> {
  const go = (path: string) => NextResponse.redirect(pageAddress(req, path), 303);
  if (!ssoConfig()) return notFound();
  if (step === "login") {
    try {
      const search = req.nextUrl.searchParams;
      const zone = search.get("tz");
      const { url, cookie } = await startSso({ kind: "signin", next: safeReturn(search.get("next") ?? undefined), timezone: isTimezone(zone) ? zone : undefined });
      await setSsoCookie(cookie);
      return NextResponse.redirect(url, 303);
    } catch (err) {
      console.error("sso:", explainError(err));
      return go("/login?sso=failed");
    }
  }
  const flow = readFlow(await takeSsoCookie());
  const back = flow?.kind === "link" ? "/settings/security" : "/login";
  try {
    const { purpose, identity } = await finishSso(flow, req.nextUrl.searchParams);
    if (purpose.kind === "link") {
      // Whoever started linking must still be the one signed in, or a link could land on another account.
      const user = await currentUser();
      if (!user || user.id !== purpose.userId) throw new SsoFailed("failed", "Linking began with another account, or it signed out.");
      return go(`${back}?sso=${await linkIdentity(user.id, identity)}`);
    }
    const token = await signInWithIdentity(identity, (await clientInfo()).userAgent, { create: ssoConfig()!.autoCreate, timezone: purpose.timezone });
    if (!token) return go("/login?sso=unknown");
    await setSessionCookie(token);
    return go(purpose.next);
  } catch (err) {
    console.error("sso:", explainError(err));
    return go(`${back}?sso=${err instanceof SsoFailed ? err.reason : "failed"}`);
  }
}

// -------------------------------------------------------------------- routes

/** Until a required second factor is set up, an account can do nothing else. */
const bearer = (req: NextRequest) => /^Bearer (zuke_\S+)$/.exec(req.headers.get("authorization") ?? "")?.[1];

/** What the key of the browser extension is for besides reporting: it looks words up, saves them, and takes one back. Every other key only logs, as a phone shortcut is told. */
const WITH_KEY = ["GET word-card", "GET word-decks", "POST words", "DELETE words"];

/** Whose key a request carries, where a key will do. It cannot come from another site by accident, as a cookie can. */
async function userByKey(req: NextRequest, [area]: string[]): Promise<auth.User | null> {
  const key = WITH_KEY.includes(`${req.method} ${area}`) ? bearer(req) : undefined;
  return key ? auth.userForApiToken(key, EXTENSION_TOKEN) : null;
}

const mayProceed = (user: auth.User, area: string | undefined) => !auth.needsMfaSetup(user) || area === "mfa" || area === "logout";

export async function POST(req: NextRequest, { params }: Context) {
  return handle(async () => {
    const route = (await params).route ?? [];
    await ready();

    // Scripts and phone shortcuts sign in with a token and have no cookie to steal.
    if (route[0] === "ingest" && (route.length === 1 || route.join("/") === "ingest/playback")) {
      const key = bearer(req);
      const user = key ? await auth.userForApiToken(key) : null;
      if (!user) return json({ error: "Missing or unknown API token.", message: "Not logged. Zuke does not know this shortcut's token. Make a new one in Settings." }, 401);
      try {
        const body = await readBody(req);
        return route[1] ? json({ ...(await recordBrowsing(user, body)), vessel: user.vessel }) : await ingest(body, user);
      } catch (err) {
        if (!(err instanceof InvalidInput)) throw err;
        // A phone shortcut shows `message` whatever happened, since it cannot easily tell a failure from a success.
        return json({ error: err.message, message: `Not logged. ${err.message}` }, 400);
      }
    }

    const byKey = await userByKey(req, route);
    if (!byKey && !sameOrigin(req)) return fail("This request came from another site.", 403);
    const open = byKey ? null : await publicPost(route.join("/"), req);
    if (open) return open;
    const user = byKey ?? (await currentUser());
    if (!user) return fail("Sign in first.", 401);
    if (!mayProceed(user, route[0])) return fail("Set up two-factor codes first.", 403);
    return privatePost(route, req, user);
  });
}

/** Logs a full entry, or just a link, in which case the link supplies the rest. */
async function ingest(body: Body, user: auth.User): Promise<Response> {
  const targets = user.languages.map((l) => l.language);
  let input = body;
  if (typeof body.url === "string" && (body.title === undefined || body.seconds === undefined)) {
    const info = await fromOutside(lookupLink(body.url));
    if (info.kind !== "single") throw new InvalidInput("That link covers more than one thing. Log it from the site instead.");
    if (info.language && !targets.includes(info.language) && body.language === undefined) throw new InvalidInput(`"${info.title}" is in ${languageName(info.language)}, which is not one of your languages.`);
    if (info.seconds === null && body.seconds === undefined) throw new InvalidInput(`"${info.title}" does not say how long it is. Send seconds too.`);
    input = {
      title: info.title, series: info.series, seconds: info.seconds, category: info.category, site: info.site, source: info.source, media_ref: info.mediaRef, estimated: body.seconds === undefined,
      ...body, url: info.url, language: body.language ?? info.language ?? undefined,
    };
  }
  const [entry] = await fillSubtitles(user.id, [parseEntry({ source: "api", ...input }, targets)]) as [NewEntry];
  const externalId = entry.external_id ? `api:${entry.external_id}` : null;
  const id = await transaction((db) => insertEntry(db, user.id, { ...entry, external_id: externalId }, "set"));
  return json({ id, title: entry.title, minutes: Math.round(entry.seconds / 60), language: entry.language, message: `Logged ${duration(entry.seconds)}: ${entry.title}` }, 201);
}

export async function GET(req: NextRequest, { params }: Context) {
  return handle(async () => {
    const route = (await params).route ?? [];
    if (route.join("/") === "health") {
      // Asks each time, because Postgres can also go away after the start.
      await query("SELECT 1");
      const question = isDesktop() && req.nextUrl.searchParams.get("prove");
      return json({ ok: true, version: await version(), ...(question && { proof: proofOf(question.slice(0, 100)) }) });
    }
    // Nobody is signed in yet on the way to the provider, nor on the way back.
    if (route[0] === "sso" && (route.join("/") === "sso/login" || route.join("/") === "sso/callback")) return ssoStep(route[1] as "login" | "callback", req);
    const user = (await userByKey(req, route)) ?? (await currentUser());
    if (!user) return fail("Sign in first.", 401);
    if (!mayProceed(user, route[0])) return fail("Set up two-factor codes first.", 403);
    const search = req.nextUrl.searchParams;
    switch (route[0]) {
      case "anki":
        return json(route[1] === "beside" ? await ankiBeside(user) : { server: await ankiServer(user, search.get("c")) });
      case "connections":
        return json(await listConnections(user.id));
      case "look":
        return json(await lookNow(user));
      case "decks":
        if (route[2] === "voices") return json({ voices: await voiceStateFor(user, route[1] ?? "") });
        return json({ decks: await fromOutside(listDecks(user, route[1] ?? "")), voices: await voiceStateFor(user, route[1] ?? "") });
      case "study":
        if (!route[1]) return notFound();
        if (!route[2]) return json(await studyDue(user.id, route[1]));
        if (route[2] === "cards") return json(search.has("ids") ? { cards: await moreCards(user, route[1], search.get("name") ?? "", search.get("ids")!.split(",")) } : await listCards(user, route[1], search.get("deck") ?? "", readSearch({ q: search.get("q"), show: search.get("show"), order: search.get("order") })));
        if (route[2] === "card") return json(await openCard(user, route[1], search.get("id") ?? ""));
        if (route[2] === "more") return json(await studyMore(user.id, route[1], search.get("deck") ?? ""));
        if (route[2] === "accents") return json(await studyAccents(user, route[1], search.get("language") ?? "", ...(["all", "made"].map((key) => (search.get(key) ?? "").split(",")) as [string[], string[]])));
        return (route[2] === "file" && (await studyFile(user.id, route[1], search.get("name") ?? "", req))) || notFound();
      case "menu":
        return json(await menuCounts(user));
      case "shortcuts":
        if (route[1] === "cards") return json(await dueDecks(user.id, 4));
        return route[1] === "library" ? json(await lastWatched(user.id, 3)) : notFound();
      case "series":
        return json(await seriesUsed(user.id));
      case "word-card": {
        const text = (key: string, max: number) => (search.get(key) ?? "").slice(0, max);
        return json(await wordCard(user.id, user.languages.map((l) => l.language), { text: text("text", 80), before: (search.get("before") ?? "").slice(-20), hint: normalizeLanguage(text("hint", 35)) }));
      }
      case "word-decks": {
        const language = normalizeLanguage(search.get("language"));
        if (!language) throw new InvalidInput("Choose a language.");
        return json(await wordDeckChoices(user.id, language));
      }
      case "lookup": {
        const language = normalizeLanguage(search.get("language"));
        if (!language || !hasDictionary(language)) throw new InvalidInput("There is no dictionary for that language.");
        if (!(await dictionaryReady(language))) return json({ ready: false, results: [] });
        return json({ ready: true, ...(await lookupAt((search.get("text") ?? "").slice(0, 80), (search.get("before") ?? "").slice(-20), language)) });
      }
      case "transcript": {
        const language = normalizeLanguage(search.get("language"));
        if (!language) throw new InvalidInput("Choose a language.");
        const connection = search.get("c");
        return json({ transcript: await fromOutside(connection ? mediaTranscript(user, connection, search.get("id") ?? "", language) : videoTranscript(search.get("video") ?? "", language, user.languages.map((l) => l.language))) });
      }
      case "vocabulary": {
        const connection = search.get("c"), book = search.get("book"), song = search.get("s");
        const text = book ? { book, chapter: Number(search.get("chapter")) || 0 } : song ? { song } : connection ? { connection, item: search.get("id") ?? "" } : { youtube: search.get("video") ?? "" };
        return json(route[1] === "saved" ? { places: await savedBesides(user.id, text) } : { words: await vocabulary(user.id, text) });
      }
      case "song":
        if (!route[1]) return json({ song: await songPlaying(user.id) });
        if (route[1] === "now") return json(await songNow(user.id));
        if (route[1] === "lyrics") return json(await fromOutside(songLyrics(user.id, search.get("s") ?? "")));
        return notFound();
      case "subtitles":
        return json({ choices: await fromOutside(subtitleChoices(user, search.get("c") ?? "", search.get("id") ?? "", normalizeLanguage(search.get("language")) ?? "")) });
      case "playlists":
        if (route[1] === "with") return json(await whereIs(user.id, search.get("item") ?? ""));
        if (route[1] === "find") return json(await fromOutside(findToAdd(user, (search.get("q") ?? "").trim().slice(0, 500))));
        if (route[1] === "inside") return json(await fromOutside(lookInside(user.id, search.get("item") ?? "")));
        return json(await fromOutside(openPlaylist(user.id, route[1] ?? "")));
      case "goals":
        return json({ pasts: (await goalsFor(user, null)).pasts });
      case "library":
        if (route[1] === "new") return json({ shelves: await newest(user.id) });
        if (route[1] === "easy") return json({ videos: await easiest(user) });
        return json({ shelves: await browse(user.id, (search.get("q") ?? "").trim().slice(0, 100)) });
      case "youtube": {
        const [, video = "", what, piece] = route, language = search.get("language") ?? "";
        if (what === "about") return json(await aboutVideo(user, video));
        if (what === "ready") return json(await fromOutside(prepareSound(video, language)));
        if (what === "sound.m3u8") return fromOutside(soundPlaylist(video, language, Number(search.get("from"))));
        if (what === "sound" && piece) return fromOutside(soundPiece(video, language, piece, req.signal));
        return notFound();
      }
      case "media": {
        const [, connection = "", what, ...rest] = route;
        if (what === "about") return json({ viewing: await fromOutside(viewing(user, connection, rest[0] ?? "")), kept: await isKept(user.id, mediaItem(connection, rest[0] ?? "")) });
        if (what === "image") return picture(user, connection, rest[0] ?? "", rest[1] ?? "", req);
        if (what === "play") return startStream(user, connection, rest[0] ?? "", search);
        if (what === "join") return joinStream(user, connection, search);
        // Taken from the address itself, because `route` has been decoded, and what is checked must be what is sent on.
        if (what === "hls") return streamPart(user, connection, req.nextUrl.pathname.slice(`/api/media/${connection}/hls`.length), req);
        return notFound();
      }
      case "spotify": {
        // Comes from Spotify's site, so any failure has to be shown on a page.
        const back = (problem?: string) => new Response(null, { status: 303, headers: { Location: `/sources${problem ? `?problem=${encodeURIComponent(problem)}` : ""}` } });
        const code = search.get("code");
        if (route[1] !== "callback") return notFound();
        if (!code) return back(search.get("error") === "access_denied" ? "Spotify access was not granted." : "Spotify did not finish the sign in.");
        try {
          await finishSignIn(user, search.get("state") ?? "", code);
          return back();
        } catch (err) {
          return back(explainError(err));
        }
      }
      case "words": {
        if (route[2] === "said") { const said = await whereSaid(user.id, route[1]!); return said ? json(said) : notFound(); }
        if (route[2] === "audio") return (await audioReply(user.id, route[1]!, req.headers.get("range"))) ?? notFound();
        const language = normalizeLanguage(search.get("language"));
        if (!language) throw new InvalidInput("Choose a language.");
        const [words, settings] = await Promise.all([knownWords(user.id, language), one<{ everywhere: boolean }>("SELECT highlight_everywhere AS everywhere FROM users WHERE id = $1", [user.id])]);
        return json({ words, everywhere: settings!.everywhere });
      }
      case "books": {
        const [, id = "", what, number = ""] = route;
        const found = what === "chapters" ? await openChapter(user.id, id, Number(number)) : what === "place" ? await placeIn(user.id, id) : null;
        if (found) return json(found);
        const shown = what === "pictures" && /^\d{1,4}$/.test(number) && (await placeIn(user.id, id)) ? await openPicture(id, Number(number)) : null;
        // The same address is always the same picture.
        return shown ? new Response(new Uint8Array(shown.bytes), { headers: { "Content-Type": shown.type, "Cache-Control": "private, max-age=2592000, immutable", "X-Content-Type-Options": "nosniff" } }) : notFound();
      }
      case "backups": {
        requireAdmin(user);
        const backup = await openBackup(route[1] ?? "");
        if (!backup) return notFound();
        const headers = { "Content-Type": "application/octet-stream", "Content-Length": String(backup.size), "Content-Disposition": `attachment; filename="${fileName(route[1]!)}"`, "Cache-Control": "no-store" };
        return new Response(Readable.toWeb(backup.file.createReadStream()) as ReadableStream, { headers });
      }
      case "words.csv": {
        const words = await listWords(user.id, 100_000);
        const header = ["word", "reading", "meaning", "sentence", "language", "source", "url", "image", "saved"];
        return download("zuke-words.csv", "text/csv", toCsv(header, words.map((w) => [w.word, w.reading, w.meaning, w.sentence, w.language, w.title, w.url, w.image_url, w.created_at])));
      }
      case "words.txt": {
        const words = await listWords(user.id, 100_000), forms = await formsOf(words);
        return download("zuke-anki.txt", "text/plain", ankiFile(words, (w) => { const form = forms.get(w.id); return form ? formHtml(form) : ""; }));
      }
      case "export.csv": {
        const rows = await query<Record<string, unknown> & Origin>(
          `SELECT occurred_at, title, round(seconds / 60.0, 2)::text AS minutes, category, language, series, url, subtitle_language, notes, source, units, unit_name, site, library, ${PLAYED} AS played
           FROM entries WHERE user_id = $1 AND status = 'logged' ORDER BY occurred_at`,
          [user.id],
        );
        const header = ["date", "title", "minutes", "category", "language", "series", "url", "subtitles", "notes", "source", "units", "unit_name", "site"];
        return download("zuke.csv", "text/csv", toCsv(header, rows.map(({ library, played, ...r }) => Object.values({ ...r, site: placeOf({ ...r, library, played }).site }))));
      }
      default:
        return notFound();
    }
  });
}

async function change(req: NextRequest, { params }: Context, work: (route: string[], user: auth.User) => Promise<Response>) {
  return handle(async () => {
    const route = (await params).route ?? [];
    const byKey = await userByKey(req, route);
    if (!byKey && !sameOrigin(req)) return fail("This request came from another site.", 403);
    const user = byKey ?? (await currentUser());
    if (!user) return fail("Sign in first.", 401);
    if (!mayProceed(user, route[0])) return fail("Set up two-factor codes first.", 403);
    return work(route, user);
  });
}

export async function PATCH(req: NextRequest, context: Context) {
  return change(req, context, async ([area, id], user) => {
    if (!id) return notFound();
    const body = await readBody(req);
    if (area === "connections") {
      await updateConnection(user, id, body);
      return ok();
    }
    if (area === "playlists") {
      if (body.name !== undefined) await renamePlaylist(user.id, id, body.name);
      if (body.items !== undefined) await orderPlaylist(user.id, id, body.items);
      return ok();
    }
    if (area === "rules") return (await changeRule(user.id, id, body.choice, user.languages.map((l) => l.language))) ? ok() : notFound();
    if (area === "books") {
      const language = normalizeLanguage(String(body.language ?? ""));
      if (!language) throw new InvalidInput("Choose a language.");
      return (await setBookLanguage(user.id, id, language)) ? ok() : notFound();
    }
    if (area === "subtitle-rules") return (await changeSubtitleRule(user.id, id, body.choice)) ? ok() : notFound();
    if (area === "entries") {
      const kept = body.keep_seconds === true;
      const e = parseEntry(body, user.languages.map((l) => l.language), kept);
      const rows = await query(
        // Remembers what its source had reported, so the next report adds to the corrected time and does not replace it.
        // Time nobody touched stays as it is now, since something still playing has grown past what the form was opened with.
        // Unknown subtitles that somebody dismissed in Review stay dismissed.
        `UPDATE entries SET status = 'logged', reported = COALESCE(reported, seconds), title = $3, series = $4, category = $5, language = $6, seconds = CASE WHEN $13 THEN seconds ELSE $7 END, occurred_at = $8, subtitle_language = $9, asks_subtitles = $14 AND (asks_subtitles OR subtitle_language IS NOT NULL OR category <> 'watching'), url = $10, notes = $11, site = $12,
           language_reason = CASE WHEN language IS DISTINCT FROM $6 AND language_reason IS NOT NULL THEN 'Set by hand.' ELSE language_reason END
         WHERE id::text = $1 AND user_id = $2 RETURNING id`,
        [id, user.id, e.title, e.series, e.category, e.language, Math.round(e.seconds), e.occurred_at, e.subtitle_language, e.url, e.notes, e.site, kept, e.asks_subtitles],
      );
      return rows.length ? ok() : notFound();
    }
    return notFound();
  });
}

export async function DELETE(req: NextRequest, context: Context) {
  return change(req, context, async ([area, id, inside], user) => {
    if (!id) return notFound();
    switch (area) {
      case "entries":
        return (await deleteEntry(user.id, id)) ? ok() : notFound();
      case "connections":
        await deleteConnection(user, id);
        return ok();
      case "rules":
        return (await query("DELETE FROM language_rules WHERE id::text = $1 AND user_id = $2 RETURNING id", [id, user.id])).length ? ok() : notFound();
      case "subtitle-rules":
        return (await query("DELETE FROM subtitle_rules WHERE id::text = $1 AND user_id = $2 RETURNING id", [id, user.id])).length ? ok() : notFound();
      case "words":
        if (!(await removeWord(user.id, id ?? ""))) return notFound();
        after(() => sendWordsNow(user.id));
        return ok();
      case "tokens":
        return (await query("DELETE FROM api_tokens WHERE id::text = $1 AND user_id = $2 RETURNING id", [id, user.id])).length ? ok() : notFound();
      case "books":
        return (await deleteBook(user.id, id)) ? ok() : notFound();
      case "saved":
        await unsave(user.id, id);
        return ok();
      // What is gone already is as somebody wants it.
      case "goals":
        return (await deleteGoal(user, id)) ? ok() : notFound();
      case "playlists":
        await (inside === undefined ? deletePlaylist(user.id, id) : takeFrom(user.id, id, inside));
        return ok();
      case "users": {
        requireAdmin(user);
        if (id === user.id) throw new InvalidInput("You cannot delete your own account here.");
        const books = await booksOf(id);
        if (!(await query("DELETE FROM users WHERE id::text = $1 RETURNING id", [id])).length) return notFound();
        await forgetTranscripts();
        await removeFiles(books);
        return ok();
      }
      default:
        return notFound();
    }
  });
}
