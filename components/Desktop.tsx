"use client";

import { useEffect, useState } from "react";
import type { Desktop, DesktopState } from "@/lib/desktopBridge";
import { C } from "@/lib/theme";
import { ICON } from "./Icon";
import { Action } from "./Tools";
import { Card, Notice } from "./ui";
import { useAction } from "./useAction";

/** The desktop app's own settings, which only its window can change. */

declare global {
  interface Window {
    zukeDesktop?: Desktop;
  }
}

export function DesktopApp() {
  const [state, setState] = useState<DesktopState | null>(null);
  const { error, run } = useAction();
  useEffect(() => { void window.zukeDesktop?.state().then(setState); }, []);
  if (!state) return null;
  const line = { borderTop: `1px solid ${C.line}` };
  return (
    <Card style={{ padding: "6px 16px" }}>
      {state.update && (
        <div className="switch-row">
          <span>Zuke {state.update.version} is{"\u00a0"}out</span>
          <Action icon={state.update.how === "restart" ? ICON.reload : ICON.download} onClick={() => void run(window.zukeDesktop!.update)}>{state.update.how === "restart" ? "Restart and update" : "Download"}</Action>
        </div>
      )}
      {state.openAtLogin !== null && (
        <label className="switch-row" style={state.update ? line : undefined}>
          <span>Open at{"\u00a0"}login<span className="switch-note">Without its{"\u00a0"}window</span></span>
          <input type="checkbox" role="switch" className="switch" checked={state.openAtLogin} onChange={(e) => { const on = e.target.checked; setState({ ...state, openAtLogin: on }); void run(async () => setState(await window.zukeDesktop!.openAtLogin(on))); }} />
        </label>
      )}
      <div className="switch-row" style={state.update || state.openAtLogin !== null ? line : undefined}>
        <span style={{ minWidth: 0 }}>Data folder<span className="switch-note" style={{ overflowWrap: "anywhere" }}>{state.folder}</span></span>
        <Action onClick={() => void run(window.zukeDesktop!.showFolder)}>Show</Action>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </Card>
  );
}
