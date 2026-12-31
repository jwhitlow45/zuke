import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Backups } from "@/components/pages/Backups";
import { Decks } from "@/components/pages/Decks";
import { Counting, NoPassword, Password, People, Rules, SignOut, SingleSignOn, Time, Today, Tokens, TwoFactor, type Member, type Rule, type SubtitleChoice, type Token } from "@/components/pages/Settings";
import { StartAndBar } from "@/components/pages/StartAndBar";
import { DesktopApp } from "@/components/Desktop";
import { UsualQuality } from "@/components/Quality";
import { SettingsFrame } from "@/components/SettingsFrame";
import { Pane } from "@/components/Shell";
import { shownName } from "@/components/ssoNotice";
import { ThemePicker } from "@/components/ThemePicker";
import { Card, Chevron, PageTitle } from "@/components/ui";
import { C } from "@/lib/theme";
import { mfaRequired, needsMfaSetup, passwordLogin, type User } from "@/lib/auth";
import { backupState, sameSecret } from "@/lib/backup";
import { listConnections } from "@/lib/connections";
import { one, query } from "@/lib/db";
import { inDesktopWindow, isDesktop } from "@/lib/desktop";
import { dayLabel, fileSize, together } from "@/lib/format";
import { hasWiktionary, LANGUAGE_CODES, languageName } from "@/lib/languages";
import { readParams } from "@/lib/params";
import { requireUser } from "@/lib/session";
import { linkedIdentity, ssoConfig } from "@/lib/sso";
import { choices } from "@/lib/stats";
import { lookOf } from "@/lib/themes";
import { localDay, wallClock } from "@/lib/time";
import { timeOfDay } from "@/lib/timeOfDay";
import { WITH_DECKS } from "@/lib/sources/catalog";
import { countWords } from "@/lib/words";
import { version } from "@/package.json";

type Section = { title: string; note?: ReactNode; show: (user: User, params: Record<string, string | undefined>) => ReactNode | Promise<ReactNode> };

/** Settings that had a page of their own, which a phone may still have open. */
const MOVED: Record<string, string> = { highlights: "decks" };

const SECTIONS: Record<string, Section> = {
  time: {
    title: "Time and days",
    show: (user) => <Time user={user} timezones={Intl.supportedValuesOf("timeZone")} />,
  },
  start: { title: "Start page and bar", show: () => <StartAndBar /> },
  today: { title: "Today and recap", show: (user) => <Today user={user} /> },
  quality: { title: "Video quality", note: <>For videos from Plex, Jellyfin, and{"\u00a0"}Emby, on this{"\u00a0"}device.</>, show: () => <UsualQuality /> },
  theme: { title: "Theme", show: (user) => <ThemePicker vessel={user.vessel} first={lookOf(user)} /> },
  security: {
    title: "Signing in",
    show: async (user) => {
      const sso = ssoConfig();
      const linked = sso && (await linkedIdentity(user.id, sso.issuer));
      return (
        <div className="columns">
          {sso && <SingleSignOn name={shownName(sso.name)} linked={linked?.label ?? null} passwords={passwordLogin()} hasPassword={user.password} mfa={user.mfa} />}
          {user.password ? <><TwoFactor user={user} required={mfaRequired()} must={false} /><Password /></> : <NoPassword name={sso && shownName(sso.name)} />}
        </div>
      );
    },
  },
  decks: {
    title: "Words and decks",
    show: async (user, { c: connection, deck }) => {
      const [connections, words] = await Promise.all([listConnections(user.id), countWords(user.id)]);
      return (
        <div className="settings-stack">
          {words > 0 && (
            <ul className="settings-group">
              <li><Link href="/words?from=decks" className="setting"><span>Saved words</span><span style={{ color: C.muted }}>{words.toLocaleString("en")}</span><Chevron /></Link></li>
            </ul>
          )}
          <Decks connections={connections.filter((c) => WITH_DECKS.includes(c.type))} languages={user.languages.map((l) => l.language)} wanted={{ connection, deck }} />
        </div>
      );
    },
  },
  shortcuts: {
    title: "Shortcuts and tokens",
    show: async (user) => <Tokens tokens={await query<Token>("SELECT id, name, to_char(last_used_at AT TIME ZONE $2, 'Mon FMDD') AS last_used FROM api_tokens WHERE user_id = $1 ORDER BY created_at", [user.id, user.timezone])} />,
  },
  counting: {
    title: "What counts", note: <>Turn off what should not count towards your goal and totals, such as{"\u00a0"}music. It{"\u00a0"}stays in{"\u00a0"}History.</>,
    show: async (user) => {
      const [list, settings] = await Promise.all([choices(user.id), one<{ show_uncounted: boolean; count_english_subtitles: boolean }>("SELECT show_uncounted, count_english_subtitles FROM users WHERE id = $1", [user.id])]);
      return <Counting choices={list} show={settings!.show_uncounted} english={settings!.count_english_subtitles} />;
    },
  },
  choices: {
    title: "Language choices", note: "Zuke uses these when a show's language or subtitles are missing or\u00a0wrong. If you switch to a dubbed audio track, that time won't count.",
    show: async (user) => {
      const from = (table: string) => `FROM ${table} r LEFT JOIN connections c ON c.id = r.connection_id WHERE r.user_id = $1 ORDER BY r.scope, lower(r.value)`;
      const [settings, rules, subtitles] = await Promise.all([
        one<{ asks: boolean }>("SELECT ask_subtitles AS asks FROM users WHERE id = $1", [user.id]),
        query<Rule>(`SELECT r.id, r.scope, r.value, r.action, r.language, c.name AS connection ${from("language_rules")}`, [user.id]),
        query<SubtitleChoice>(`SELECT r.id, r.scope, r.value, r.language, c.name AS connection ${from("subtitle_rules")}`, [user.id]),
      ]);
      return <Rules rules={rules} subtitles={subtitles} languages={user.languages.map((l) => l.language)} asks={settings!.asks} />;
    },
  },
  people: {
    title: "People", note: "Nobody can see anyone else's\u00a0log.",
    show: async (user) => {
      if (!user.is_admin) notFound();
      return <People members={await query<Member>("SELECT id, username, is_admin, totp_enabled_at IS NOT NULL AS mfa, password_hash IS NOT NULL AS password FROM users ORDER BY created_at")} me={user.id} />;
    },
  },
  backups: {
    title: "Backups", note: <>Everything in Zuke. {isDesktop() ? <>The</> : <>The .env file and the</>} original files of books and{"\u00a0"}manga are not included. {isDesktop() ? <>Restoring on another computer</> : <>Restoring without the same APP_SECRET</>} turns off <span style={{ whiteSpace: "nowrap" }}>two-factor codes</span>, and connections need their keys{"\u00a0"}again.</>,
    show: async (user) => {
      if (!user.is_admin) notFound();
      const { all, next, trouble } = await backupState();
      const when = (at: Date) => together(`${dayLabel(localDay(at, user.timezone, 0))}, ${timeOfDay(at, user.timezone)}`);
      const backups = await Promise.all(all.map(async (b) => ({
        id: b.id, kind: b.kind, when: when(b.made), size: fileSize(b.size), readable: await sameSecret(b.id),
        name: `zuke-${wallClock(b.made, user.timezone).replace("T", "-").replace(":", "")}.backup`,
      })));
      return <Backups backups={backups} next={next && together(timeOfDay(next, user.timezone))} trouble={trouble} desktop={isDesktop()} />;
    },
  },
  app: {
    title: "Desktop app",
    show: async () => ((await inDesktopWindow()) ? <DesktopApp /> : notFound()),
  },
  about: {
    title: "About",
    show: async (user) => {
      const loaded = await query<{ language: string; version: string }>("SELECT language, version FROM dictionary_versions WHERE language = ANY($1::text[]) ORDER BY language", [user.languages.map((l) => l.language)]);
      return (
        <div className="settings-stack">
        <Card>
          <p style={{ fontSize: 15 }}>Zuke {version} is free software under the <a href="https://www.gnu.org/licenses/agpl-3.0.html">AGPL-3.0</a>. The <a href="https://github.com/jwhitlow45/zuke">source code</a> and <a href="https://github.com/jwhitlow45/zuke/releases">release{"\u00a0"}notes</a> are on{"\u00a0"}GitHub.</p>
        </Card>
        <Card title="Dictionaries">
          <div style={{ display: "grid", gap: 10, fontSize: 15 }}>
            {loaded.length > 0 && <ul>{loaded.map((d) => <li key={d.language}>{languageName(d.language)}, version {d.version}</li>)}</ul>}
            <p>Japanese uses <a href="https://www.edrdg.org/wiki/JMdict-EDICT_Dictionary_Project.html">JMdict</a> and, for names, <a href="https://www.edrdg.org/enamdict/enamdict_doc.html">JMnedict</a>, both property of the <a href="https://www.edrdg.org">Electronic Dictionary Research and Development Group</a>, under its <a href="https://www.edrdg.org/edrdg/licence.html">license</a>, by way of <a href="https://github.com/scriptin/jmdict-simplified">jmdict-simplified</a>. How common the readings of a name are was counted on <a href="https://www.wikidata.org">Wikidata</a>, which is in the public domain. Pitch accents are from <a href="https://clrd.ninjal.ac.jp/unidic/">UniDic</a> of the National Institute for Japanese Language and Linguistics, under its BSD{"\u00a0"}license, and only shown where Wiktionary says the{"\u00a0"}same. The word that fits a sentence is picked with the help of the <a href="https://www.edrdg.org/wiki/Tanaka_Corpus.html">Tanaka Corpus</a> of <a href="https://tatoeba.org">Tatoeba</a>, under <a href="https://creativecommons.org/licenses/by/2.0/fr/">CC BY 2.0 FR</a>.</p>
            <p>The other {LANGUAGE_CODES.filter(hasWiktionary).length}{"\u00a0"}languages use <a href="https://en.wiktionary.org">Wiktionary</a> by way of <a href="https://github.com/yomidevs/wiktionary-to-yomitan">wty</a>, under <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.</p>
            <p>They update by themselves once a{"\u00a0"}week.</p>
          </div>
        </Card>
        </div>
      );
    },
  },
};

export async function generateMetadata({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  return { title: Object.hasOwn(SECTIONS, section) ? SECTIONS[section]!.title : "Settings" };
}

export default async function Page({ params, searchParams }: { params: Promise<{ section: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { section } = await params;
  if (Object.hasOwn(MOVED, section)) redirect(`/settings/${MOVED[section]}`);
  const page = Object.hasOwn(SECTIONS, section) ? SECTIONS[section]! : notFound();
  const user = await requireUser({ allowWithoutMfa: section === "security" });
  if (needsMfaSetup(user)) {
    return <Pane user={user}><div className="columns"><TwoFactor user={user} required must /><div><SignOut username={user.username} className="button" /></div></div></Pane>;
  }
  return (
    <Pane user={user}>
      <SettingsFrame user={user} current={`/settings/${section}`}>
        <PageTitle back="/settings" note={page.note}>{page.title}</PageTitle>
        {await page.show(user, await readParams(searchParams))}
      </SettingsFrame>
    </Pane>
  );
}
