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
import { ICON } from "../Icon";
import { LanguageSelect } from "../LanguageSelect";
import { TimezoneSelect, zoneLabel } from "../TimezoneSelect";
import { Segmented } from "../Choice";
import { Action, Actions, CopyButton, Pick, RemoveTool } from "../Tools";
import { Card, Empty, Field, Notice, RowMark } from "../ui";
import { Quiet } from "../Lively";
import { clearStage } from "../Stage";
import { ssoNotice } from "../ssoNotice";
import { Unfold } from "../Unfold";
import { useAction } from "../useAction";
import { HomeScreenNote } from "../HomeScreenNote";
import { useSaver } from "../useSaver";
import { VesselPicker } from "../Vessel";

export type Token = { id: string; name: string; last_used: string | null };
type Remembering = { id: string; scope: string; value: string; connection: string | null };
export type Rule = Remembering & { action: string; language: string | null };
export type SubtitleChoice = Remembering & { language: string };
export type Member = { id: string; username: string; is_admin: boolean; mfa: boolean; password: boolean };

const stack = { display: "grid", gap: 12 } as const;

/** Shown once, since only a hash of it is stored. */
function Secret({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <Field label={label} help={note}><input className="field" readOnly value={value} onFocus={(e) => e.currentTarget.select()} style={{ fontFamily: "ui-monospace, monospace", fontSize: 16 }} /></Field>
      <CopyButton key={value} text={value} />
    </div>
  );
}

function Recipe({ text }: { text: string }) {
  return (
    <div style={{ display: "grid", gap: 8, padding: 12, borderRadius: 12, background: C.sunken }}>
      <p style={{ fontSize: 14, color: C.text, overflowWrap: "anywhere", userSelect: "all", WebkitUserSelect: "all" }}>{text}</p>
      <CopyButton text={text} />
    </div>
  );
}

const SAVE_AFTER = 600;

/** Saves by itself a moment after the last change, so a slider can move freely without a request for every step. */
export function Learning({ user }: { user: User }) {
  const [languages, setLanguages] = useState(user.languages);
  // Only what changed is sent, so this page cannot undo what another one did meanwhile. Null removes a language.
  const unsent = useRef(new Map<string, number | null>());
  const { save, error } = useSaver(async () => {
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
    <Card title="Each day">
      <div style={{ display: "grid", gap: 8 }}>
        {languages.map((l) => (
          <GoalSlider
            key={l.language} label={languageName(l.language)} minutes={l.goal_minutes}
            onChange={(minutes) => change(l.language, minutes)}
            aside={languages.length > 1 && <RemoveTool of={languageName(l.language)} onRemove={() => change(l.language, null)} />}
          />
        ))}
        <LanguageSelect aria-label="Add a language" extra={[{ value: "", label: "Add a language" }]} value="" onChange={(e) => { const v = e.target.value; if (v && !languages.some((l) => l.language === v)) change(v, 30); }} />
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Card>
  );
}

/** Which places add to the time, down to the way they are used, so that music can be left out while podcasts from the same app stay. */
export function Counting({ choices, show, english, asks }: { choices: Choice[]; show: boolean; english: boolean; asks: boolean }) {
  const [list, setList] = useState(choices);
  const [shown, setShown] = useState(show);
  const [englishCounts, setEnglishCounts] = useState(english);
  const [asking, setAsking] = useState(asks);
  // Only what changed is sent, so a page left open cannot undo what was chosen on another device.
  const unsent = useRef<Choice[]>([]);
  const unsentRest = useRef<{ show_uncounted?: boolean; count_english_subtitles?: boolean; ask_subtitles?: boolean }>({});
  const { save, error } = useSaver(async () => {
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
        <ul className="switches">
          <li>
            <label className="switch-row">
              <span>Videos with English{"\u00a0"}subtitles</span>
              <input type="checkbox" role="switch" className="switch" checked={englishCounts} onChange={(e) => { setEnglishCounts(e.target.checked); unsentRest.current.count_english_subtitles = e.target.checked; save(undefined); }} />
            </label>
          </li>
          <li>
            <label className="switch-row">
              <span>Ask about unknown{"\u00a0"}subtitles<span style={{ display: "block", fontSize: 13, color: C.muted }}>In Review, when a source does not{"\u00a0"}say</span></span>
              <input type="checkbox" role="switch" className="switch" checked={asking} onChange={(e) => { setAsking(e.target.checked); unsentRest.current.ask_subtitles = e.target.checked; save(undefined); }} />
            </label>
          </li>
        </ul>
      </Card>
      <Card style={{ padding: "6px 16px" }}>
        <label className="switch-row">
          <span>Show uncounted sources in{"\u00a0"}graphs<span style={{ display: "block", fontSize: 13, color: C.muted }}>In muted colors, never in{"\u00a0"}totals</span></span>
          <input type="checkbox" role="switch" className="switch" checked={shown} onChange={(e) => { setShown(e.target.checked); unsentRest.current.show_uncounted = e.target.checked; save(undefined); }} />
        </label>
      </Card>
    </div>
  );
}

const startOf = (hour: number) => (hour === 0 ? "Midnight" : together(`${hour} am`));

export function Time({ user, timezones }: { user: User; timezones: string[] }) {
  const [timezone, setTimezone] = useState(user.timezone);
  const [hour, setHour] = useState(user.day_start_hour);
  const { save: send, error } = useSaver((body: { timezone: string; day_start_hour: number }) => api("settings", { body }));
  const save = (zone: string, start: number) => {
    setTimezone(zone); setHour(start);
    send({ timezone: zone, day_start_hour: start });
  };
  return (
    <Card style={{ paddingBlock: 4 }}>
      <Pick label="Time zone" value={zoneLabel(timezone)}><TimezoneSelect className="" zones={timezones} value={timezone} onChange={(zone) => save(zone, hour)} /></Pick>
      <div style={{ borderTop: `1px solid ${C.line}`, paddingBottom: 12 }}>
        <Pick label="New day starts at" value={startOf(hour)}>
          <select value={hour} aria-describedby="day-start" onChange={(e) => save(timezone, Number(e.target.value))}>
            {Array.from({ length: 7 }, (_, h) => <option key={h} value={h}>{startOf(h)}</option>)}
          </select>
        </Pick>
        <p id="day-start" style={{ fontSize: 13, color: C.muted, textWrap: "pretty" }}>Decides which day something counts for. Later counts a late night for the evening before.</p>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </Card>
  );
}

/** The name of a control that is several buttons, which a label cannot be around. */
const Named = ({ name, children }: { name: string; children: ReactNode }) => <div style={{ display: "grid", gap: 6 }}><span aria-hidden style={{ fontSize: 14, fontWeight: 600 }}>{name}</span>{children}</div>;

export function TodayRange({ user }: { user: User }) {
  const [range, setRange] = useState(user.today_range);
  const { save, error } = useSaver((body: { today_range: Range }) => api("settings", { body }));
  return (
    <Card>
      <div style={stack}>
        <Named name="Today opens with"><Segmented fill label="Range Today opens with" value={range} onChange={(r) => { setRange(r); save({ today_range: r }); }} options={RANGES.map((r) => ({ value: r, label: RANGE_LABELS[r] }))} /></Named>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Card>
  );
}

export function Highlights({ everywhere }: { everywhere: boolean }) {
  const [chosen, setChosen] = useState(everywhere);
  const { save, error } = useSaver((body: { highlight_everywhere: boolean }) => api("settings", { body }));
  return (
    <Card>
      <div style={stack}>
        <Named name="Highlight saved words in"><Segmented fill label="Highlight saved words in" value={chosen} onChange={(on) => { setChosen(on); save({ highlight_everywhere: on }); }} options={[{ value: true, label: "All videos" }, { value: false, label: "Only where saved" }]} /></Named>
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
function Guide({ title, note, open, onToggle, children }: { title: string; note: string; open: string | null; onToggle: (title: string | null) => void; children: ReactNode }) {
  const on = open === title;
  return (
    <div className="guide">
      <button type="button" aria-expanded={on} onClick={() => onToggle(on ? null : title)}><span><strong>{title}</strong><span>{note}</span></span><RowMark d={ICON.more} /></button>
      <Unfold open={on}><div className="guide-body">{children}</div></Unfold>
    </div>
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
  const [open, setOpen] = useState<string | null>(null);
  const guides = { open, onToggle: setOpen };
  const { busy, error, run } = useAction();
  const create = async (name: string) => { const { token } = await api<{ token: string }>("tokens", { body: { name } }); router.refresh(); return token; };
  const add = <p>In the Shortcuts app, tap{"\u00a0"}+ and paste this description.</p>;
  return (
    <div className="columns">
      <Card style={{ padding: 0, overflow: "hidden" }}>
        <Guide title="Watch in Zuke" note="iPhone: share a video to open it here" {...guides}>
          {add}
          <Recipe text={`Make a shortcut named Watch in Zuke. ${FROM_SHARE_SHEET} URL encode that link. Then open the URL ${origin}/watch?url= with the encoded link added directly to the end. Do not ask me anything and do not show a result.`} />
          <p>iOS opens links in Safari instead of the Home{"\u00a0"}Screen app, so sign in there{"\u00a0"}once.</p>
        </Guide>
        <Guide title="Log to Zuke" note="iPhone: log a video without opening Zuke" {...guides}>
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
        <Guide title="Android" note="Share videos straight to Zuke" {...guides}>
          <p>Install Zuke from the browser menu. It then shows up when sharing a{"\u00a0"}video.</p>
        </Guide>
        <Guide title="Custom script" note="Log anything from another program" {...guides}>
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
          <ul className="rows">
            {tokens.map((t) => (
              <li key={t.id} className="fixed-row">
                <Facts name={t.name} facts={t.last_used ? together(`used ${t.last_used}`) : "never used"} />
                <Actions tools={<RemoveTool verb="Revoke" of={t.name} disabled={busy} onRemove={() => void run(async () => { await api(`tokens/${t.id}`, { method: "DELETE" }); setMade(null); setShortcut(null); router.refresh(); })} />} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** What a row that does not open says: a name, and what is known about it underneath. */
const Facts = ({ name, facts }: { name: ReactNode; facts: ReactNode }) => <span className="facts"><span>{name}</span>{facts && <small>{facts}</small>}</span>;

/** Answers Zuke remembers, each with what it says and a way to forget it. `path` is where they are changed. */
function Remembered({ path, title, rules, label, value, options }: { path: string; title?: string; rules: Remembering[]; label: (name: string) => string; value: (id: string) => string; options: (id: string) => ReactNode }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  return (
    <Card title={title} style={{ padding: title ? "16px 16px 4px" : "4px 16px" }}>
      <ul className="rows first-plain">
        {rules.map((r) => (
          <li key={r.id} className="fixed-row">
            <Facts name={r.value} facts={r.scope === "library" && `Whole library${r.connection ? ` on\u00a0${r.connection}` : ""}`} />
            <span className="plain-select" style={{ fontSize: 14 }}>
              <select aria-label={label(r.value)} disabled={busy} value={value(r.id)} onChange={(e) => { const choice = e.target.value; void run(async () => { await api(`${path}/${r.id}`, { method: "PATCH", body: { choice } }); router.refresh(); }); }}>{options(r.id)}</select>
            </span>
            <Actions tools={<RemoveTool verb="Forget" of={r.value} disabled={busy} onRemove={() => void run(async () => { await api(`${path}/${r.id}`, { method: "DELETE" }); router.refresh(); })} />} />
          </li>
        ))}
      </ul>
      {error && <Notice tone="error">{error}</Notice>}
    </Card>
  );
}

export function Rules({ rules, subtitles, languages }: { rules: Rule[]; subtitles: SubtitleChoice[]; languages: string[] }) {
  if (rules.length + subtitles.length === 0) return <Card><Empty>None yet. When the audio language of a show is unclear, Zuke asks once and remembers the answer here.</Empty></Card>;
  const rule = new Map(rules.map((r) => [r.id, r])), subtitle = new Map(subtitles.map((r) => [r.id, r.language]));
  return (
    <div className="columns">
      {rules.length > 0 && (
        <Remembered path="rules" rules={rules} label={(name) => `What ${name} counts as`} value={(id) => { const { action, language } = rule.get(id)!; return action === "skip" ? "skip" : language ?? ""; }} options={(id) => {
          const { language } = rule.get(id)!;
          return (
            <>
              {/* A language no longer being learned stays visible, so the list says what the rule does now. */}
              {[...languages, ...(language && !languages.includes(language) ? [language] : [])].map((l) => <option key={l} value={l} disabled={!languages.includes(l)}>{languageName(l)}</option>)}
              <option value="skip">Not counted</option>
            </>
          );
        }} />
      )}
      {subtitles.length > 0 && (
        <Remembered path="subtitle-rules" title="Subtitles" rules={subtitles} label={(name) => `Subtitles of ${name}`} value={(id) => subtitle.get(id)!}
          options={(id) => [...new Set(["none", ...languages, "en", subtitle.get(id)!])].map((l) => <option key={l} value={l}>{l === "none" ? "None" : languageName(l)}</option>)} />
      )}
    </div>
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
        <ul className="rows first-plain" style={{ marginTop: -8 }}>
          {members.map((m) => (
            <li key={m.id} className="fixed-row">
              <Facts name={m.username} facts={confirming === m.id ? "Their whole log goes too" : [m.is_admin ? "admin" : null, !m.password ? "single sign-on only" : m.mfa ? "two-factor on" : "two-factor off"].filter(Boolean).join(", ")} />
              {m.id !== me && (
                <Actions tools={<RemoveTool verb="Delete" of={m.username} disabled={busy} onAsk={(asking) => setConfirming(asking ? m.id : null)} onRemove={() => void run(async () => { await api(`users/${m.id}`, { method: "DELETE" }); setConfirming(null); router.refresh(); })} />}>
                  <Action aria-label={`Password reset link for ${m.username}`} disabled={busy} onClick={() => make(`users/${m.id}/reset-link`, `Password reset link for ${m.username}`)}><span className="wide-text">Password </span><span className="starts">reset{"\u00a0"}link</span></Action>
                </Actions>
              )}
            </li>
          ))}
        </ul>
        {link && <Secret label={link.label} value={link.url} note="Works once, for three days." />}
        {error && <Notice tone="error">{error}</Notice>}
        <Action icon={ICON.plus} style={{ justifySelf: "start", marginBlock: -8 }} disabled={busy} onClick={() => make("invites", "Invitation link")}>Invite someone</Action>
      </div>
    </Card>
  );
}

export function Filling({ user }: { user: User }) {
  const [vessel, setVessel] = useState(user.vessel);
  const { save, saved, error } = useSaver((id: string) => api("vessel", { body: { vessel: id } }));
  return (
    <Card title="Container">
      <VesselPicker row languages={user.languages.map((l) => l.language)} value={vessel} onChange={(id) => { setVessel(id); save(id); }} />
      {saved && <HomeScreenNote />}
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
        <RowMark d={ICON.reload} />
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
        <RowMark d={ICON.signOut} />
      </button>
      <RowError>{error}</RowError>
    </>
  );
}
