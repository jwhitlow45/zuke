"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { Frame } from "../Frame";
import { ssoNotice } from "../ssoNotice";
import { clearStage } from "../Stage";
import { Field, Notice } from "../ui";
import { useAction } from "../useAction";
import { useFocusFirst } from "../useFocusFirst";

const form = { display: "grid", gap: 16 } as const;
const fields = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
};

/**
 * `sso` is the identity provider, when one is set up, and how the last trip to it
 * ended. `passwords` is false when only the provider may sign people in.
 */
export function Login({ next, passwords, desktop, sso }: { next: string; desktop: boolean; passwords: boolean; sso: { name: string; outcome: string | null } | null }) {
  const router = useRouter();
  // A session that ended elsewhere leads here with a video still playing.
  useEffect(clearStage, []);
  const [needsCode, setNeedsCode] = useState(false);
  const { busy, error, setError, run } = useAction();
  const first = useFocusFirst(!needsCode);
  // An account made on the way starts in this time zone, as one made from an invitation does.
  const [zone, setZone] = useState<string | null>(null);
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  const done = () => {
    router.replace(next);
    router.refresh();
  };
  if (needsCode) {
    return (
      <Frame title="Enter your code" note={"Use your authenticator app or a recovery\u00a0code."}>
        <form style={form} onSubmit={(e) => { const f = fields(e); void run(async () => { await api("login/code", { body: f }); done(); }); }}>
          <Field label="Code"><input className="field" name="code" autoComplete="one-time-code" autoCapitalize="none" autoFocus required /></Field>
          {error && <Notice tone="error">{error}</Notice>}
          <button className="button primary" disabled={busy}>Sign in</button>
          <button type="button" className="button quiet" onClick={() => { setNeedsCode(false); setError(null); }}>Start over</button>
        </form>
      </Frame>
    );
  }
  const notice = sso && ssoNotice(sso.outcome, sso.name, false, passwords);
  const query = new URLSearchParams({ ...(next === "/" ? {} : { next }), ...(zone ? { tz: zone } : {}) }).toString();
  return (
    <Frame title="Sign in">
      {sso && (
        // The provider comes first. The password stays below it for when the provider is down.
        <div style={{ ...form, marginBottom: passwords ? 18 : 0 }}>
          {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
          <a className="button primary" href={`/api/sso/login${query ? `?${query}` : ""}`}>Sign in with {sso.name}</a>
          {passwords && <p className="or-line">or with a password</p>}
        </div>
      )}
      {passwords && <form ref={sso ? undefined : first} style={form} onSubmit={(e) => { const f = fields(e); void run(async () => { const r = await api<{ needsCode: boolean }>("login", { body: f }); if (r.needsCode) setNeedsCode(true); else done(); }); }}>
        <Field label="Username"><input className="field" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" required /></Field>
        <Field label="Password"><input className="field" name="password" type="password" autoComplete="current-password" required /></Field>
        {error && <Notice tone="error">{error}</Notice>}
        <button className={sso ? "button" : "button primary"} disabled={busy}>Sign in</button>
        {/* Nobody else runs this Zuke, so there is no admin to ask for a link. */}
        {desktop && <button type="button" className="button quiet" disabled={busy} onClick={(e) => { const username = (e.currentTarget.form!.elements.namedItem("username") as HTMLInputElement).value.trim(); void run(async () => {
          if (!username) throw new Error("Enter your username first.");
          if (!(await window.zukeDesktop!.resetPassword(username))) throw new Error(`There is no user named ${username}.`);
        }); }}>Forgot your password?</button>}
      </form>}
    </Frame>
  );
}

export function SignUp({ invite }: { invite?: string }) {
  const router = useRouter();
  const first = useFocusFirst();
  const { busy, error, run } = useAction();
  return (
    <Frame title={invite ? "Create your account" : "Set up Zuke"} note={invite ? undefined : "This account is the admin and can invite other\u00a0people."}>
      <form
        ref={first}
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
        <Field label="Password" help="At least 10 characters"><input className="field" name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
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
        <Field label="New password" help="At least 10 characters"><input className="field" name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
        {error && <Notice tone="error">{error}</Notice>}
        <button className="button primary" disabled={busy}>Save password</button>
      </form>
    </Frame>
  );
}

export const BadInvite = () => <Frame title="This link no longer works" note={"It has expired or was already used. Ask an admin for a\u00a0new\u00a0one."}><a className="button" href="/login">Go to sign in</a></Frame>;
