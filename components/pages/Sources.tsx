"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AnkiBeside } from "@/lib/ankiServer";
import type { ConnectionView } from "@/lib/connections";
import { plural } from "@/lib/format";
import { LANGUAGE_CODES, languageName } from "@/lib/languages";
import type { AnkiServer } from "@/lib/sources/ankiServer";
import { catalogFor, type CatalogEntry } from "@/lib/sources/catalog";
import { UNCOUNTED } from "@/lib/sources/deckLanguages";
import { automaticDeck, type Discovery } from "@/lib/sources/types";
import { C } from "@/lib/theme";
import type { YoutubeKey } from "@/lib/youtubeKey";
import { AnkiAccount, AnkiWeb } from "../AnkiWeb";
import { api } from "../api";
import { calm } from "../calm";
import { Segmented } from "../Choice";
import { ICON } from "../Icon";
import { LanguageSelect } from "../LanguageSelect";
import { Filling } from "../Lively";
import { SaveFile } from "../SaveFile";
import { say } from "../say";
import { Action, Actions, RemoveTool, Tool } from "../Tools";
import { Card, Chevron, Field, Notice } from "../ui";
import { Unfold } from "../Unfold";
import { useAction } from "../useAction";
import { useFocusFirst } from "../useFocusFirst";

type Member = { id: string; username: string };
type Props = { connections: ConnectionView[]; languages: string[]; members: Member[]; me: string; desktop: boolean; youtubeKey: YoutubeKey };

const keyGuide = (text: string) => <a href="https://github.com/jwhitlow45/zuke/blob/main/docs/sources.md#a-key-for-youtube" target="_blank" rel="noreferrer">{text}</a>;
/** How soon a video saved to a playlist is in the log. */
const howSoon = (key: YoutubeKey) => <> New videos are logged within {key === "used" ? "20\u00a0minutes" : "an\u00a0hour"}{key === "possible" && <>, or within 20{"\u00a0"}minutes with {keyGuide("a\u00a0key from\u00a0Google")}</>}.</>;

/** The end of a form can be more than a screen below what it was about, which is out of sight once the form is gone. */
const backTo = (el: Element | null | undefined) => el?.scrollIntoView({ block: "nearest", behavior: calm() ? "instant" : "smooth" });
/** A little longer than a form takes to close. */
const CLOSED_MS = 340;

/** Libraries named after a kind of show that is nearly always in one language. */
const suggest = (library: string, languages: string[]) => (languages.includes("ja") && /anime|アニメ|j-?drama|japan/i.test(library) ? "ja" : languages.includes("ko") && /k-?drama|korea/i.test(library) ? "ko" : "tag");

type FormProps = {
  entry: CatalogEntry; existing?: ConnectionView; languages: string[]; members: Member[]; me: string; youtubeKey: YoutubeKey; /** With what it made, unless nothing is new. */ onDone: (made?: string) => void;
  /** An address that needs no typing, so there are no fields. What it offers is looked up right away. */
  address?: string;
  /** Goes above the fields, or in their place. */
  account?: ReactNode;
  note?: ReactNode;
};

function ConnectionForm({ entry, existing, languages, members, me, youtubeKey, onDone, address, account: signedIn, note }: FormProps) {
  const config: Record<string, unknown> = existing?.config ?? { url: address };
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(entry.fields.map((f) => [f.key, f.secret ? "" : String(config[f.key] ?? f.start ?? "")])));
  const [owner, setOwner] = useState(me);
  const [found, setFound] = useState<Discovery | null>(null);
  const [account, setAccount] = useState(String(config.account ?? ""));
  const [libraries, setLibraries] = useState<Record<string, string>>(() => Object.fromEntries((existing?.rules ?? []).map((r) => [r.value, r.action === "skip" ? "skip" : (r.language ?? "tag")])));
  const [decks, setDecks] = useState<Record<string, string>>((config.decks as Record<string, string>) ?? {});
  const [subtitles, setSubtitles] = useState(config.subtitles === "on");
  const [history, setHistory] = useState(String(config.history ?? (existing ? "" : "all")));
  const [wordDeck, setWordDeck] = useState(String(config.wordDeck ?? ""));
  const [noteType, setNoteType] = useState(String(config.noteType ?? ""));
  // Known only in the browser, so filled in after the first render.
  const [redirect, setRedirect] = useState("");
  useEffect(() => { if (entry.signIn) setRedirect(`${location.origin.replace("//localhost", "//127.0.0.1")}/api/spotify/callback`); }, [entry.signIn]);
  const { busy, error, run } = useAction();
  const first = useFocusFirst();

  const { secret, ...rest } = values;
  const body = () => ({
    type: entry.type, secret, user_id: owner, ...(entry.mediaServer && found ? { libraries } : {}),
    config: { ...rest, ...(entry.mediaServer ? { account } : {}), ...(entry.decks ? { decks } : {}), ...(entry.history ? { history } : {}), ...(entry.takesSubtitles ? { subtitles: subtitles ? "on" : "" } : {}), ...(entry.words ? { wordDeck, noteType } : {}) },
  });
  // Some choices only the other side can list, so those are tested first.
  // Everything else is tested as it is saved.
  const needsTest = Boolean(entry.mediaServer || entry.decks || entry.words) && !found;

  const test = () =>
    run(async () => {
      const result = await api<Discovery>("connections/test", { body: { ...body(), id: existing?.id } });
      setFound(result);
      setLibraries((old) => Object.fromEntries((result.libraries ?? []).map((l) => [l, old[l] ?? (existing ? "tag" : suggest(l, languages))])));
      const free = result.accounts?.filter((a) => !a.taken);
      if (!existing && free?.length === 1) setAccount(free[0]!.id);
      // Decks Zuke made before, as when Anki is connected again.
      if (!existing && result.decks) setDecks(Object.fromEntries(result.decks.flatMap((d) => LANGUAGE_CODES.filter((code) => automaticDeck(code, entry.type) === d.name).map((code) => [d.id, code]))));
      // For an app that only receives words, the first deck is a better start than none.
      if (!existing && result.wordDecks?.length) setWordDeck(result.wordDecks[0]!.id);
    });
  useEffect(() => { if (address) void test(); }, []);
  const signIn = () => run(async () => { location.href = (await api<{ url: string }>("connections/sign-in", { body: { ...body(), id: existing?.id } })).url; });
  const save = () =>
    run(async () => {
      if (existing) await api(`connections/${existing.id}`, { method: "PATCH", body: body() });
      onDone(existing ? undefined : (await api<{ id: string }>("connections", { body: body() })).id);
    });

  if (address && !found && !error) return <Filling size={56} label="Loading decks" />;
  return (
    <form ref={first} style={{ display: "grid", gap: 16, marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); void (needsTest ? test() : entry.signIn ? signIn() : save()); }}>
      {entry.signIn && <Field label="Redirect address" help={<>Create an app at <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">developer.spotify.com</a> with this address, and select Web{"\u00a0"}API.</>}><input className="field" readOnly value={redirect} onFocus={(e) => e.currentTarget.select()} /></Field>}
      {entry.signIn && redirect.startsWith("http:") && !redirect.includes("//127.0.0.1") && <Notice tone="error">Spotify only works with an https address. Open Zuke at its https address first.</Notice>}
      {signedIn}
      {!address && entry.fields.filter((f) => !existing || f.key !== "code").map((f) => (
        <Field key={f.key} label={f.optional ? `${f.label} (optional)` : f.label} help={entry.type === "youtube-playlist" ? <>{f.help}{howSoon(youtubeKey)}</> : f.help}>
          {f.options ? (
            <select className="field" value={values[f.key] ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : <input
            className="field" type={f.secret ? "password" : "text"} inputMode={f.inputMode} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            placeholder={f.secret && existing ? "Leave empty to keep the current one" : f.placeholder} required={!f.optional && !(existing && f.secret)}
            value={values[f.key] ?? ""} onChange={(e) => { setValues({ ...values, [f.key]: e.target.value }); setFound(null); }}
          />}
        </Field>
      ))}
      {note && !found && <p style={{ fontSize: 14, color: C.muted, textWrap: "pretty" }}>{note}</p>}
      {!existing && members.length > 1 && (
        <Field label="Whose log does this fill?">
          <select className="field" value={owner} onChange={(e) => setOwner(e.target.value)}>
            {members.map((m) => <option key={m.id} value={m.id}>{m.id === me ? `${m.username} (you)` : m.username}</option>)}
          </select>
        </Field>
      )}
      {found && <Notice tone="good">{found.message}</Notice>}
      {found?.accounts && found.accounts.length > 0 && (
        <Field label="Who is watching?" help="Only what this person plays is logged.">
          <select className="field" value={account} onChange={(e) => setAccount(e.target.value)} required>
            <option value="" disabled>Choose a person</option>
            {found.accounts.map((a) => <option key={a.id} value={a.id} disabled={a.taken}>{a.taken ? `${a.name} (already connected)` : a.name}</option>)}
          </select>
        </Field>
      )}
      {found && entry.history && (
        <Field label="What you watched before" help="Each video counts at full length.">
          <span style={{ display: "flex", gap: 8 }}>
            <select className="field" aria-label="What you watched before" value={history === "" || history === "all" ? history : "date"} onChange={(e) => setHistory(e.target.value === "date" ? new Date().toISOString().slice(0, 8) + "01" : e.target.value)}>
              <option value="all">Import everything</option>
              <option value="date">From a date</option>
              <option value="">Leave it out</option>
            </select>
            {history !== "" && history !== "all" && <input className="field" type="date" aria-label="Start from" required value={history} onChange={(e) => setHistory(e.target.value)} />}
          </span>
        </Field>
      )}
      {found?.libraries && found.libraries.length > 0 && (
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 12 }}>
          <legend style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>Language of each library</legend>
          <p style={{ fontSize: 14, color: C.muted }}>
            A language chosen here replaces the audio tags, which are often wrong. If you switch to a dubbed audio track, that time won't{"\u00a0"}count.
          </p>
          {found.libraries.map((l) => (
            <label key={l} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1.3fr)", gap: 12, alignItems: "center" }}>
              <span style={{ overflowWrap: "anywhere" }}>{l}</span>
              <select className="field" value={libraries[l] ?? "tag"} onChange={(e) => setLibraries({ ...libraries, [l]: e.target.value })}>
                <option value="tag">Audio tags</option>
                {languages.map((code) => <option key={code} value={code}>{languageName(code)}</option>)}
                <option value="skip">Not counted</option>
              </select>
            </label>
          ))}
        </fieldset>
      )}
      {found && entry.takesSubtitles && (
        <label className="switch-row">
          <span>Add subtitles to{"\u00a0"}{entry.label}<span className="switch-note">Those found or added in Zuke show there{"\u00a0"}too. Files on disk stay as they{"\u00a0"}are.</span></span>
          <input type="checkbox" role="switch" className="switch" checked={subtitles} onChange={(e) => setSubtitles(e.target.checked)} />
        </label>
      )}
      {found?.decks && found.decks.length > 0 && (
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 10 }}>
          <legend style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>Which decks count?</legend>
          <p style={{ fontSize: 14, color: C.muted }}>Choosing a deck includes everything inside it.</p>
          <div style={{ display: "grid", gap: 10, maxHeight: 360, overflowY: "auto" }}>
            {found.decks.map((d) => (
              <label key={d.id} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1.2fr)", gap: 12, alignItems: "center" }}>
                {/* Parent and child decks are joined by "::", and a line may break after it. */}
                <span style={{ overflowWrap: "anywhere" }}>{d.name.replaceAll("::", "::\u200b")}</span>
                <LanguageSelect
                  mine={languages} extra={[{ value: "", label: "Not counted" }]} value={decks[d.id] === UNCOUNTED ? "" : (decks[d.id] ?? "")}
                  onChange={(e) => setDecks({ ...decks, [d.id]: e.target.value || UNCOUNTED })}
                />
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {found?.wordDecks && (
        <div className={found.noteTypes && wordDeck ? "pair" : undefined}>
          <Field label="Send saved words to">
            <select className="field" value={wordDeck} onChange={(e) => setWordDeck(e.target.value)}>
              <option value="">No deck</option>
              {found.wordDecks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          {found.noteTypes && wordDeck && (
            <Field label="Note type">
              <select className="field" value={noteType} onChange={(e) => setNoteType(e.target.value)}>
                <option value="">Zuke card</option>
                {found.noteTypes.map((n) => <option key={n}>{n}</option>)}
              </select>
            </Field>
          )}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        <button className="button primary" disabled={busy}>{busy ? "Checking" : needsTest ? (address ? "Try again" : "Test connection") : entry.signIn ? "Continue to Spotify" : existing ? "Save" : "Connect"}</button>
        <button type="button" className="button quiet" onClick={() => onDone()}>Cancel</button>
      </div>
    </form>
  );
}

/** An Anki that runs beside Zuke is there already, and only has to be signed in. Every other one has to be told where it is. */
function ConnectAnki({ beside, onBeside, ...form }: FormProps & { beside: AnkiBeside | null; onBeside: (beside: AnkiBeside) => void }) {
  const [elsewhere, setElsewhere] = useState(false);
  if (!beside) return <Filling size={56} />;
  const { url, server, hint } = beside;
  const update = (now: AnkiServer) => onBeside({ ...beside, server: now });
  if (!url || !server || elsewhere) return (
    <ConnectionForm {...form} note={hint === "install" ? <>Zuke can also run its own Anki, which syncs while your computer is{"\u00a0"}off. Add <code>COMPOSE_PROFILES=anki</code> to{"\u00a0"}<code>.env</code>, then run <code>docker{"\u00a0"}compose{"\u00a0"}up{"\u00a0"}-d</code>.</>
      : hint === "admin" ? <>Zuke also runs its own Anki, for one{"\u00a0"}person. An admin can connect{"\u00a0"}it.</> : null} />
  );
  if (server.signedIn && !server.syncing && !server.problem) return <ConnectionForm {...form} address={url} account={<AnkiAccount user={server.user ?? ""} onOut={update} />} />;
  return (
    <div style={{ marginTop: 10 }}>
      <AnkiWeb start={server} onReady={update} onCancel={() => form.onDone()} intro={<>Zuke runs its own Anki, which syncs with{"\u00a0"}AnkiWeb.{form.members.length > 1 && " Only one person on this server can use\u00a0it."}</>}>
        <Action style={{ justifySelf: "start" }} onClick={() => setElsewhere(true)}>Use Anki on a computer instead</Action>
      </AnkiWeb>
    </div>
  );
}

function ConnectionCard({ connection: c, isNew, ...rest }: { connection: ConnectionView; isNew: boolean } & Omit<Props, "connections">) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const card = useRef<HTMLElement>(null), hadForm = useRef(isNew);
  useEffect(() => {
    if (editing) hadForm.current = true;
    if (editing || !hadForm.current) return;
    const timer = setTimeout(() => { hadForm.current = false; backTo(card.current); }, isNew ? CLOSED_MS : 0);
    return () => clearTimeout(timer);
  }, [editing, isNew]);
  const [signing, setSigning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useAction();
  const entry = catalogFor(rest.desktop).find((e) => e.type === c.type)!;
  // Not being reached at all is the bigger problem of the two.
  const unsynced = c.enabled && !c.last_error && c.ankiweb?.problem ? c.ankiweb : null;
  const state = !c.enabled ? "Paused" : c.last_error ? "Not working" : unsynced ? "Not syncing" : c.last_ok_at ? "Working" : "Starting";
  const refresh = () => router.refresh();
  const close = () => { setEditing(false); refresh(); };
  // While it answers, there is nothing to change about where it is.
  const signedIn = c.ankiweb?.signedIn && !c.last_error ? { address: String(c.config.url), account: <AnkiAccount id={c.id} user={c.ankiweb.user ?? ""} onOut={close} /> } : null;
  const facts = [
    // Named after what it follows, so it still has to say what it is.
    c.name === entry.label ? null : entry.label,
    c.mine ? null : `Fills ${c.username}'s log`,
    c.config.account ? `${entry.signIn ? "Listening" : "Watching"} as ${String(c.config.account)}` : null,
    c.config.screen ? String(c.config.screen) : null,
    c.ankiweb?.signedIn ? `Signed in as ${c.ankiweb.user}` : null,
    // The name says more than the address, which is all letters and numbers.
    c.config.url && !c.ankiweb?.signedIn && !(c.type === "youtube-playlist" && c.name !== entry.label) ? String(c.config.url).replace(/^https?:\/\/|\/$/g, "") : null,
    c.config.history && !c.history?.done ? `Importing history: ${c.history?.found ?? 0} so far` : c.history?.done ? `${plural(c.history.found, "video")} imported` : null,
    c.waiting ? `${plural(c.waiting, "word")} waiting` : null,
  ].filter((x) => x !== null);
  const about = facts.length > 0 && (
    <div className="dots" style={{ color: C.muted, fontSize: 14, overflowWrap: "anywhere" }}>
      <ul>{facts.map((f) => <li key={f}>{f}</li>)}</ul>
    </div>
  );
  // It has nothing to change, so what is known about it shares the line with the icons.
  const fixed = entry.type === "youtube-tv" && !(c.enabled && c.last_error);
  return (
    <Card ref={card} className="source">
      <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
        <h2 style={{ fontSize: 18, flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{c.name}</h2>
        <span role="status" style={{ fontSize: 14, fontWeight: 600, color: confirming ? C.muted : c.enabled && (c.last_error || unsynced) ? C.danger : c.enabled && c.last_ok_at ? C.good : C.muted }}>{confirming ? "Logged time stays" : state}</span>
      </div>
      {/* That form says it too, beside the way out. */}
      {!fixed && !(editing && signedIn) && about}
      {c.enabled && c.last_error && <div style={{ marginTop: 12 }}><Notice tone="error">{c.last_error} Zuke keeps trying.{c.type === "youtube-playlist" && rest.youtubeKey === "possible" && <> {keyGuide("A\u00a0key from\u00a0Google")} avoids{"\u00a0"}this.</>}</Notice></div>}
      {error && <div style={{ marginTop: 12 }}><Notice tone="error">{error}</Notice></div>}
      {unsynced && !unsynced.signedIn && !signing && <div style={{ marginTop: 12 }}><Notice tone="error">{unsynced.problem}</Notice></div>}
      {unsynced && !editing && (unsynced.signedIn || signing) && (
        <div style={{ marginTop: 12 }}><AnkiWeb id={c.id} start={unsynced} onReady={() => { setSigning(false); refresh(); }} onCancel={() => setSigning(false)} /></div>
      )}
      {signing ? null : editing ? (
        <ConnectionForm entry={entry} existing={c} {...rest} {...signedIn} onDone={close} />
      ) : (
        <div style={{ margin: `${fixed ? 0 : 6}px 0 -8px` }}>
          <Actions
            tools={<>
              <Tool name={c.enabled ? "Pause" : "Resume"} aria-label={`${c.enabled ? "Pause" : "Resume"}: ${c.name}`} icon={c.enabled ? ICON.pause : ICON.play} disabled={busy} onClick={() => run(async () => { await api(`connections/${c.id}`, { method: "PATCH", body: { enabled: !c.enabled } }); refresh(); })} />
              <RemoveTool of={c.name} disabled={busy} onAsk={setConfirming} onRemove={() => void run(async () => { await api(`connections/${c.id}`, { method: "DELETE" }); say("Removed"); refresh(); })} />
            </>}
          >
            {fixed && about}
            {unsynced && !unsynced.signedIn && <Action icon={ICON.signIn} onClick={() => setSigning(true)}>Sign in</Action>}
            {entry.type !== "youtube-tv" && <Action icon={ICON.edit} aria-label={`Change: ${c.name}`} onClick={() => setEditing(true)}>Change</Action>}
            {entry.words && !unsynced && <Action icon={ICON.words} href="/settings/decks">Decks</Action>}
          </Actions>
        </div>
      )}
    </Card>
  );
}

/** Thirteen of these in a row read as a list to pick from, like Settings, rather than thirteen of the same button. */
function AddRow({ id, open, verb, label, about, onToggle }: { id: string; open: boolean; verb?: string; label: string; about: string; onToggle: () => void }) {
  return (
    <button type="button" className="tap-row row-button add-row" data-source={id} aria-expanded={open} onClick={onToggle}>
      <span style={{ minWidth: 0 }}>
        <strong>{verb && <span className="sr-only">{verb} </span>}{label}</strong>
        <span style={{ display: "block", color: C.muted, fontSize: 14, lineHeight: 1.4 }}>{about}</span>
      </span>
      <Chevron />
    </button>
  );
}

export function Sources({ problem, browser, ...props }: Props & { problem?: string; browser?: string | null }) {
  const router = useRouter();
  const [adding, setAdding] = useState<string | null>(null);
  const { connections, ...rest } = props;
  const [beside, setBeside] = useState<AnkiBeside | null>(null);
  // Asked for ahead of time, so that the right form is there when it opens. Again once one was connected or removed.
  useEffect(() => { void api<AnkiBeside>("anki/beside").catch(() => ({ url: null, server: null, hint: null })).then(setBeside); }, [connections.length]);
  const [made, setMade] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null), tapped = useRef<string | null>(null);
  const toggle = (type: string) => { tapped.current = type; setAdding(adding === type ? null : type); };
  const done = (made?: string) => { tapped.current = made ? null : adding; setMade(made ?? null); setAdding(null); router.refresh(); };
  useEffect(() => {
    const timer = setTimeout(() => backTo(list.current?.querySelector(`[data-source="${tapped.current}"]`)), CLOSED_MS);
    return () => clearTimeout(timer);
  }, [adding]);
  const offered = catalogFor(props.desktop).filter((c) => !c.language || props.languages.includes(c.language) || props.members.length > 1);
  return (
    <div className="columns">
      {problem && <Notice tone="error">{problem}</Notice>}
      {connections.map((c) => <ConnectionCard key={c.id} connection={c} isNew={c.id === made} {...rest} />)}
      <Card title={connections.length ? "Add another" : "Connect a source"}>
        <ul ref={list} className="rows first-plain">
          {offered.map((entry) => (
            <li key={entry.type}>
              <AddRow id={entry.type} open={adding === entry.type} verb="Connect" label={entry.label} about={entry.summary} onToggle={() => toggle(entry.type)} />
              <Unfold open={adding === entry.type} className="row-fold">
                {entry.type === "anki" ? <ConnectAnki entry={entry} {...rest} onDone={done} beside={beside} onBeside={setBeside} /> : <ConnectionForm entry={entry} {...rest} onDone={done} />}
              </Unfold>
            </li>
          ))}
          <li>
            <AddRow
              id="browser" open={adding === "browser"} label="Browser extension" onToggle={() => toggle("browser")}
              about={browser ? `Installed. Last used ${browser.replace(" ", "\u00a0")}.` : "Logs YouTube, Netflix, and other sites on a\u00a0computer. Looks up words on any\u00a0page."}
            />
            <Unfold open={adding === "browser"} className="row-fold"><GetExtension /></Unfold>
          </li>
        </ul>
      </Card>
    </div>
  );
}

/** Not in a store, so each browser needs its own way around that. */
function GetExtension() {
  const [firefox, setFirefox] = useState(() => navigator.userAgent.includes("Firefox/"));
  return (
    <div style={{ marginTop: 10, display: "grid", gap: 10 }}>
      <Segmented label="Browser" value={firefox} onChange={setFirefox} options={[{ value: false, label: "Chrome" }, { value: true, label: "Firefox" }]} style={{ justifySelf: "start" }} />
      {firefox ? (
        <>
          <ol className="steps">
            <li>
              <SaveFile key="firefox" path="/api/extension/firefox" method="POST" name="zuke-firefox.zip" className="button small primary">Download</SaveFile>
            </li>
            <li>Firefox only keeps extensions signed by Mozilla. Signing is{"\u00a0"}free. <a href="https://addons.mozilla.org/developers/addon/submit/distribution" target="_blank" rel="noreferrer">Sign in to{"\u00a0"}Mozilla</a>, choose “On{"\u00a0"}your{"\u00a0"}own”, and upload the{"\u00a0"}file. It has no personal data in{"\u00a0"}it.</li>
            <li>Mozilla emails you once it is{"\u00a0"}signed. Open the signed file in{"\u00a0"}Firefox.</li>
            <li>Come back here, click the Zuke icon in the{"\u00a0"}toolbar, then{"\u00a0"}Connect.</li>
          </ol>
          <p style={{ color: C.muted, fontSize: 14, lineHeight: 1.4 }}>To try it first, open <code>about:debugging</code>, This{"\u00a0"}Firefox, Load{"\u00a0"}Temporary{"\u00a0"}Add-on, and choose the{"\u00a0"}download. It is gone when Firefox{"\u00a0"}closes.</p>
        </>
      ) : (
        <ol className="steps">
          <li>
            <SaveFile key="chrome" path="/api/extension" method="POST" name="zuke-extension.zip" className="button small primary">Download</SaveFile>
          </li>
          <li>Unzip it. The extension stops working if the folder is moved or{"\u00a0"}deleted.</li>
          <li>Open <code>chrome://extensions</code>, turn on Developer{"\u00a0"}mode, click Load{"\u00a0"}unpacked, and choose the{"\u00a0"}folder.</li>
        </ol>
      )}
      <p style={{ color: C.muted, fontSize: 14, lineHeight: 1.4 }}>Then hold Shift and point at a word to look it{"\u00a0"}up. Click the Zuke icon to allow that on every{"\u00a0"}site.</p>
    </div>
  );
}
