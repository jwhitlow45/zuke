import Link from "next/link";
import type { ReactNode } from "react";
import type { User } from "@/lib/auth";
import { one } from "@/lib/db";
import { duration } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { C } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { Reload, SignOut } from "./pages/Settings";
import { SaveFile } from "./SaveFile";
import { PageTitle } from "./ui";

type Summary = { broken: string | null; choices: number; shortcuts: string | null; people: number };

const Row = ({ href, label, value, current }: { href: string; label: string; value?: ReactNode; current: boolean }) => (
  <li>
    <Link href={href} className="setting" aria-current={current ? "page" : undefined}>
      <span>{label}</span>
      <span className="one-line" style={{ color: C.muted, textAlign: "right" }}>{value}</span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ color: C.muted }}><path d="M9 5l7 7-7 7" /></svg>
    </Link>
  </li>
);

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h2 style={{ fontSize: 13, fontWeight: 600, color: C.muted, margin: "0 0 4px 14px" }}>{title}</h2>
    <ul className="settings-group">{children}</ul>
  </section>
);

/**
 * What people come here to do is up front. Everything else is a row that shows
 * what it is set to. A phone shows either this list or one setting. A wide
 * screen has room for both side by side.
 */
export async function SettingsFrame({ user, current, children }: { user: User; current: string; children: ReactNode }) {
  const s = (await one<Summary>(
    `SELECT (SELECT name FROM connections WHERE user_id = $1 AND enabled AND last_error IS NOT NULL ORDER BY created_at LIMIT 1) AS broken,
            (SELECT count(*)::int FROM language_rules WHERE user_id = $1) AS choices,
            (SELECT string_agg(name, ', ' ORDER BY created_at) FROM api_tokens WHERE user_id = $1) AS shortcuts,
            (SELECT count(*)::int FROM users) AS people`,
    [user.id],
  ))!;
  const row = (href: string, label: string, value?: ReactNode) => <Row href={href} label={label} value={value} current={href === current} />;
  return (
    <div className="settings" data-index={current === "/settings" || undefined}>
      <nav className="settings-list" aria-label="Settings">
        <PageTitle>Settings</PageTitle>
        <div style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
            <Link href="/sources" className="button primary" aria-current={current === "/sources" ? "page" : undefined}>Sources{s.broken && <span className="count" style={{ marginLeft: 6 }}>!<span className="sr-only"> {s.broken} has a problem</span></span>}</Link>
            <Link href="/import" className="button" aria-current={current === "/import" ? "page" : undefined}>Import</Link>
            <SaveFile path="/api/export.csv" name="zuke.csv" className="button">Export</SaveFile>
          </div>
          <Group title="You">
            {row("/settings/learning", "Languages", user.languages.map((l) => `${languageName(l.language)}${l.goal_minutes ? ` ${duration(l.goal_minutes * 60)}` : ""}`).join(", "))}
            {row("/settings/fill", "What you fill", vesselInfo(user.vessel).label)}
            {row("/settings/security", "Signing in", user.mfa ? "Password and code" : "Password only")}
          </Group>
          <Group title="Tracking">
            {row("/settings/choices", "Language choices", s.choices ? `${s.choices} remembered` : "None yet")}
            {row("/settings/shortcuts", "Phone shortcuts", s.shortcuts ?? "None yet")}
          </Group>
          <Group title="Zuke">
            {user.is_admin && row("/settings/people", "People", String(s.people))}
            {row("/settings/about", "About")}
            <li><Reload className="setting" /></li>
            <li><SignOut username={user.username} className="setting" /></li>
          </Group>
        </div>
      </nav>
      <div className="settings-page">{children}</div>
    </div>
  );
}
