"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { User } from "@/lib/auth";
import { RANGE_LABELS, RANGES, type Range } from "@/lib/categories";
import { together } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { samePart, WAYS } from "@/lib/places";
import type { Choice } from "@/lib/stats";
import { C } from "@/lib/theme";
import { api, ApiError } from "../api";
import { GoalSlider } from "../GoalSlider";
import { Icon, ICON } from "../Icon";
import { LanguageSelect } from "../LanguageSelect";
import { TimezoneSelect } from "../TimezoneSelect";
import { Segmented } from "../Choice";
import { Card, Empty, Field, Notice } from "../ui";
import { Quiet } from "../Lively";
import { clearStage } from "../Stage";
import { ssoNotice } from "../ssoNotice";
import { useAction } from "../useAction";
import { useSaver } from "../useSaver";
import { VesselPicker } from "../Vessel";

export type Token = { id: string; name: string; last_used: string | null };
export type Rule = { id: string; scope: string; value: string; action: string; language: string | null; connection: string | null };
export type Member = { id: string; username: string; is_admin: boolean; mfa: boolean; password: boolean };

const stack = { display: "grid", gap: 12 } as const;

/** Shown once, since only a hash of it is stored. */
function Secret({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  // The clipboard only works over https or on localhost, so the text itself can always be selected.
  const canCopy = typeof navigator !== "undefined" && Boolean(navigator.clipboard);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <Field label={label} help={note}><input className="field" readOnly value={value} onFocus={(e) => e.currentTarget.select()} style={{ fontFamily: "ui-monospace, monospace", fontSize: 16 }} /></Field>
      {canCopy && <button type="button" className="button small" style={{ justifySelf: "start" }} onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}><Icon d={copied ? ICON.check : ICON.copy} size={16} />{copied ? "Copied" : "Copy"}</button>}
    </div>
  );
}

function Recipe({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  // As above, but asked after the first render, because this one is also drawn on the server.
  const [canCopy, setCanCopy] = useState(false);
  useEffect(() => setCanCopy(Boolean(navigator.clipboard)), []);
  return (
    <div style={{ display: "grid", gap: 8, padding: 12, borderRadius: 12, background: C.sunken }}>
      <p style={{ fontSize: 14, color: C.text, overflowWrap: "anywhere", userSelect: "all", WebkitUserSelect: "all" }}>{text}</p>
      {canCopy && <button type="button" className="button small" style={{ justifySelf: "start" }} onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}><Icon d={copied ? ICON.check : ICON.copy} size={16} />{copied ? "Copied" : "Copy"}</button>}
    </div>
  );
}

const SAVE_AFTER = 600;

/** Saves by itself a moment after the last change, so a slider can move freely without a request for every step. */
export function Learning({ user }: { user: User }) {
  const [languages, setLanguages] = useState(user.languages);
  const [removing, setRemoving] = useState<string | null>(null);
  // Only what changed is sent, so this page cannot undo what another one did meanwhile. Null removes a language.
  const unsent = useRef(new Map<string, number | null>());
  const { save, saved, error } = useSaver(async () => {
    const changes = [...unsent.current];
    if (changes.length === 0) return;
    await api("settings", { body: { changes: changes.map(([language, goal_minutes]) => ({ language, goal_minutes })) } });
    for (const [language, goal] of changes) if (unsent.current.get(language) === goal) unsent.current.delete(language);
  }, SAVE_AFTER);
  const change = (language: string, goal: number | null) => {
    setLanguages((old) => (goal === null ? old.filter((l) => l.language !== language) : old.some((l) => l.language === language) ? old.map((l) => (l.language === language ? { ...l, goal_minutes: goal } : l)) : [...old, { language, goal_minutes: goal }]));
    unsent.current.set(language, goal);
    save(undefined);
  };
  return (
    <Card title="Each day" aside={<span role="status" style={{ fontSize: 13, color: C.good }}>{saved && "Saved"}</span>}>
      <div style={{ display: "grid", gap: 8 }}>
        {languages.map((l) => (
          <GoalSlider
            key={l.language} label={languageName(l.language)} minutes={l.goal_minutes}
            onChange={(minutes) => change(l.language, minutes)}
            aside={languages.length > 1 && (
              <button
                // Quiet until pressed, so two of them do not outshout the goals. The check takes the same spot, so the second tap lands on it.
                type="button" className={removing === l.language ? "round goal-remove armed" : "round goal-remove"}
                aria-label={removing === l.language ? `Stop tracking ${languageName(l.language)}` : `Remove ${languageName(l.language)}`} title={removing === l.language ? "Stop tracking" : "Remove"}
                onClick={() => { if (removing !== l.language) return setRemoving(l.language); setRemoving(null); change(l.language, null); }}
              >
                <Icon d={removing === l.language ? ICON.check : ICON.trash} weight={removing === l.language ? 2.6 : 2.2} />
              </button>
            )}
          />
        ))}
        <LanguageSelect aria-label="Add a language" extra={[{ value: "", label: "Add a language" }]} value="" onChange={(e) => { const v = e.target.value; if (v && !languages.some((l) => l.language === v)) change(v, 30); }} />
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Card>
  );
}

/** Which places add to the time, down to the way they are used, so that music can be left out while podcasts from the same app stay. */
export function Counting({ choices, show, english }: { choices: Choice[]; show: boolean; english: boolean }) {
  const [list, setList] = useState(choices);
  const [shown, setShown] = useState(show);
  const [englishCounts, setEnglishCounts] = useState(english);
  // Only what changed is sent, so a page left open cannot undo what was chosen on another device.
  const unsent = useRef<Choice[]>([]);
  const unsentRest = useRef<{ show_uncounted?: boolean; count_english_subtitles?: boolean }>({});
  const { save, saved, error } = useSaver(async () => {
    const counting = unsent.current, rest = unsentRest.current;
    unsent.current = [];
    unsentRest.current = {};
    try {
      await api("settings", { body: { ...rest, counting } });
    } catch (err) {
      unsent.current = [...counting.filter((c) => !unsent.current.some((u) => samePart(u, c))), ...unsent.current];
      unsentRest.current = { ...rest, ...unsentRest.current };
      throw err;
    }
  });
  const change = (choice: Choice) => {
    setList((old) => old.map((c) => (samePart(c, choice) ? choice : c)));
    unsent.current = [...unsent.current.filter((c) => !samePart(c, choice)), choice];
    save(undefined);
  };
  const toggle = (c: Choice, label: ReactNode) => (
    <label className="switch-row">
      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{label}</span>
      <input type="checkbox" role="switch" className="switch" checked={c.counts} onChange={(e) => change({ ...c, counts: e.target.checked })} />
    </label>
  );
  if (list.length === 0) return <Card><Quiet>Once something is logged, choose here whether it{"\u00a0"}counts.</Quiet></Card>;
  return (
    <div className="columns">
      {error && <Notice tone="error">{error}</Notice>}
      <Card style={{ padding: "6px 16px" }}>
        <ul className="switches">
          {[...Map.groupBy(list, (c) => c.place)].map(([place, ways]) => (
            <li key={place}>
              {ways.length === 1 ? toggle(ways[0]!, <>{place}{ways[0]!.way && ways[0]!.way !== "app" && <span style={{ color: C.muted }}> ({WAYS[ways[0]!.way].label})</span>}</>) : (
                <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                  <legend style={{ paddingTop: 8 }}>{place}</legend>
                  {ways.map((c) => <div key={c.way} style={{ paddingLeft: 14 }}>{toggle(c, c.way && WAYS[c.way].label)}</div>)}
                </fieldset>
              )}
            </li>
          ))}
        </ul>
      </Card>
      <Card style={{ padding: "6px 16px" }}>
        <label className="switch-row">
          <span>Videos with English{"\u00a0"}subtitles</span>
          <input type="checkbox" role="switch" className="switch" checked={englishCounts} onChange={(e) => { setEnglishCounts(e.target.checked); unsentRest.current.count_english_subtitles = e.target.checked; save(undefined); }} />
        </label>
      </Card>
      <Card style={{ padding: "6px 16px" }}>
        <label className="switch-row">
          <span>Show uncounted sources in{"\u00a0"}graphs<span style={{ display: "block", fontSize: 13, color: C.muted }}>In muted colors, never in{"\u00a0"}totals</span></span>
          <input type="checkbox" role="switch" className="switch" checked={shown} onChange={(e) => { setShown(e.target.checked); unsentRest.current.show_uncounted = e.target.checked; save(undefined); }} />
        </label>
      </Card>
      <span role="status" style={{ fontSize: 13, color: C.good, minHeight: 20 }}>{saved && "Saved"}</span>
    </div>
  );
}

export function Time({ user, timezones }: { user: User; timezones: string[] }) {
  const [timezone, setTimezone] = useState(user.timezone);
  const [hour, setHour] = useState(user.day_start_hour);
  const { save: send, saved, error } = useSaver((body: { timezone: string; day_start_hour: number }) => api("settings", { body }));
  const save = (zone: string, start: number) => {
    setTimezone(zone); setHour(start);
    send({ timezone: zone, day_start_hour: start });
  };
  return (
    <Card>
      <div style={{ ...stack, position: "relative" }}>
        {/* On the empty side of the first label, so nothing moves when it comes and goes. */}
        <span role="status" style={{ position: "absolute", right: 0, fontSize: 13, color: C.good }}>{saved && "Saved"}</span>
        <Field label="Time zone"><TimezoneSelect zones={timezones} value={timezone} onChange={(zone) => save(zone, hour)} /></Field>
        <Field label="New day starts at" help="Later counts a late night for the evening before.">
          <select className="field" value={hour} onChange={(e) => save(timezone, Number(e.target.value))}>
            {Array.from({ length: 7 }, (_, h) => <option key={h} value={h}>{h === 0 ? "Midnight" : together(`${h} am`)}</option>)}
          </select>
        </Field>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Card>
  );
}

export function TodayRange({ user }: { user: User }) {
  const [range, setRange] = useState(user.today_range);
  const { save, saved, error } = useSaver((body: { today_range: Range }) => api("settings", { body }));
  return (
    <Card>
      <div style={stack}>
        <Segmented fill label="Range Today opens with" value={range} onChange={(r) => { setRange(r); save({ today_range: r }); }} options={RANGES.map((r) => ({ value: r, label: RANGE_LABELS[r] }))} />
        {/* Kept to its own line, so the control above does not move when it comes and goes. */}
        <span role="status" style={{ fontSize: 13, color: C.good, minHeight: 20, marginTop: -6 }}>{saved && "Saved"}</span>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Card>
  );
}

export function Highlights({ everywhere }: { everywhere: boolean }) {
  const [chosen, setChosen] = useState(everywhere);
  const { save, saved, error } = useSaver((body: { highlight_everywhere: boolean }) => api("settings", { body }));
  return (
    <Card>
      <div style={stack}>
        <Segmented fill label="Highlight a saved word in" value={chosen} onChange={(on) => { setChosen(on); save({ highlight_everywhere: on }); }} options={[{ value: true, label: "All videos" }, { value: false, label: "Only where it was saved" }]} />
        <span role="status" style={{ fontSize: 13, color: C.good, minHeight: 20, marginTop: -6 }}>{saved && "Saved"}</span>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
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
  const problem = error && <Notice tone="error">{error}</Notice>;

  if (codes) {
    return (
      <Card title="Save your recovery codes">
        <div style={stack}>
          <p>Each one signs you in once if your phone is lost. Keep them in a password manager. They are not shown again.</p>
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
              {problem}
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
            <p style={{ fontSize: 14 }}>On this phone? <a href={setup.url}>Open your authenticator{"\u00a0"}app</a>, or type in this key: <code style={{ overflowWrap: "anywhere" }}>{setup.secret}</code></p>
            <Field label="Six digit code"><input className="field" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={input} onChange={(e) => setInput(e.target.value)} required /></Field>
            {problem}
            <button className="button primary" disabled={busy}>Turn on</button>
          </form>
        ) : (
          <>
            <p>Off. Turn this on if Zuke can be reached from the internet.</p>
            {problem}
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
      </div>
    </Card>
  );
}

export function Password() {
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

/**
 * Links this account to the identity provider, or unlinks it. The provider sends
 * the browser back here with `sso` in the address, which says how it went.
 */
export function SingleSignOn({ name, linked, passwords, hasPassword }: { name: string; linked: string | null; passwords: boolean; hasPassword: boolean }) {
  const router = useRouter();
  const [outcome, setOutcome] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  useEffect(() => {
    const said = new URLSearchParams(location.search).get("sso");
    if (!said) return;
    setOutcome(said);
    // Said once. Reloading the page should not say it again.
    history.replaceState(null, "", location.pathname);
  }, []);
  const notice = ssoNotice(outcome, name, true);
  return (
    <Card title="Single sign-on">
      <div style={stack}>
        {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
        {linked ? (
          <>
            <p>Linked to <strong>{linked}</strong> on {name}. Signing in with {name} skips Zuke's two-factor{"\u00a0"}code.</p>
            {hasPassword && passwords ? (
              <button type="button" className="button" style={{ justifySelf: "start" }} disabled={busy} onClick={() => run(async () => { await api("sso/unlink", { body: {} }); setOutcome(null); router.refresh(); })}>Unlink</button>
            ) : (
              <p style={{ color: C.muted, fontSize: 14 }}>{hasPassword ? "Signing in with a password is turned off here, so this link is the only way\u00a0in." : "This account has no password, so this link is the only way\u00a0in."}</p>
            )}
          </>
        ) : (
          <>
            <p>Sign in with {name} instead of a password.{passwords && " The password keeps working\u00a0too."}</p>
            <button type="button" className="button primary" style={{ justifySelf: "start" }} disabled={busy} onClick={() => run(async () => { location.assign((await api<{ url: string }>("sso/link", { body: {} })).url); })}>Link {name}</button>
          </>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Card>
  );
}

/** In place of the password and code cards, for an account made by single sign-on. */
export function NoPassword({ name }: { name: string | null }) {
  return (
    <Card title="Password">
      <p>None. This account signs in with {name ?? "single sign-on"} only. An admin can send a password reset link to add{"\u00a0"}one.</p>
    </Card>
  );
}

/** One set of instructions, closed until wanted. Opening one closes the others. */
function Guide({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <details className="guide" name="guide">
      <summary><span><strong>{title}</strong><span>{note}</span></span></summary>
      <div className="guide-body">{children}</div>
    </details>
  );
}

const FROM_SHARE_SHEET = "Show it in the share sheet, and accept URLs and text. Get the URLs from the shortcut input and keep the first one. If there is no input, use the clipboard.";

export function Tokens({ tokens }: { tokens: Token[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  // Known only in the browser, so it is filled in after the first render.
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(location.origin), []);
  const [made, setMade] = useState<string | null>(null);
  const [shortcut, setShortcut] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const create = async (name: string) => { const { token } = await api<{ token: string }>("tokens", { body: { name } }); router.refresh(); return token; };
  const add = <p>In the Shortcuts app, tap{"\u00a0"}+ and paste this description.</p>;
  return (
    <div className="columns">
      <Card style={{ padding: 0, overflow: "hidden" }}>
        <Guide title="Watch in Zuke" note="iPhone: share a video to open it here">
          {add}
          <Recipe text={`Make a shortcut named Watch in Zuke. ${FROM_SHARE_SHEET} URL encode that link. Then open the URL ${origin}/watch?url= with the encoded link added directly to the end. Do not ask me anything and do not show a result.`} />
          <p>iOS opens links in Safari instead of the Home{"\u00a0"}Screen app, so sign in there{"\u00a0"}once.</p>
        </Guide>
        <Guide title="Log to Zuke" note="iPhone: log a video without opening Zuke">
          {shortcut ? (
            <>
              {add}
              <Recipe text={`Make a shortcut named Log to Zuke. ${FROM_SHARE_SHEET} Then use Get Contents of URL on ${origin}/api/ingest with the method POST, a header named Authorization with the value Bearer ${shortcut}, and a JSON request body with one text field named url set to that link. From the dictionary it returns, get the value for message and show it as a notification. Do not ask me anything.`} />
              <p>It includes a key that can only add to your log. Copy it now, because it is not shown{"\u00a0"}again.</p>
            </>
          ) : (
            <>
              <p>Logs the whole length of the video. The instructions include a key made for this phone.</p>
              <button type="button" className="button primary" style={{ justifySelf: "start" }} disabled={busy || !origin} onClick={() => void run(async () => setShortcut(await create("iPhone shortcut")))}>Make the instructions</button>
            </>
          )}
        </Guide>
        <Guide title="Android" note="Share videos straight to Zuke">
          <p>Install Zuke from the browser menu. It then shows up when sharing a{"\u00a0"}video.</p>
        </Guide>
        <Guide title="Custom script" note="Log anything from another program">
          <p>Send this with a token. Without a link, send title, seconds, category, and language.</p>
          <pre className="scroll-x" style={{ padding: 14, borderRadius: 12, background: C.sunken, color: C.text, fontSize: 13, margin: 0 }}>{`POST ${origin}/api/ingest
Authorization: Bearer <token>
Content-Type: application/json

{"url": "https://youtu.be/..."}`}</pre>
          {made ? (
            <Secret label="New token" value={made} note="Copy it now. It is not shown again." />
          ) : (
            <form style={{ display: "flex", gap: 10, alignItems: "end" }} onSubmit={(e) => { e.preventDefault(); void run(async () => { setMade(await create(name)); setName(""); }); }}>
              <div style={{ flex: 1, minWidth: 0 }}><Field label="Name for a new token"><input className="field" placeholder="Home server" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required /></Field></div>
              <button className="button" disabled={busy}>Create</button>
            </form>
          )}
        </Guide>
      </Card>
      {error && <Notice tone="error">{error}</Notice>}
      {tokens.length > 0 && (
        <Card title="Tokens in use" style={{ paddingBottom: 8 }}>
          <ul>
            {tokens.map((t, i) => (
              <li key={t.id} style={{ display: "flex", alignItems: "center", gap: 10, borderTop: i ? `1px solid ${C.line}` : 0, padding: "8px 0" }}>
                <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{t.name} <span style={{ color: C.muted, fontSize: 14 }}>{t.last_used ? `used ${t.last_used}` : "never used"}</span></span>
                <button type="button" className="button small danger" disabled={busy} onClick={() => run(async () => { await api(`tokens/${t.id}`, { method: "DELETE" }); setMade(null); setShortcut(null); router.refresh(); })}>Revoke</button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

export function Rules({ rules, languages }: { rules: Rule[]; languages: string[] }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const change = (id: string, choice: string) => run(async () => { await api(`rules/${id}`, { method: "PATCH", body: { choice } }); router.refresh(); });
  if (rules.length === 0) return <Card><Empty>None yet. When the audio language of a show is unclear, Zuke asks once and remembers the answer here.</Empty></Card>;
  return (
    <Card style={{ padding: "8px 16px" }}>
      <ul>
        {rules.map((r, i) => (
          <li key={r.id} style={{ display: "flex", alignItems: "center", gap: 10, borderTop: i ? `1px solid ${C.line}` : 0, padding: "8px 0" }}>
            {/* One row each, now that Forget is an icon. The name takes what the controls leave and wraps there. */}
            <span style={{ flex: "1 1 0", minWidth: 0, overflowWrap: "anywhere" }}>
              {r.value}
              {r.scope === "library" && <span style={{ display: "block", color: C.muted, fontSize: 14 }}>Whole library{r.connection ? ` on\u00a0${r.connection}` : ""}</span>}
            </span>
            <span style={{ display: "flex", gap: 8, flex: "none" }}>
              <select className="field" aria-label={`What ${r.value} counts as`} disabled={busy} value={r.action === "skip" ? "skip" : r.language ?? ""} onChange={(e) => change(r.id, e.target.value)}
                style={{ width: "auto", minHeight: 40, padding: "6px 30px 6px 10px", backgroundPosition: "right 8px center" }}>
                {/* A language no longer being learned stays visible, so the list says what the rule does now. */}
                {[...languages, ...(r.language && !languages.includes(r.language) ? [r.language] : [])].map((l) => <option key={l} value={l} disabled={!languages.includes(l)}>{languageName(l)}</option>)}
                <option value="skip">Not counted</option>
              </select>
              <button type="button" className="button small bare" aria-label={`Forget ${r.value}`} title="Forget" disabled={busy} style={{ color: C.muted }} onClick={() => run(async () => { await api(`rules/${r.id}`, { method: "DELETE" }); router.refresh(); })}>
                <Icon d={ICON.trash} />
              </button>
            </span>
          </li>
        ))}
      </ul>
      {error && <Notice tone="error">{error}</Notice>}
    </Card>
  );
}

export function People({ members, me }: { members: Member[]; me: string }) {
  const router = useRouter();
  const [link, setLink] = useState<{ label: string; url: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const make = (path: string, label: string) => run(async () => { const { token } = await api<{ token: string }>(path, { body: {} }); setLink({ label, url: `${location.origin}/invite?token=${token}` }); });
  return (
    <Card>
      <div style={stack}>
        <ul style={{ marginTop: -10 }}>
          {members.map((m, i) => (
            <li key={m.id} style={{ borderTop: i ? `1px solid ${C.line}` : 0, padding: "10px 0", display: "grid", gap: 8 }}>
              <span style={{ overflowWrap: "anywhere" }}>{m.username} <span style={{ color: C.muted, fontSize: 14 }}>{confirming === m.id ? "Their whole log goes too" : [m.is_admin ? "admin" : null, !m.password ? "single sign-on only" : m.mfa ? "two-factor on" : "two-factor off"].filter(Boolean).join(", ")}</span></span>
              {m.id !== me && (
                <span style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <button type="button" className="button small" disabled={busy} onClick={() => make(`users/${m.id}/reset-link`, `Password reset link for ${m.username}`)}>Password reset link</button>
                  <button type="button" className="button small danger" disabled={busy} onClick={() => (confirming === m.id ? run(async () => { await api(`users/${m.id}`, { method: "DELETE" }); setConfirming(null); router.refresh(); }) : setConfirming(m.id))}>
                    {confirming === m.id ? "Confirm?" : "Delete"}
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

export function Filling({ user }: { user: User }) {
  const [vessel, setVessel] = useState(user.vessel);
  const { save, saved, error } = useSaver((id: string) => api("vessel", { body: { vessel: id } }));
  // An iPhone keeps the icon an app was added with. This only exists there, and says whether Zuke was opened from the home screen.
  const [onHomeScreen, setOnHomeScreen] = useState(false);
  useEffect(() => setOnHomeScreen((navigator as { standalone?: boolean }).standalone === true), []);
  return (
    <Card title="Container">
      <VesselPicker row languages={user.languages.map((l) => l.language)} value={vessel} onChange={(id) => { setVessel(id); save(id); }} />
      {saved && onHomeScreen && <p role="status" style={{ fontSize: 13, color: C.muted, marginTop: 6 }}>To update the Home{"\u00a0"}Screen icon, remove Zuke and add it{"\u00a0"}again.</p>}
      {error && <Notice tone="error">{error}</Notice>}
    </Card>
  );
}

/** For what an ended session should not stand in the way of, since both of these lead to signing in again. */
const evenSignedOut = (err: unknown) => { if (!(err instanceof ApiError && err.status === 401)) throw err; };
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });
/** Under a row of the settings list, whose edges the row itself fills. The last one would open behind the tab bar, so it scrolls clear of it. */
const RowError = ({ children }: { children: string | null }) => (children ? <div ref={intoView} style={{ margin: "2px 14px 12px", scrollMarginBottom: "calc(84px + var(--safe-bottom))" }}><Notice tone="error">{children}</Notice></div> : null);

/**
 * Does what a browser's hard refresh does. An app on a home screen has no such
 * button, and an iPhone can keep showing an old copy for days.
 */
export function Reload({ className }: { className?: string }) {
  const { busy, error, run } = useAction();
  return (
    <>
      <button
        type="button" className={className} disabled={busy}
        onClick={() => void run(async () => {
          // The answer tells the browser to empty its cache for this site. Older ones ignore that, so everything on the page is also fetched again by hand.
          await api("reload", { body: {} }).catch(evenSignedOut);
          const files = performance.getEntriesByType("resource").map((r) => r.name).filter((url) => url.startsWith(location.origin) && !url.includes("/api/"));
          await Promise.allSettled([location.href, ...new Set(files)].map((url) => fetch(url, { cache: "reload" })));
          location.reload();
        })}
      >
        <span>{busy ? "Reloading" : "Reload Zuke"}</span>
        <span className="one-line" style={{ color: C.muted, textAlign: "right" }}>Gets the newest version</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ color: C.muted }}><path d="M20 12a8 8 0 1 1-2.4-5.7M20 3v5h-5" /></svg>
      </button>
      <RowError>{error}</RowError>
    </>
  );
}

export function SignOut({ username, className }: { username: string; className?: string }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={() => void run(async () => { await api("logout", { body: {} }).catch(evenSignedOut); clearStage(); router.replace("/login"); router.refresh(); })}>
        <span className="one-line">Sign out of {username}</span>
        {/* The last column in a settings row, which lines it up with the icons above. A plain button ignores it. */}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ color: C.muted, gridColumn: 3 }}><path d={ICON.signOut} /></svg>
      </button>
      <RowError>{error}</RowError>
    </>
  );
}
