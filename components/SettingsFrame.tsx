import Link from "next/link";
import type { ReactNode } from "react";
import type { User } from "@/lib/auth";
import { listBackups } from "@/lib/backup";
import { BAR_KINDS, barOf, hiddenPages, PAGE_OF, TAB_NAMES } from "@/lib/bar";
import { RANGE_LABELS } from "@/lib/categories";
import { one } from "@/lib/db";
import { inDesktopWindow } from "@/lib/desktop";
import { dayLabel, plural } from "@/lib/format";
import { MEDIA_SERVERS, WITH_DECKS } from "@/lib/sources/catalog";
import { newerRelease } from "@/lib/releases";
import { reviewCount } from "@/lib/review";
import { C } from "@/lib/theme";
import { version } from "@/package.json";
import { localDay } from "@/lib/time";
import { APPEARANCE_LABELS, DEFAULT_GRAPH, graphName, themeName } from "@/lib/themes";
import { Reload, SignOut } from "./pages/Settings";
import { ICON, Icon } from "./Icon";
import { NewRelease } from "./NewRelease";
import { UsualName } from "./Quality";
import { SaveFile } from "./SaveFile";
import { Chevron, PageTitle } from "./ui";

type Summary = { broken: string | null; choices: number; shortcuts: number; decks: string | null; people: number; uncounted: number; backups_failing: boolean; servers: boolean };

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
    `SELECT (SELECT name FROM connections WHERE user_id = $1 AND enabled AND (last_error IS NOT NULL OR state->'ankiweb'->>'problem' IS NOT NULL) ORDER BY created_at LIMIT 1) AS broken,
            (SELECT count(*)::int FROM language_rules WHERE user_id = $1) + (SELECT count(*)::int FROM subtitle_rules WHERE user_id = $1) AS choices,
            (SELECT count(*)::int FROM api_tokens WHERE user_id = $1) AS shortcuts,
            (SELECT string_agg(name, ', ' ORDER BY created_at) FROM connections WHERE user_id = $1 AND type = ANY($2::text[])) AS decks,
            (SELECT count(*)::int FROM uncounted WHERE user_id = $1) + (SELECT (NOT count_english_subtitles)::int FROM users WHERE id = $1) AS uncounted,
            (SELECT count(*)::int FROM users) AS people,
            EXISTS (SELECT 1 FROM backup_trouble) AS backups_failing,
            EXISTS (SELECT 1 FROM connections WHERE user_id = $1 AND type = ANY($3::text[])) AS servers`,
    [user.id, WITH_DECKS, MEDIA_SERVERS],
  ))!;
  const newest = user.is_admin ? (await listBackups())[0] : undefined, release = await newerRelease(user);
  const bar = barOf(user.bar), hidden = hiddenPages(bar), waiting = hidden.includes("history") ? await reviewCount(user.id) : 0;
  const row = (href: string, label: string, value?: ReactNode) => <Row href={href} label={label} value={value} current={href === current} />;
  const main = (href: string, icon: string, label: string, extra?: ReactNode) => (
    <Link href={href} className="button main-tile" aria-current={href === current ? "page" : undefined}><Icon d={icon} size={22} weight={2} /><span>{label}</span>{extra}</Link>
  );
  return (
    <div className="settings" data-index={current === "/settings" || undefined}>
      <div className="settings-head">
        <PageTitle beside={current !== "/settings"}>Settings</PageTitle>
        {release && <NewRelease newest={release} />}
        <nav aria-label="Main settings" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
          {main("/sources", ICON.plug, "Sources", s.broken && <span className="count">!<span className="sr-only"> {s.broken} has a problem</span></span>)}
          {main("/import", ICON.import, "Import")}
          <SaveFile path="/api/export.csv" name="zuke.csv" className="button main-tile" ask={{ title: "Export your log?", about: <>A spreadsheet of everything in History except Review and{"\u00a0"}Skipped.</> }}><Icon d={ICON.share} size={22} weight={2} /><span>Export</span></SaveFile>
        </nav>
      </div>
      <div className="settings-page">{children}</div>
      <nav className="settings-list" aria-label="More settings">
        {hidden.length > 0 && (
          <div className="on-phone">
            <Group title="Pages">
              {hidden.map((id) => <Row key={id} href={PAGE_OF[id]} label={TAB_NAMES[id]} value={id === "history" && waiting > 0 && <span className="count">{waiting}<span className="sr-only"> to review</span></span>} current={false} />)}
            </Group>
          </div>
        )}
        <Group title="Display">
          {row("/settings/theme", "Theme", [themeName(user.theme), user.appearance !== "auto" && APPEARANCE_LABELS[user.appearance].toLowerCase(), user.graph_colors !== DEFAULT_GRAPH && `${graphName(user.graph_colors)} graphs`].filter(Boolean).join(", "))}
          {row("/settings/start", "Start page and bar", `${TAB_NAMES[bar.start]}, ${BAR_KINDS[bar.kind].toLowerCase()}`)}
          {row("/settings/today", "Today and recap", `${RANGE_LABELS[user.today_range]}${user.recaps ? "" : ", no recap"}`)}
          {s.servers && row("/settings/quality", "Video quality", <UsualName />)}
        </Group>
        <Group title="Tracking">
          {row("/settings/counting", "What counts", s.uncounted ? `${s.uncounted} left out` : "Everything")}
          {row("/settings/choices", "Language choices", s.choices ? `${s.choices} remembered` : "None yet")}
          {row("/settings/time", "Time and days", user.timezone.split("/").at(-1)!.replaceAll("_", " "))}
        </Group>
        <Group title="Other apps">
          {row("/settings/decks", "Words and decks", s.decks ?? "No decks yet")}
          {row("/settings/shortcuts", "Shortcuts and tokens", s.shortcuts ? plural(s.shortcuts, "token") : "None yet")}
        </Group>
        <Group title="Account">
          {row("/settings/security", "Signing in", !user.password ? "Single sign-on" : user.mfa ? "Password and code" : "Password only")}
          <li><SignOut username={user.username} className="setting" /></li>
        </Group>
        <Group title="Zuke">
          {user.is_admin && row("/settings/people", "People", String(s.people))}
          {user.is_admin && row("/settings/backups", "Backups", s.backups_failing ? <span style={{ color: C.danger }}>Not working</span> : newest ? dayLabel(localDay(newest.made, user.timezone, 0)) : "None yet")}
          {(await inDesktopWindow()) && row("/settings/app", "Desktop app")}
          {row("/settings/about", "About", `Version\u00a0${version}`)}
          <li><Reload className="setting" /></li>
        </Group>
      </nav>
    </div>
  );
}
