import type { ReactNode } from "react";
import { C } from "@/lib/theme";
import { wordmark } from "@/lib/wordmark";
import { Tiny } from "./Lively";
import { Card } from "./ui";

/** One card in the middle of an otherwise empty page, for when there is no menu to show. */
export function Frame({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 16 }}>
      <div style={{ width: "100%", maxWidth: 400 }}>
        <p className={wordmark.className} style={{ fontWeight: 400, fontSize: 22, marginBottom: 14, display: "flex", alignItems: "end" }}><Tiny size={34} />Zuke</p>
        <Card>
          <h1 style={{ fontSize: 24, marginBottom: note ? 6 : 18 }}>{title}</h1>
          {note && <p style={{ color: C.muted, marginBottom: 18 }}>{note}</p>}
          {children}
        </Card>
      </div>
    </main>
  );
}
