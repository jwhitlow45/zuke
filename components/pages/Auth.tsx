"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { C } from "@/lib/theme";
import { api } from "../api";
import { Tiny } from "../Lively";
import { Card, Field, Notice } from "../ui";
import { useAction } from "../useAction";

function Frame({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 16 }}>
      <div style={{ width: "100%", maxWidth: 400 }}>
        <p style={{ fontWeight: 800, fontSize: 22, letterSpacing: "-0.03em", marginBottom: 14, display: "flex", alignItems: "end" }}><Tiny size={34} />Zuke</p>
        <Card>
          <h1 style={{ fontSize: 24, marginBottom: note ? 6 : 18 }}>{title}</h1>
          {note && <p style={{ color: C.muted, marginBottom: 18 }}>{note}</p>}
          {children}
        </Card>
      </div>
    </main>
  );
}

const form = { display: "grid", gap: 16 } as const;
const fields = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
};

export function Login({ next }: { next: string }) {
  const router = useRouter();
  const [needsCode, setNeedsCode] = useState(false);
  const { busy, error, setError, run } = useAction();
  const done = () => {
    router.replace(next);
    router.refresh();
  };
  if (needsCode) {
    return (
      <Frame title="Enter your code" note="Use the six digits from your authenticator app, or one of your recovery codes.">
        <form style={form} onSubmit={(e) => { const f = fields(e); void run(async () => { await api("login/code", { body: f }); done(); }); }}>
          <Field label="Code"><input className="field" name="code" autoComplete="one-time-code" autoCapitalize="none" autoFocus required /></Field>
          {error && <Notice tone="error">{error}</Notice>}
          <button className="button primary" disabled={busy}>Sign in</button>
          <button type="button" className="button quiet" onClick={() => { setNeedsCode(false); setError(null); }}>Start over</button>
        </form>
      </Frame>
    );
  }
  return (
    <Frame title="Sign in">
      <form style={form} onSubmit={(e) => { const f = fields(e); void run(async () => { const r = await api<{ needsCode: boolean }>("login", { body: f }); if (r.needsCode) setNeedsCode(true); else done(); }); }}>
        <Field label="Username"><input className="field" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" required /></Field>
        <Field label="Password"><input className="field" name="password" type="password" autoComplete="current-password" required /></Field>
        {error && <Notice tone="error">{error}</Notice>}
        <button className="button primary" disabled={busy}>Sign in</button>
      </form>
    </Frame>
  );
}

export function SignUp({ invite }: { invite?: string }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  return (
    <Frame title={invite ? "Create your account" : "Set up Zuke"} note={invite ? undefined : "This first account is the admin. It can invite other people later."}>
      <form
        style={form}
        onSubmit={(e) => {
          const f = fields(e);
          void run(async () => {
            await api("signup", {
              body: { username: f.username, password: f.password, invite, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
            });
            router.replace("/welcome");
            router.refresh();
          });
        }}
      >
        <Field label="Username"><input className="field" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" required /></Field>
        <Field label="Password" help="At least 10 characters."><input className="field" name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
        {error && <Notice tone="error">{error}</Notice>}
        <button className="button primary" disabled={busy}>Create account</button>
      </form>
    </Frame>
  );
}

export function ResetPassword({ token }: { token: string }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  return (
    <Frame title="Choose a new password">
      <form style={form} onSubmit={(e) => { const f = fields(e); void run(async () => { await api("reset-password", { body: { token, password: f.password } }); router.replace("/login"); }); }}>
        <Field label="New password" help="At least 10 characters."><input className="field" name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
        {error && <Notice tone="error">{error}</Notice>}
        <button className="button primary" disabled={busy}>Save password</button>
      </form>
    </Frame>
  );
}

export const BadInvite = () => <Frame title="This link no longer works" note="It has expired or was already used. Ask for a new one."><a className="button" href="/login">Go to sign in</a></Frame>;
