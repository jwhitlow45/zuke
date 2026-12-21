import { Settings, type SettingsData } from "@/components/pages/Settings";
import { Shell } from "@/components/Shell";
import { PageTitle } from "@/components/ui";
import { mfaRequired } from "@/lib/auth";
import { one, query } from "@/lib/db";
import { requireUser } from "@/lib/session";

export default async function Page() {
  const user = await requireUser({ allowWithoutMfa: true });
  const must = mfaRequired() && !user.mfa;
  const [tokens, rules, members, dictionary] = await Promise.all([
    query<SettingsData["tokens"][number]>("SELECT id, name, to_char(last_used_at AT TIME ZONE $2, 'Mon FMDD') AS last_used FROM api_tokens WHERE user_id = $1 ORDER BY created_at", [user.id, user.timezone]),
    query<SettingsData["rules"][number]>(
      `SELECT r.id, r.scope, r.value, r.action, r.language, c.name AS connection FROM language_rules r LEFT JOIN connections c ON c.id = r.connection_id
       WHERE r.user_id = $1 ORDER BY r.scope, lower(r.value)`,
      [user.id],
    ),
    user.is_admin && !must
      ? query<NonNullable<SettingsData["members"]>[number]>("SELECT id, username, is_admin, totp_enabled_at IS NOT NULL AS mfa FROM users ORDER BY created_at")
      : null,
    one<{ version: string }>("SELECT version FROM dictionary_versions WHERE language = 'ja'"),
  ]);
  return (
    <Shell user={user}>
      <PageTitle>Settings</PageTitle>
      <Settings user={user} mfaRequired={mfaRequired()} mustSetUpMfa={must} tokens={tokens} rules={rules} members={members} dictionary={dictionary?.version ?? null} timezones={Intl.supportedValuesOf("timeZone")} />
    </Shell>
  );
}
