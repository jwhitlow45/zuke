"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import type { Backup } from "@/lib/backup";
import { C } from "@/lib/theme";
import { api } from "../api";
import { BottomSheet } from "../BottomSheet";
import { Icon, ICON } from "../Icon";
import { SaveFile } from "../SaveFile";
import { clearStage } from "../Stage";
import { Action, Actions, Tool } from "../Tools";
import { Card, Facts, Notice } from "../ui";
import { useAction } from "../useAction";

/** `readable` says whether it was made with the APP_SECRET that is set now. */
type Row = { id: string; kind: Backup["kind"]; when: string; size: string; name: string; readable: boolean };

const KINDS: Record<Row["kind"], string | null> = { daily: null, manual: "by\u00a0hand", restore: "before\u00a0a\u00a0restore", added: "from\u00a0a\u00a0file" };

export function Backups({ backups, next, trouble, desktop }: { backups: Row[]; next: string | null; trouble: string | null; desktop: boolean }) {
  const router = useRouter();
  const { busy, error, setError, run } = useAction();
  /** What is being done: one of the two buttons, or the backup that is being restored. */
  const [doing, setDoing] = useState<string | null>(null);
  const [asking, setAsking] = useState<Row | null>(null);
  const [restored, setRestored] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const work = (what: string, how: () => Promise<unknown>) => { setDoing(what); setRestored(null); void run(async () => { await how(); router.refresh(); }).then(() => setDoing(null)); };
  const restore = (b: Row) => work(b.id, async () => {
    const { signedIn } = await api<{ signedIn: boolean }>(`backups/${b.id}/restore`, { body: {} });
    setAsking(null);
    if (signedIn) return setRestored(b.id);
    // On a new machine, the accounts are other ones from now on.
    clearStage();
    location.replace("/login");
  });
  const facts = (b: Row): ReactNode =>
    doing === b.id ? "Restoring" : restored === b.id ? <span className="pop-in" style={{ display: "inline-block", color: C.good }}>Restored</span> : [b.size, KINDS[b.kind]].filter(Boolean).join(", ");
  const problem = error && <Notice tone="error">{error}</Notice>;
  return (
    <div className="columns">
      {trouble && <Notice tone="error">The last nightly backup failed. {trouble}</Notice>}
      <Card style={{ paddingBlock: 6 }}>
        <div className="actions">
          <p style={{ fontSize: 14, color: C.muted }}>{next ? `Next at\u00a0${next}` : trouble ? "Tries again every\u00a0hour" : "Next in a\u00a0minute"}</p>
          <Action icon={ICON.plus} disabled={busy} onClick={() => work("make", () => api("backups", { body: {} }))}>{doing === "make" ? "Backing up" : "Back up now"}</Action>
        </div>
        {!asking && problem && <div style={{ paddingBlock: 4 }}>{problem}</div>}
        <ul className="rows">
          {backups.map((b) => (
            <li key={b.id} className="fixed-row">
              <Facts name={b.when} facts={facts(b)} />
              <Actions tools={<>
                <SaveFile path={`/api/backups/${b.id}`} name={b.name} label={`Download: ${b.when}`} className="round" ask={{ title: "Save this backup?", about: <>Anyone with this file can read everyone's data and password{"\u00a0"}hashes.</>, always: true }}><Icon d={ICON.download} size={20} /></SaveFile>
                <Tool name="Restore" aria-label={`Restore: ${b.when}`} icon={ICON.again} disabled={busy} onClick={() => { setError(null); setAsking(b); }} />
              </>} />
            </li>
          ))}
          <li>
            {/* Any kind of file, because phones gray out those whose ending they do not know. */}
            <input ref={file} type="file" hidden onChange={(e) => { const chosen = e.target.files?.[0]; e.target.value = ""; if (chosen) work("add", () => api("backups/file", { raw: chosen })); }} />
            <Action icon={ICON.import} disabled={busy} onClick={() => file.current?.click()}>{doing === "add" ? "Adding" : "Add from a file"}</Action>
          </li>
        </ul>
      </Card>
      {asking && (
        <BottomSheet modal label="Restore this backup?" onClose={() => setAsking(null)}>
          {(leave) => (
            <div style={{ display: "grid", gap: 12 }}>
              <div>
                <h2 style={{ fontSize: 19 }}>Restore this backup?</h2>
                <p style={{ fontSize: 15, textWrap: "pretty" }}>Everyone's data goes back to {asking.when}. Zuke backs up the current data first, so this can be{"\u00a0"}undone.</p>
                {!asking.readable && <p style={{ fontSize: 15, marginTop: 8, textWrap: "pretty" }}>{desktop ? <>It was made on another{"\u00a0"}computer.</> : <>It was made with another{"\u00a0"}APP_SECRET.</>} Connections will need their keys again, and <span style={{ whiteSpace: "nowrap" }}>two-factor codes</span> will be turned{"\u00a0"}off.</p>}
              </div>
              {problem}
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="button primary" disabled={busy} onClick={() => restore(asking)}>{busy ? "Restoring" : "Restore"}</button>
                <button type="button" className="button quiet" disabled={busy} onClick={leave}>Cancel</button>
              </div>
            </div>
          )}
        </BottomSheet>
      )}
    </div>
  );
}
