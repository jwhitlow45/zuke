import Link from "next/link";
import type { ReactNode } from "react";
import type { User } from "@/lib/auth";
import { one } from "@/lib/db";
import { duration, plural } from "@/lib/format";
import { languageName } from "@/lib/languages";
import { C } from "@/lib/theme";
import { vesselInfo } from "@/lib/vessels";
import { Reload, SignOut } from "./pages/Settings";
import { SaveFile } from "./SaveFile";
import { PageTitle } from "./ui";

type Summary = { sources: string | null; broken: string | null; importing: number; choices: number; shortcuts: string | null; people: number };

const Row = ({ href, label, value, tone, current }: { href: string; label: string; value?: ReactNode; tone?: "danger"; current: boolean }) => (
  <li>
    <Link href={href} className="setting" aria-current={current ? "page" : undefined}>
      <span>{label}</span>
      <span className="one-line" style={{ color: tone === "danger" ? C.danger : C.muted, textAlign: "right" }}>{value}</span>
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
 * Every setting is a row that shows what it is set to. A phone shows either the
 * list or one setting. A wide screen has room for both side by side.
 */
export async function SettingsFrame({ user, current, children }: { user: User; current: string; children: ReactNode }) {
  const s = (await one<Summary>(
    `SELECT (SELECT string_agg(name, ', ' ORDER BY created_at) FROM connections WHERE user_id = $1) AS sources,
            (SELECT name FROM connections WHERE user_id = $1 AND enabled AND last_error IS NOT NULL ORDER BY created_at LIMIT 1) AS broken,
            (SELECT count(*)::int FROM import_items WHERE user_id = $1 AND error IS NULL) AS importing,
            (SELECT count(*)::int FROM language_rules WHERE user_id = $1) AS choices,
            (SELECT string_agg(name, ', ' ORDER BY created_at) FROM api_tokens WHERE user_id = $1) AS shortcuts,
            (SELECT count(*)::int FROM users) AS people`,
    [user.id],
  ))!;
  const row = (href: string, label: string, value?: ReactNode, tone?: "danger") => <Row href={href} label={label} value={value} tone={tone} current={href === current} />;
  return (
    <div className="settings" data-index={current === "/settings" || undefined}>
      <nav className="settings-list" aria-label="Settings">
        <PageTitle>Settings</PageTitle>
        <div style={{ display: "grid", gap: 14 }}>
          <Group title="Tracking">
            {row("/sources", "Sources", s.broken ? `${s.broken} has a problem` : (s.sources ?? "None yet"), s.broken ? "danger" : undefined)}
            {row("/import", "Import", s.importing ? `${plural(s.importing, "video")} to go` : "YouTube, Netflix, file")}
            <li><SaveFile path="/api/export.csv" name="zuke.csv" className="setting">Export</SaveFile></li>
            {row("/settings/shortcuts", "Phone shortcuts", s.shortcuts ?? "None yet")}
            {row("/settings/choices", "Language choices", s.choices ? `${s.choices} remembered` : "None yet")}
          </Group>
          <Group title="You">
            {row("/settings/learning", "Languages", user.languages.map((l) => `${languageName(l.language)}${l.goal_minutes ? ` ${duration(l.goal_minutes * 60)}` : ""}`).join(", "))}
            {row("/settings/fill", "What you fill", vesselInfo(user.vessel).label)}
            {row("/settings/security", "Signing in", user.mfa ? "Password and code" : "Password only")}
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
