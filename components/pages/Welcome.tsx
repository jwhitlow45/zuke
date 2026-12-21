"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { User } from "@/lib/auth";
import type { ConnectionView } from "@/lib/connections";
import { duration } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { C } from "@/lib/theme";
import { api } from "../api";
import { LanguageSelect } from "../LanguageSelect";
import { TimezoneSelect } from "../TimezoneSelect";
import { Card, Field, Notice } from "../ui";
import { useAction } from "../useAction";
import { VesselPicker } from "../Vessel";
import { TwoFactor } from "./Settings";
import { Sources } from "./Sources";

/** Written out, because servers and browsers know different sets of native names. */
const COMMON = [
  ["ja", "日本語"], ["ko", "한국어"], ["zh", "中文"], ["es", "Español"], ["fr", "Français"], ["de", "Deutsch"],
  ["it", "Italiano"], ["pt", "Português"], ["ru", "Русский"], ["vi", "Tiếng Việt"], ["th", "ไทย"], ["tr", "Türkçe"],
] as const;

type Goal = { language: string; goal_minutes: number };
type Props = { user: User; timezones: string[]; connections: ConnectionView[]; members: { id: string; username: string }[] };

function Languages({ value, onChange }: { value: Goal[]; onChange: (next: Goal[]) => void }) {
  const has = (code: string) => value.some((l) => l.language === code);
  const toggle = (code: string) => onChange(has(code) ? value.filter((l) => l.language !== code) : [...value, { language: code, goal_minutes: 60 }]);
  const others = value.filter((l) => !COMMON.some(([code]) => code === l.language)).map((l) => [l.language, ""] as const);
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 8 }}>
        {[...COMMON, ...others].map(([code, native]) => (
          <button type="button" key={code} className="tile" aria-pressed={has(code)} onClick={() => toggle(code)}>
            <strong lang={native ? code : undefined}>{native || languageName(code)}</strong>
            <span style={{ fontSize: 13, color: C.muted }}>{languageName(code)}</span>
          </button>
        ))}
      </div>
      <Field label="Something else"><LanguageSelect extra={[{ value: "", label: "Choose one" }]} value="" onChange={(e) => e.target.value && !has(e.target.value) && toggle(e.target.value)} /></Field>
    </div>
  );
}

function Goals({ value, onChange }: { value: Goal[]; onChange: (next: Goal[]) => void }) {
  return (
    <div style={{ display: "grid", gap: 12 }}>
      {value.map((l) => (
        <Card key={l.language}>
          <label style={{ display: "grid", gap: 4 }}>
            <span style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
              <span><strong>{languageName(l.language)}</strong> <span style={{ fontSize: 14, color: C.muted }}>{l.goal_minutes ? `${Math.round((l.goal_minutes * 365) / 60).toLocaleString("en")} hours a year` : "still tracked"}</span></span>
              <strong style={{ fontSize: 28, letterSpacing: "-0.03em" }}>{l.goal_minutes ? duration(l.goal_minutes * 60) : "No goal"}</strong>
            </span>
            <input
              type="range" min={0} max={480} step={15} value={l.goal_minutes} aria-valuetext={l.goal_minutes ? `${duration(l.goal_minutes * 60)} a day` : "No goal"}
              onChange={(e) => onChange(value.map((x) => (x === l ? { ...x, goal_minutes: Number(e.target.value) } : x)))}
            />
          </label>
        </Card>
      ))}
    </div>
  );
}

/** The questions asked once, right after an account is made. Each answer is saved on the way to the next, so leaving halfway loses nothing. */
export function Welcome({ user, timezones, connections, members }: Props) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [languages, setLanguages] = useState<Goal[]>(user.languages);
  const [vessel, setVessel] = useState(user.vessel);
  const [timezone, setTimezone] = useState(user.timezone);
  const [hour, setHour] = useState(user.day_start_hour);
  const { busy, error, setError, run } = useAction();
  const codes = languages.map((l) => l.language);

  const saveSettings = () => api("settings", { body: { timezone, day_start_hour: hour, languages } });
  const steps: { title: string; note?: string; body: ReactNode; save?: () => Promise<unknown>; optional?: boolean }[] = [
    { title: "What are you learning?", note: "Only these languages are counted. Choose as many as you like.", body: <Languages value={languages} onChange={setLanguages} />, save: saveSettings },
    { title: "How much each day?", note: "Watching, listening, reading, and study all count toward it.", body: <Goals value={languages} onChange={setLanguages} />, save: saveSettings },
    { title: "What do you want to fill?", note: "It fills up as you get closer to the day's goal.", body: <VesselPicker languages={codes} value={vessel} onChange={setVessel} />, save: () => api("vessel", { body: { vessel } }) },
    {
      title: "When does your day start?", note: "If you often watch past midnight, a later start counts it for the evening before.", save: saveSettings,
      body: (
        <Card>
          <div className="pair">
            <Field label="Time zone">
              <TimezoneSelect zones={timezones} value={timezone} onChange={setTimezone} />
            </Field>
            <Field label="New day starts at">
              <select className="field" value={hour} onChange={(e) => setHour(Number(e.target.value))}>
                {Array.from({ length: 7 }, (_, h) => <option key={h} value={h}>{h === 0 ? "Midnight" : `${h} am`}</option>)}
              </select>
            </Field>
          </div>
        </Card>
      ),
    },
    { title: "What do you use?", note: "Each one you connect tracks itself from then on. More can be added later in Settings.", optional: connections.length === 0, body: <Sources connections={connections} languages={codes} members={members} me={user.id} /> },
    ...(user.mfa ? [] : [{ title: "Can strangers reach it?", note: "If this Zuke is open to the internet, protect your account with a code from your phone. On a private network you can skip this.", optional: true, body: <TwoFactor user={user} required={false} must={false} onDone={() => void finish()} /> }]),
  ];
  const current = steps[Math.min(step, steps.length - 1)]!;
  const last = step >= steps.length - 1;

  const finish = () => run(async () => { await api("welcome", { body: {} }); router.replace("/"); router.refresh(); });
  const next = () => (last ? finish() : run(async () => { await current.save?.(); setStep(step + 1); }));

  // Moves the page and the screen reader to the new question. Not on arrival, where nothing has changed yet.
  const heading = useRef<HTMLHeadingElement>(null);
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) {
      window.scrollTo({ top: 0 });
      heading.current?.focus({ preventScroll: true });
    }
    arrived.current = true;
  }, [step]);

  return (
    <main className="welcome">
      <div role="progressbar" aria-label="Setup" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={step + 1} aria-valuetext={`Step ${step + 1} of ${steps.length}`} style={{ display: "flex", gap: 4, marginBottom: 18 }}>
        {steps.map((s, i) => <span key={s.title} style={{ flex: 1, height: 4, borderRadius: 4, background: i <= step ? C.accent : C.line }} />)}
      </div>
      <h1 ref={heading} tabIndex={-1} style={{ fontSize: 26, outline: "none" }}>{current.title}</h1>
      {current.note && <p style={{ color: C.muted, margin: "4px 0 16px" }}>{current.note}</p>}
      {current.body}
      {error && <div style={{ marginTop: 12 }}><Notice tone="error">{error}</Notice></div>}
      <div className="welcome-actions">
        {step > 0 && <button type="button" className="button" disabled={busy} onClick={() => { setError(null); setStep(step - 1); }}>Back</button>}
        <button type="button" className={current.optional ? "button" : "button primary"} style={{ flex: 1 }} disabled={busy || languages.length === 0} onClick={() => void next()}>
          {last ? (current.optional ? "Skip and finish" : "Finish") : current.optional ? "Skip for now" : "Next"}
        </button>
      </div>
    </main>
  );
}
