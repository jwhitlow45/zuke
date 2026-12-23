import Link from "next/link";
import type { ReactNode } from "react";
import type { User } from "@/lib/auth";
import { RANGE_LABELS } from "@/lib/categories";
import { one } from "@/lib/db";
import { plural } from "@/lib/format";
import { WITH_DECKS } from "@/lib/sources/catalog";
import { C } from "@/lib/theme";
import { APPEARANCE_LABELS, themeName } from "@/lib/themes";
import { Reload, SignOut } from "./pages/Settings";
import { ICON, Icon } from "./Icon";
import { SaveFile } from "./SaveFile";
import { Chevron, PageTitle } from "./ui";

type Summary = { broken: string | null; choices: number; shortcuts: number; decks: string | null; people: number; uncounted: number; everywhere: boolean };

const Row = ({ href, label, value, current }: { href: string; label: string; value?: ReactNode; current: boolean }) => (
  <li>
    <Link href={href} className="setting" aria-current={current ? "page" : undefined}>
      <span>{label}</span>
      <span className="one-line" style={{ color: C.muted, textAlign: "right" }}>{value}</span>
      <Chevron />
    </Link>
  </li>
);

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h2 style={{ fontSize: 13, fontWeight: 600, color: C.muted, margin: "0 0 4px 16px" }}>{title}</h2>
    <ul className="settings-group">{children}</ul>
  </section>
);

/**
 * What people come here for is up front: the main actions, then languages and
 * what to fill. The rest is a row each that shows what it is set to. A phone
 * shows either all this or one setting. A wide screen has room for both.
 */
export async function SettingsFrame({ user, current, children }: { user: User; current: string; children: ReactNode }) {
  const s = (await one<Summary>(
    `SELECT (SELECT name FROM connections WHERE user_id = $1 AND enabled AND last_error IS NOT NULL ORDER BY created_at LIMIT 1) AS broken,
            (SELECT count(*)::int FROM language_rules WHERE user_id = $1) AS choices,
            (SELECT count(*)::int FROM api_tokens WHERE user_id = $1) AS shortcuts,
            (SELECT string_agg(name, ', ' ORDER BY created_at) FROM connections WHERE user_id = $1 AND type = ANY($2::text[])) AS decks,
            (SELECT count(*)::int FROM uncounted WHERE user_id = $1) + (SELECT (NOT count_english_subtitles)::int FROM users WHERE id = $1) AS uncounted,
            (SELECT highlight_everywhere FROM users WHERE id = $1) AS everywhere,
            (SELECT count(*)::int FROM users) AS people`,
    [user.id, WITH_DECKS],
  ))!;
  const row = (href: string, label: string, value?: ReactNode) => <Row href={href} label={label} value={value} current={href === current} />;
  const main = (href: string, icon: string, label: string, extra?: ReactNode) => (
    <Link href={href} className="button main-tile" aria-current={href === current ? "page" : undefined}><Icon d={icon} size={22} weight={2} /><span>{label}</span>{extra}</Link>
  );
  return (
    <div className="settings" data-index={current === "/settings" || undefined}>
      <div className="settings-head">
        <PageTitle>Settings</PageTitle>
        <nav aria-label="Main settings" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
          {main("/sources", ICON.plug, "Sources", s.broken && <span className="count">!<span className="sr-only"> {s.broken} has a problem</span></span>)}
          {main("/import", ICON.import, "Import")}
          <SaveFile path="/api/export.csv" name="zuke.csv" className="button main-tile" ask={{ title: "Export your log?", about: <>Everything in it, as a spreadsheet{"\u00a0"}file.</> }}><Icon d={ICON.share} size={22} weight={2} /><span>Export</span></SaveFile>
        </nav>
      </div>
      <div className="settings-page">{children}</div>
      <nav className="settings-list" aria-label="More settings">
        <Group title="Tracking">
          {row("/settings/counting", "What counts", s.uncounted ? `${s.uncounted} left out` : "Everything")}
          {row("/settings/choices", "Language choices", s.choices ? `${s.choices} remembered` : "None yet")}
          {row("/settings/decks", "Flash card decks", s.decks ?? "None yet")}
          {row("/settings/highlights", "Highlighted words", s.everywhere ? "All videos" : "Where saved")}
          {row("/settings/shortcuts", "Phone shortcuts", s.shortcuts ? plural(s.shortcuts, "token") : "None yet")}
          {row("/settings/time", "Time zone", user.timezone.split("/").at(-1)!.replaceAll("_", " "))}
          {row("/settings/today", "Today's range", RANGE_LABELS[user.today_range])}
        </Group>
        <Group title="Zuke">
          {row("/settings/theme", "Theme", user.appearance === "auto" ? themeName(user.theme) : `${themeName(user.theme)}, ${APPEARANCE_LABELS[user.appearance].toLowerCase()}`)}
          {row("/settings/security", "Signing in", !user.password ? "Single sign-on" : user.mfa ? "Password and code" : "Password only")}
          {user.is_admin && row("/settings/people", "People", String(s.people))}
          {row("/settings/about", "About")}
          <li><Reload className="setting" /></li>
          <li><SignOut username={user.username} className="setting" /></li>
        </Group>
      </nav>
    </div>
  );
}
