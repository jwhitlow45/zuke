"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AnkiServer } from "@/lib/sources/ankiServer";
import { C } from "@/lib/theme";
import { api } from "./api";
import { ICON } from "./Icon";
import { Filling } from "./Lively";
import { Action } from "./Tools";
import { Field, Notice } from "./ui";
import { useAction } from "./useAction";
import { useFocusFirst } from "./useFocusFirst";

/** Everything an Anki on a server needs a person for. Its own window is one that nobody can see. */

const tell = async (action: string, body: object) => (await api<{ server: AnkiServer }>(`anki/${action}`, { body })).server;

/** Who is signed in, and the way out. */
export function AnkiAccount({ id, user, onOut }: { id?: string; user: string; onOut: (server: AnkiServer) => void }) {
  const { busy, error, run } = useAction();
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
        <span style={{ minWidth: 0, fontSize: 14, color: C.muted, overflowWrap: "anywhere" }}>Signed in to AnkiWeb as {user}</span>
        <Action icon={ICON.signOut} disabled={busy} onClick={() => void run(async () => onOut(await tell("sign-out", { id })))}>Sign out</Action>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

/** Asks for whatever is missing until Anki syncs. `id` is its connection, and without one it is the Anki beside Zuke. */
export function AnkiWeb({ id, start, intro, onReady, onCancel, children }: {
  id?: string; start: AnkiServer; intro?: ReactNode; onReady: (server: AnkiServer) => void; onCancel?: () => void;
  /** Under the buttons of the form. */
  children?: ReactNode;
}) {
  const [server, setServer] = useState(start);
  const [email, setEmail] = useState(start.user ?? "");
  const [password, setPassword] = useState("");
  const [sure, setSure] = useState(false);
  const { busy, error, run } = useAction();
  const first = useFocusFirst();
  const ready = useRef(onReady);
  ready.current = onReady;

  useEffect(() => {
    if (!server.syncing) {
      if (server.signedIn && !server.problem) ready.current(server);
      return;
    }
    let gone = false;
    const next = setTimeout(async () => {
      const now = await api<{ server: AnkiServer | null }>(`anki${id ? `?c=${id}` : ""}`).catch(() => null);
      // One answer that got lost changes nothing. A new object asks again.
      if (!gone) setServer((old) => now?.server ?? { ...old });
    }, 1000);
    return () => { gone = true; clearTimeout(next); };
  }, [id, server]);

  const act = (action: string, account?: object) => run(async () => { setServer(await tell(action, { id, ...account })); setPassword(""); setSure(false); });

  if (server.syncing) return <Filling size={56} label="Syncing with AnkiWeb" />;
  if (!server.signedIn) return (
    <form ref={first} style={{ display: "grid", gap: 14 }} onSubmit={(e) => { e.preventDefault(); void act("sign-in", { email, password }); }}>
      {intro && <p style={{ fontSize: 14, color: C.muted, textWrap: "pretty" }}>{intro}</p>}
      <Field label="AnkiWeb email"><input className="field" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="AnkiWeb password" help={<>Anki signs in with it once. It is not{"\u00a0"}stored.</>}><input className="field" type="password" autoComplete="off" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      {error && <Notice tone="error">{error}</Notice>}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <button className="button primary" disabled={busy}>{busy ? "Signing in" : "Sign in"}</button>
        {onCancel && <button type="button" className="button quiet" onClick={onCancel}>Cancel</button>}
      </div>
      {children}
    </form>
  );
  const { asking } = server;
  const here = asking && `Keep the ${asking.cards === 1 ? "one" : asking.cards.toLocaleString("en")} here`;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <Notice tone={asking ? "info" : "error"}>{server.problem}</Notice>
      {error && <Notice tone="error">{error}</Notice>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {/* What cannot be undone comes second. Nothing is lost by filling an empty account. */}
        {asking?.ankiwebIsEmpty ? (
          <>
            <button type="button" className="button small primary" disabled={busy} onClick={() => void act("keep-here")}>{here}</button>
            <button type="button" className="button small" disabled={busy} onClick={() => void act("keep-ankiweb")}>Start empty</button>
          </>
        ) : asking ? (
          <>
            <button type="button" className="button small primary" disabled={busy} onClick={() => void act("keep-ankiweb")}>Keep AnkiWeb's</button>
            <button type="button" className={sure ? "button small danger" : "button small"} disabled={busy} onClick={() => (sure ? void act("keep-here") : setSure(true))}>{sure ? "Replace AnkiWeb's?" : here}</button>
          </>
        ) : (
          <button type="button" className="button small" disabled={busy} onClick={() => void act("sync")}>Try again</button>
        )}
      </div>
    </div>
  );
}
