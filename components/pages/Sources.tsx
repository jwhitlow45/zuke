"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ConnectionView } from "@/lib/connections";
import { languageName } from "@/lib/languages";
import { CATALOG, type CatalogEntry } from "@/lib/sources/catalog";
import type { Discovery } from "@/lib/sources/types";
import { C } from "@/lib/theme";
import { api } from "../api";
import { LanguageSelect } from "../LanguageSelect";
import { Card, Field, Notice } from "../ui";
import { useAction } from "../useAction";

type Member = { id: string; username: string };
type Props = { connections: ConnectionView[]; languages: string[]; members: Member[]; me: string };

/** Libraries named after a kind of show that is nearly always in one language. */
const suggest = (library: string, languages: string[]) => (languages.includes("ja") && /anime|アニメ|j-?drama|japan/i.test(library) ? "ja" : languages.includes("ko") && /k-?drama|korea/i.test(library) ? "ko" : "tag");

function ConnectionForm({ entry, existing, languages, members, me, onDone }: { entry: CatalogEntry; existing?: ConnectionView; languages: string[]; members: Member[]; me: string; onDone: () => void }) {
  const config = existing?.config ?? {};
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(entry.fields.map((f) => [f.key, f.secret ? "" : String(config[f.key] ?? "")])));
  const [owner, setOwner] = useState(me);
  const [found, setFound] = useState<Discovery | null>(null);
  const [account, setAccount] = useState(String(config.account ?? ""));
  const [libraries, setLibraries] = useState<Record<string, string>>(() => Object.fromEntries((existing?.rules ?? []).map((r) => [r.value, r.action === "skip" ? "skip" : (r.language ?? "tag")])));
  const [decks, setDecks] = useState<Record<string, string>>((config.decks as Record<string, string>) ?? {});
  const { busy, error, run } = useAction();

  const { secret, ...rest } = values;
  const body = () => ({
    type: entry.type, secret, user_id: owner, ...(entry.mediaServer && found ? { libraries } : {}),
    config: { ...rest, ...(entry.mediaServer ? { account } : {}), ...(entry.decks ? { decks } : {}) },
  });
  // Media servers and Anki need choices only the server can list, so they are
  // tested first. Everything else is tested as it is saved.
  const needsTest = Boolean(entry.mediaServer || entry.decks) && !found;

  const test = () =>
    run(async () => {
      const result = await api<Discovery>("connections/test", { body: { ...body(), id: existing?.id } });
      setFound(result);
      setLibraries((old) => Object.fromEntries((result.libraries ?? []).map((l) => [l, old[l] ?? (existing ? "tag" : suggest(l, languages))])));
      if (!existing && result.accounts?.length === 1) setAccount(result.accounts[0]!.id);
    });
  const save = () =>
    run(async () => {
      if (existing) await api(`connections/${existing.id}`, { method: "PATCH", body: body() });
      else await api("connections", { body: body() });
      onDone();
    });

  return (
    <form style={{ display: "grid", gap: 16, marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); void (needsTest ? test() : save()); }}>
      {entry.fields.filter((f) => !existing || f.key !== "code").map((f) => (
        <Field key={f.key} label={f.optional ? `${f.label} (optional)` : f.label} help={f.help}>
          <input
            className="field" type={f.secret ? "password" : "text"} inputMode={f.inputMode} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            placeholder={f.secret && existing ? "Leave empty to keep the current one" : f.placeholder} required={!f.optional && !(existing && f.secret)}
            value={values[f.key] ?? ""} onChange={(e) => { setValues({ ...values, [f.key]: e.target.value }); setFound(null); }}
          />
        </Field>
      ))}
      {!existing && members.length > 1 && (
        <Field label="Whose log does this fill?">
          <select className="field" value={owner} onChange={(e) => setOwner(e.target.value)}>
            {members.map((m) => <option key={m.id} value={m.id}>{m.id === me ? `${m.username} (you)` : m.username}</option>)}
          </select>
        </Field>
      )}
      {found && <Notice tone="good">{found.message}</Notice>}
      {found?.accounts && found.accounts.length > 0 && (
        <Field label="Who is watching?" help="Only this person's playback is tracked.">
          <select className="field" value={account} onChange={(e) => setAccount(e.target.value)} required>
            <option value="" disabled>Choose a person</option>
            {found.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
      )}
      {found?.libraries && found.libraries.length > 0 && (
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 12 }}>
          <legend style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>How to read each library</legend>
          <p style={{ fontSize: 14, color: C.muted }}>
            Files are often tagged English when they are not. Setting a library to a language corrects that. Dubs you choose yourself are still skipped.
          </p>
          {found.libraries.map((l) => (
            <label key={l} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1.3fr)", gap: 12, alignItems: "center" }}>
              <span style={{ overflowWrap: "anywhere" }}>{l}</span>
              <select className="field" value={libraries[l] ?? "tag"} onChange={(e) => setLibraries({ ...libraries, [l]: e.target.value })}>
                <option value="tag">Use audio tags</option>
                {languages.map((code) => <option key={code} value={code}>{languageName(code)}</option>)}
                <option value="skip">Never track</option>
              </select>
            </label>
          ))}
        </fieldset>
      )}
      {found?.decks && (
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 10 }}>
          <legend style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>Which decks count?</legend>
          <p style={{ fontSize: 14, color: C.muted }}>Choosing a deck includes everything inside it.</p>
          <div style={{ display: "grid", gap: 10, maxHeight: 360, overflowY: "auto" }}>
            {found.decks.map((d) => (
              <label key={d} style={{ display: "grid", gridTemplateColumns: "minmax(0,1.3fr) minmax(0,1fr)", gap: 12, alignItems: "center" }}>
                <span style={{ overflowWrap: "anywhere" }}>{d}</span>
                <LanguageSelect
                  mine={languages} extra={[{ value: "", label: "Not counted" }]} value={decks[d] ?? ""}
                  onChange={(e) => { const { [d]: _, ...others } = decks; setDecks(e.target.value ? { ...others, [d]: e.target.value } : others); }}
                />
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        <button className="button primary" disabled={busy}>{busy ? "Checking" : needsTest ? "Test connection" : existing ? "Save" : `Connect ${entry.label}`}</button>
        <button type="button" className="button quiet" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function ConnectionCard({ connection: c, ...rest }: { connection: ConnectionView } & Omit<Props, "connections">) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useAction();
  const entry = CATALOG.find((e) => e.type === c.type)!;
  const state = !c.enabled ? "Paused" : c.last_error ? "Not working" : c.last_ok_at ? "Working" : "Starting";
  const refresh = () => router.refresh();
  return (
    <Card>
      <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
        <h2 style={{ fontSize: 18, flex: 1 }}>{c.name}</h2>
        <span style={{ fontSize: 14, fontWeight: 600, color: c.enabled && c.last_error ? C.danger : c.enabled && c.last_ok_at ? C.good : C.muted }}>{state}</span>
      </div>
      <p style={{ color: C.muted, fontSize: 14, overflowWrap: "anywhere" }}>
        {[c.mine ? null : `Fills ${c.username}'s log`, c.config.account ? `Watching ${String(c.config.account)}` : null, c.config.screen ? String(c.config.screen) : null, c.config.url ? String(c.config.url) : null].filter(Boolean).join(" · ") || entry.summary}
      </p>
      {c.enabled && c.last_error && <div style={{ marginTop: 12 }}><Notice tone="error">{c.last_error} Zuke keeps trying.</Notice></div>}
      {error && <div style={{ marginTop: 12 }}><Notice tone="error">{error}</Notice></div>}
      {editing ? (
        <ConnectionForm entry={entry} existing={c} {...rest} onDone={() => { setEditing(false); refresh(); }} />
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
          {entry.type !== "youtube-tv" && <button type="button" className="button small" onClick={() => setEditing(true)}>Change</button>}
          <button type="button" className="button small" disabled={busy} onClick={() => run(async () => { await api(`connections/${c.id}`, { method: "PATCH", body: { enabled: !c.enabled } }); refresh(); })}>{c.enabled ? "Pause" : "Resume"}</button>
          <button type="button" className="button small danger" disabled={busy} onClick={() => (confirming ? run(async () => { await api(`connections/${c.id}`, { method: "DELETE" }); refresh(); }) : setConfirming(true))}>
            {confirming ? "Really remove? Logged time stays." : "Remove"}
          </button>
        </div>
      )}
    </Card>
  );
}

export function Sources(props: Props) {
  const router = useRouter();
  const [adding, setAdding] = useState<string | null>(null);
  const { connections, ...rest } = props;
  const offered = CATALOG.filter((c) => !c.language || props.languages.includes(c.language) || props.members.length > 1);
  return (
    <div className="columns">
      {connections.map((c) => <ConnectionCard key={c.id} connection={c} {...rest} />)}
      <Card title={connections.length ? "Add another" : "Connect a source"}>
        <ul>
          {offered.map((entry, i) => (
            <li key={entry.type} style={{ borderTop: i ? `1px solid ${C.line}` : 0, padding: "9px 0" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <strong>{entry.label}</strong>
                  <p style={{ color: C.muted, fontSize: 14, lineHeight: 1.4 }}>{entry.summary}</p>
                </div>
                {adding !== entry.type && <button type="button" className="button small" onClick={() => setAdding(entry.type)} aria-label={`Connect ${entry.label}`}>Connect</button>}
              </div>
              {adding === entry.type && <ConnectionForm entry={entry} {...rest} onDone={() => { setAdding(null); router.refresh(); }} />}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
