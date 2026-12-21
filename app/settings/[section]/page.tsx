import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Filling, Learning, Password, People, Rules, SignOut, Tokens, TwoFactor, type Member, type Rule, type Token } from "@/components/pages/Settings";
import { SettingsFrame } from "@/components/SettingsFrame";
import { Shell } from "@/components/Shell";
import { Card, PageTitle } from "@/components/ui";
import { mfaRequired, type User } from "@/lib/auth";
import { query } from "@/lib/db";
import { languageName } from "@/lib/languages";
import { requireUser } from "@/lib/session";

type Section = { title: string; note?: string; show: (user: User) => ReactNode | Promise<ReactNode> };

const SECTIONS: Record<string, Section> = {
  learning: { title: "Languages and goals", show: (user) => <Learning user={user} timezones={Intl.supportedValuesOf("timeZone")} /> },
  fill: { title: "What you fill", note: "Also the icon in the browser tab.", show: (user) => <Filling user={user} /> },
  security: { title: "Signing in", show: (user) => <div className="columns"><TwoFactor user={user} required={mfaRequired()} must={false} /><Password /></div> },
  shortcuts: {
    title: "Phone shortcuts", note: "Log something from another app, or from a script.",
    show: async (user) => <Tokens tokens={await query<Token>("SELECT id, name, to_char(last_used_at AT TIME ZONE $2, 'Mon FMDD') AS last_used FROM api_tokens WHERE user_id = $1 ORDER BY created_at", [user.id, user.timezone])} />,
  },
  choices: {
    title: "Language choices", note: "Answers Zuke uses when a show does not say what language it is in.",
    show: async (user) => (
      <Rules rules={await query<Rule>(
        `SELECT r.id, r.scope, r.value, r.action, r.language, c.name AS connection FROM language_rules r LEFT JOIN connections c ON c.id = r.connection_id
         WHERE r.user_id = $1 ORDER BY r.scope, lower(r.value)`,
        [user.id],
      )} />
    ),
  },
  people: {
    title: "People", note: "Everyone has their own log. Nobody else can see it.",
    show: async (user) => {
      if (!user.is_admin) notFound();
      return <People members={await query<Member>("SELECT id, username, is_admin, totp_enabled_at IS NOT NULL AS mfa FROM users ORDER BY created_at")} me={user.id} />;
    },
  },
  about: {
    title: "About",
    show: async (user) => {
      const loaded = await query<{ language: string; version: string }>("SELECT language, version FROM dictionary_versions WHERE language = ANY($1::text[]) ORDER BY language", [user.languages.map((l) => l.language)]);
      return (
        <Card title="Dictionaries">
          <div style={{ display: "grid", gap: 10, fontSize: 15 }}>
            {loaded.length > 0 && <ul>{loaded.map((d) => <li key={d.language}>{languageName(d.language)}, version {d.version}</li>)}</ul>}
            <p>Japanese uses <a href="https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project">JMdict</a>, property of the Electronic Dictionary Research and Development Group, under its <a href="https://www.edrdg.org/edrdg/licence.html">licence</a>.</p>
            <p>Every other language uses <a href="https://en.wiktionary.org">Wiktionary</a> by way of <a href="https://github.com/yomidevs/wiktionary-to-yomitan">wty</a>, under <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.</p>
          </div>
        </Card>
      );
    },
  },
};

export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const page = Object.hasOwn(SECTIONS, section) ? SECTIONS[section]! : notFound();
  const user = await requireUser({ allowWithoutMfa: section === "security" });
  if (mfaRequired() && !user.mfa) {
    return <Shell user={user}><div className="columns"><TwoFactor user={user} required must /><div><SignOut username={user.username} className="button" /></div></div></Shell>;
  }
  return (
    <Shell user={user}>
      <SettingsFrame user={user} current={`/settings/${section}`}>
        <PageTitle back="/settings" note={page.note}>{page.title}</PageTitle>
        {await page.show(user)}
      </SettingsFrame>
    </Shell>
  );
}
