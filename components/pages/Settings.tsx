"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { User } from "@/lib/auth";
import { languageName } from "@/lib/languages";
import { C } from "@/lib/theme";
import { api } from "../api";
import { LanguageSelect } from "../LanguageSelect";
import { TimezoneSelect } from "../TimezoneSelect";
import { Card, Field, Notice } from "../ui";
import { useAction } from "../useAction";
import { VesselPicker } from "../Vessel";

export type SettingsData = {
  user: User;
  mfaRequired: boolean;
  mustSetUpMfa: boolean;
  tokens: { id: string; name: string; last_used: string | null }[];
  rules: { id: string; scope: string; value: string; action: string; language: string | null; connection: string | null }[];
  members: { id: string; username: string; is_admin: boolean; mfa: boolean }[] | null;
  dictionary: string | null;
  timezones: string[];
};

const stack = { display: "grid", gap: 12 } as const;

/** Shown once, since only a hash of it is stored. */
function Secret({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  // The clipboard only works over https or on localhost, so the text itself can always be selected.
  const canCopy = typeof navigator !== "undefined" && Boolean(navigator.clipboard);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <Field label={label} help={note}><input className="field" readOnly value={value} onFocus={(e) => e.currentTarget.select()} style={{ fontFamily: "ui-monospace, monospace", fontSize: 16 }} /></Field>
      {canCopy && <button type="button" className="button small" style={{ justifySelf: "start" }} onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>}
    </div>
  );
}

function Learning({ user, timezones }: { user: User; timezones: string[] }) {
  const router = useRouter();
  const [languages, setLanguages] = useState(user.languages.map((l) => ({ ...l, goal: String(l.goal_minutes) })));
  const [timezone, setTimezone] = useState(user.timezone);
  const [hour, setHour] = useState(user.day_start_hour);
  const [adding, setAdding] = useState("");
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const change = (next: typeof languages) => { setLanguages(next); setSaved(false); };
  return (
    <Card title="Learning">
      <form style={stack} onSubmit={(e) => { e.preventDefault(); void run(async () => {
        await api("settings", { body: { timezone, day_start_hour: hour, languages: languages.map((l) => ({ language: l.language, goal_minutes: Number(l.goal) })) } });
        setSaved(true); router.refresh();
      }); }}>
        {languages.map((l) => (
          <div key={l.language} style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <strong style={{ flex: 1, minWidth: 0 }}>{languageName(l.language)}</strong>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: C.muted }}>
                <input className="field" style={{ width: 84, color: C.text }} aria-label={`${languageName(l.language)}, minutes per day`} type="number" inputMode="numeric" min={0} max={1440} value={l.goal} onChange={(e) => change(languages.map((x) => (x === l ? { ...x, goal: e.target.value } : x)))} required />
                min a day
            </label>
            {languages.length > 1 && <button type="button" className="button small quiet danger" onClick={() => change(languages.filter((x) => x !== l))} aria-label={`Stop tracking ${languageName(l.language)}`}>Remove</button>}
          </div>
        ))}
        <Field label="Add a language">
          <LanguageSelect extra={[{ value: "", label: "Choose one" }]} value={adding} onChange={(e) => { const v = e.target.value; setAdding(""); if (v && !languages.some((l) => l.language === v)) change([...languages, { language: v, goal_minutes: 30, goal: "30" }]); }} />
        </Field>
        <div className="pair">
        <Field label="Time zone">
          <TimezoneSelect zones={timezones} value={timezone} onChange={(zone) => { setTimezone(zone); setSaved(false); }} />
        </Field>
        <Field label="New day starts at" help="Later counts a late night for the evening before.">
          <select className="field" value={hour} onChange={(e) => { setHour(Number(e.target.value)); setSaved(false); }}>
            {Array.from({ length: 7 }, (_, h) => <option key={h} value={h}>{h === 0 ? "Midnight" : `${h} am`}</option>)}
          </select>
        </Field>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        {saved && <Notice tone="good">Saved.</Notice>}
        <button className="button primary" disabled={busy}>Save</button>
      </form>
    </Card>
  );
}

export function TwoFactor({ user, required, must, onDone }: { user: User; required: boolean; must: boolean; onDone?: () => void }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ secret: string; url: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const [input, setInput] = useState("");
  const { busy, error, run } = useAction();

  if (codes) {
    return (
      <Card title="Save your recovery codes">
        <div style={stack}>
          <p>Each one signs you in once if you lose your phone. Keep them in a password manager. They are not shown again.</p>
          <pre style={{ padding: 14, borderRadius: 12, background: C.sunken, fontSize: 16, lineHeight: 1.8, overflowX: "auto", margin: 0 }}>{codes.join("\n")}</pre>
          <button type="button" className="button primary" onClick={() => { setCodes(null); setSetup(null); setInput(""); if (onDone) onDone(); else { router.replace("/settings"); router.refresh(); } }}>I saved them</button>
        </div>
      </Card>
    );
  }
  return (
    <Card title="Two-factor codes">
      <div style={stack}>
        {must && <Notice tone="error">This server requires two-factor codes. Set them up to continue.</Notice>}
        {user.mfa ? (
          turningOff ? (
            <form style={stack} onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("mfa/disable", { body: { password: input } }); setTurningOff(false); setInput(""); router.refresh(); }); }}>
              <Field label="Current password"><input className="field" type="password" autoComplete="current-password" value={input} onChange={(e) => setInput(e.target.value)} required /></Field>
              <button className="button danger" disabled={busy}>Turn off two-factor codes</button>
            </form>
          ) : (
            <>
              <p>On. Signing in needs a code from your authenticator app.</p>
              {!required && <button type="button" className="button" style={{ justifySelf: "start" }} onClick={() => setTurningOff(true)}>Turn off</button>}
            </>
          )
        ) : setup ? (
          <form style={stack} onSubmit={(e) => { e.preventDefault(); void run(async () => { setCodes((await api<{ codes: string[] }>("mfa/finish", { body: { code: input } })).codes); }); }}>
            <p>Scan this with an authenticator app, then enter the code it shows.</p>
            {/* White behind it in dark mode too, or cameras cannot read it. */}
            <img src={setup.qr} alt="QR code for your authenticator app" width={200} height={200} style={{ background: "#fff", borderRadius: 12, padding: 8 }} />
            <p style={{ fontSize: 14 }}>On this phone? <a href={setup.url}>Open your authenticator app</a>, or type in this key: <code style={{ overflowWrap: "anywhere" }}>{setup.secret}</code></p>
            <Field label="Six digit code"><input className="field" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={input} onChange={(e) => setInput(e.target.value)} required /></Field>
            <button className="button primary" disabled={busy}>Turn on</button>
          </form>
        ) : (
          <>
            <p>Off. Turn this on if Zuke can be reached from the internet.</p>
            <button
              type="button" className="button" style={{ justifySelf: "start" }} disabled={busy}
              onClick={() => run(async () => {
                const started = await api<{ secret: string; url: string }>("mfa/start", { body: {} });
                const { toDataURL } = await import("qrcode");
                setSetup({ ...started, qr: await toDataURL(started.url, { margin: 1, width: 400 }) });
              })}
            >
              Set up
            </button>
          </>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Card>
  );
}

function Password() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <Card title="Password">
      <form style={stack} onSubmit={(e) => { e.preventDefault(); setSaved(false); void run(async () => { await api("password", { body: { current, next } }); setCurrent(""); setNext(""); setSaved(true); }); }}>
        <div className="pair">
        <Field label="Current password"><input className="field" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></Field>
        <Field label="New password" help="10 or more characters"><input className="field" type="password" autoComplete="new-password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} required /></Field>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        {saved && <Notice tone="good">Password changed.</Notice>}
        <button className="button" disabled={busy}>Change password</button>
      </form>
    </Card>
  );
}

function Tokens({ tokens }: { tokens: SettingsData["tokens"] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  // Known only in the browser, so it is filled in after the first render.
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(location.origin), []);
  const [made, setMade] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  return (
    <Card title="Log from your phone or a script">
      <div style={stack}>
        <p style={{ color: C.muted, fontSize: 15 }}>
          Android: install Zuke from the browser menu, then share videos to it. iPhone: make a Shortcut that sends shared links here with a token.
        </p>
        <details>
        <summary style={{ color: C.accent, fontWeight: 600 }}>What to send</summary>
        <pre className="scroll-x" style={{ padding: 14, borderRadius: 12, background: C.sunken, fontSize: 13, margin: "8px 0" }}>{`POST ${origin}/api/ingest
Authorization: Bearer <token>
Content-Type: application/json

{"url": "https://youtu.be/..."}`}</pre>
        <p style={{ fontSize: 14, color: C.muted }}>Anything without a link works too: send title, seconds, category, and language.</p>
        </details>
        {made ? (
          <Secret label="New token" value={made} note="Copy it now. It is not shown again." />
        ) : (
          <form style={{ display: "flex", gap: 10, alignItems: "end" }} onSubmit={(e) => { e.preventDefault(); void run(async () => { setMade((await api<{ token: string }>("tokens", { body: { name } })).token); setName(""); router.refresh(); }); }}>
            <div style={{ flex: 1 }}><Field label="Name for a new token"><input className="field" placeholder="iPhone" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required /></Field></div>
            <button className="button" disabled={busy}>Create</button>
          </form>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        <ul>
          {tokens.map((t) => (
            <li key={t.id} style={{ display: "flex", alignItems: "center", gap: 10, borderTop: `1px solid ${C.line}`, padding: "8px 0" }}>
              <span style={{ flex: 1 }}>{t.name} <span style={{ color: C.muted, fontSize: 14 }}>{t.last_used ? `used ${t.last_used}` : "never used"}</span></span>
              <button type="button" className="button small danger" disabled={busy} onClick={() => run(async () => { await api(`tokens/${t.id}`, { method: "DELETE" }); setMade(null); router.refresh(); })}>Revoke</button>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

function Rules({ rules }: { rules: SettingsData["rules"] }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  if (rules.length === 0) return null;
  return (
    <Card title="Remembered language choices">
      <ul>
        {rules.map((r, i) => (
          <li key={r.id} style={{ display: "flex", alignItems: "center", gap: 10, borderTop: i ? `1px solid ${C.line}` : 0, padding: "8px 0" }}>
            <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
              {r.value}
              <span style={{ display: "block", color: C.muted, fontSize: 14 }}>
                {r.action === "skip" ? "Never tracked" : `Counts as ${languageName(r.language)}, except dubs`}{r.scope === "library" ? `, whole library${r.connection ? ` on ${r.connection}` : ""}` : ""}
              </span>
            </span>
            <button type="button" className="button small" disabled={busy} onClick={() => run(async () => { await api(`rules/${r.id}`, { method: "DELETE" }); router.refresh(); })}>Forget</button>
          </li>
        ))}
      </ul>
      {error && <Notice tone="error">{error}</Notice>}
    </Card>
  );
}

function People({ members, me }: { members: NonNullable<SettingsData["members"]>; me: string }) {
  const router = useRouter();
  const [link, setLink] = useState<{ label: string; url: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const make = (path: string, label: string) => run(async () => { const { token } = await api<{ token: string }>(path, { body: {} }); setLink({ label, url: `${location.origin}/invite?token=${token}` }); });
  return (
    <Card title="People">
      <div style={stack}>
        <ul>
          {members.map((m, i) => (
            <li key={m.id} style={{ borderTop: i ? `1px solid ${C.line}` : 0, padding: "10px 0", display: "grid", gap: 8 }}>
              <span>{m.username} <span style={{ color: C.muted, fontSize: 14 }}>{[m.is_admin ? "admin" : null, m.mfa ? "two-factor on" : "two-factor off"].filter(Boolean).join(", ")}</span></span>
              {m.id !== me && (
                <span style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <button type="button" className="button small" disabled={busy} onClick={() => make(`users/${m.id}/reset-link`, `Password reset link for ${m.username}`)}>Password reset link</button>
                  <button type="button" className="button small danger" disabled={busy} onClick={() => (confirming === m.id ? run(async () => { await api(`users/${m.id}`, { method: "DELETE" }); setConfirming(null); router.refresh(); }) : setConfirming(m.id))}>
                    {confirming === m.id ? "Really delete, with their whole log?" : "Delete"}
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
        {link && <Secret label={link.label} value={link.url} note="Works once, for three days." />}
        {error && <Notice tone="error">{error}</Notice>}
        <button type="button" className="button" style={{ justifySelf: "start" }} disabled={busy} onClick={() => make("invites", "Invitation link")}>Invite someone</button>
      </div>
    </Card>
  );
}

function Filling({ user }: { user: User }) {
  const router = useRouter();
  const [vessel, setVessel] = useState(user.vessel);
  const { error, run } = useAction();
  return (
    <Card title="What fills up each day">
      <VesselPicker row languages={user.languages.map((l) => l.language)} value={vessel} onChange={(id) => { setVessel(id); void run(async () => { await api("vessel", { body: { vessel: id } }); router.refresh(); }); }} />
      {error && <Notice tone="error">{error}</Notice>}
    </Card>
  );
}

export function Settings(props: SettingsData) {
  const router = useRouter();
  const { run } = useAction();
  const twoFactor = <TwoFactor user={props.user} required={props.mfaRequired} must={props.mustSetUpMfa} />;
  const signOut = <button type="button" className="button" onClick={() => run(async () => { await api("logout", { body: {} }); router.replace("/login"); router.refresh(); })}>Sign out of {props.user.username}</button>;
  if (props.mustSetUpMfa) return <div className="columns">{twoFactor}<div>{signOut}</div></div>;
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
        <Link href="/sources" className="button primary">Sources</Link>
        <Link href="/import" className="button">Import</Link>
        <a href="/api/export.csv" className="button">Export</a>
      </div>
      <div className="columns two" style={{ alignItems: "start" }}>
        <div className="columns"><Learning user={props.user} timezones={props.timezones} /><Filling user={props.user} /><Rules rules={props.rules} /><Tokens tokens={props.tokens} /></div>
        <div className="columns">{twoFactor}<Password />{props.members && <People members={props.members} me={props.user.id} />}<div>{signOut}</div></div>
      </div>
      <p style={{ marginTop: 28, fontSize: 14, color: C.muted }}>
        Word lookup uses <a href="https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project">JMdict</a>, property of the Electronic Dictionary Research and Development Group, under its <a href="https://www.edrdg.org/edrdg/licence.html">licence</a>.
        {props.dictionary && ` Loaded: ${props.dictionary}.`}
      </p>
    </>
  );
}
